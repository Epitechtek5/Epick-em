//! Acteurs fictifs (joueurs, spectateurs, organisateur), leurs comptes et leurs sessions.
//!
//! Aucune donnée réelle : des pseudos tirés de syllabes et des adresses `example.test`, qui ne
//! reçoivent aucun courrier. Les comptes sont créés directement en base (l'inscription par l'API
//! est limitée par adresse IP), déjà vérifiés, avec un même mot de passe ; ils se connectent
//! ensuite par l'API, comme une application.

use crate::client::{Api, SimError, SimResult};
use crate::rng::Rng;
use serde_json::json;
use std::sync::Arc;
use tokio::sync::Semaphore;

/// Mot de passe de tous les comptes simulés.
pub const PASSWORD: &str = "Simulated-Pass-2026";

const SYLLABLES: &[&str] = &[
    "ka", "zor", "vel", "mi", "tra", "no", "qui", "rha", "sen", "dul", "pa", "xo", "lym", "bri",
    "gan", "to", "fe", "wun",
];

/// Compte simulé.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Account {
    pub username: String,
    pub email: String,
}

impl Account {
    fn new(username: String) -> Self {
        let email = format!("{}@example.test", username.to_lowercase());
        Account { username, email }
    }
}

/// Pseudo fictif reproductible (`kazor42`).
pub fn handle(rng: &mut Rng) -> String {
    let mut name = String::new();
    for _ in 0..rng.range(2, 3) {
        name.push_str(SYLLABLES[usize::try_from(rng.range(0, 17)).unwrap_or(0)]);
    }
    format!("{name}{}", rng.range(1, 99))
}

/// `count` comptes du rôle `role` (`p` joueur, `s` spectateur…) pour l'exécution `tag`.
pub fn accounts(tag: &str, role: &str, count: usize, rng: &mut Rng) -> Vec<Account> {
    (0..count)
        .map(|i| Account::new(format!("{tag}.{role}{i}.{}", handle(rng))))
        .collect()
}

/// L'organisateur de l'exécution (administrateur).
pub fn organizer(tag: &str) -> Account {
    Account::new(format!("{tag}.organizer"))
}

/// Création des comptes hors API : déjà vérifiés, l'organisateur administrateur.
#[allow(async_fn_in_trait)]
pub trait Bootstrap {
    async fn ensure(&self, accounts: &[Account], admin: &Account) -> SimResult<()>;
}

/// Comptes créés dans la base PostgreSQL d'api-public.
pub struct PgBootstrap {
    pool: sqlx::PgPool,
}

impl PgBootstrap {
    pub async fn connect(url: &str) -> SimResult<Self> {
        Ok(PgBootstrap {
            pool: sqlx::PgPool::connect(url).await?,
        })
    }
}

impl Bootstrap for PgBootstrap {
    async fn ensure(&self, accounts: &[Account], admin: &Account) -> SimResult<()> {
        let hash = api_public::auth::hash_password(PASSWORD)
            .map_err(|err| SimError(format!("empreinte du mot de passe : {err}")))?;
        let mut all: Vec<&Account> = accounts.iter().collect();
        all.push(admin);
        for chunk in all.chunks(1000) {
            let names: Vec<&str> = chunk.iter().map(|a| a.username.as_str()).collect();
            let emails: Vec<&str> = chunk.iter().map(|a| a.email.as_str()).collect();
            sqlx::query(
                "INSERT INTO users (username, email, password_hash, email_verified_at) \
                 SELECT u, e, $3, now() FROM unnest($1::text[], $2::text[]) AS t(u, e) \
                 WHERE NOT EXISTS (SELECT 1 FROM users x WHERE lower(x.username) = lower(u) \
                   OR x.email = e OR x.pending_email = e) \
                 ON CONFLICT DO NOTHING",
            )
            .bind(&names)
            .bind(&emails)
            .bind(&hash)
            .execute(&self.pool)
            .await?;
        }
        // Des comptes d'une exécution précédente gardent leur mot de passe : on le remet.
        let names: Vec<&str> = all.iter().map(|a| a.username.as_str()).collect();
        sqlx::query(
            "UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()) \
             WHERE username = ANY($1::text[])",
        )
        .bind(&names)
        .bind(&hash)
        .execute(&self.pool)
        .await?;
        sqlx::query("UPDATE users SET role = 'admin' WHERE username = $1")
            .bind(&admin.username)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

/// Nom d'un acteur sans le préfixe de l'exécution (`r1a.s3.kazor42` → `s3.kazor42`) : les
/// tirages en dépendent, pas du préfixe, pour qu'un même seed rejoue les mêmes choix.
pub fn local(username: &str) -> &str {
    username.split_once('.').map_or(username, |(_, rest)| rest)
}

/// Compte connecté.
#[derive(Debug, Clone)]
pub struct Session {
    pub username: String,
    pub user_id: String,
    pub token: String,
}

/// Connecte le compte par `POST /login`.
pub async fn login(api: &Api, account: &Account) -> SimResult<Session> {
    let body = json!({ "email": account.email, "password": PASSWORD });
    let reply = api
        .call(reqwest::Method::POST, "/login", None, Some(&body))
        .await?
        .ok(&format!("connexion de {}", account.username))?;
    let token = reply["access_token"]
        .as_str()
        .ok_or_else(|| SimError(format!("jeton absent pour {}", account.username)))?
        .to_string();
    let me = api.get("/me", &token).await?;
    Ok(Session {
        username: account.username.clone(),
        user_id: crate::client::id_of(&me)?,
        token,
    })
}

/// Connecte tous les comptes, `concurrency` à la fois, dans l'ordre donné.
pub async fn login_all(
    api: &Api,
    accounts: &[Account],
    concurrency: usize,
) -> SimResult<Vec<Session>> {
    let gate = Arc::new(Semaphore::new(concurrency.max(1)));
    let mut tasks = Vec::with_capacity(accounts.len());
    for account in accounts {
        let (api, gate, account) = (api.clone(), gate.clone(), account.clone());
        tasks.push(tokio::spawn(async move {
            let _permit = gate.acquire_owned().await;
            login(&api, &account).await
        }));
    }
    let mut sessions = Vec::with_capacity(tasks.len());
    for task in tasks {
        sessions.push(
            task.await
                .map_err(|err| SimError(format!("connexion : {err}")))??,
        );
    }
    Ok(sessions)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accounts_are_fictional_reproducible_and_valid_usernames() {
        let first = accounts("s7", "s", 3, &mut Rng::new(7));
        assert_eq!(first, accounts("s7", "s", 3, &mut Rng::new(7)));
        for account in &first {
            assert!(account.username.starts_with("s7.s"));
            assert!(account.email.ends_with("@example.test"));
            assert!(account.username.len() <= 32, "{}", account.username);
            assert!(
                account
                    .username
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.')
            );
        }
        assert_eq!(organizer("s7").username, "s7.organizer");
        assert_eq!(local("r1.s0.kazor4"), "s0.kazor4");
        assert_eq!(local("solo"), "solo");
    }
}
