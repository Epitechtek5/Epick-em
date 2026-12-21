//! Client HTTP de l'API publique, comme une application : jeton Bearer et JSON.

use reqwest::{Method, StatusCode};
use serde_json::Value;
use std::time::{Duration, Instant};

/// Échec du simulateur, avec un message lisible.
#[derive(Debug)]
pub struct SimError(pub String);

impl std::fmt::Display for SimError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SimError {}

impl From<reqwest::Error> for SimError {
    fn from(err: reqwest::Error) -> Self {
        SimError(format!("HTTP : {err}"))
    }
}

impl From<sqlx::Error> for SimError {
    fn from(err: sqlx::Error) -> Self {
        SimError(format!("base de données : {err}"))
    }
}

pub type SimResult<T> = Result<T, SimError>;

/// Réponse : statut, corps JSON (`null` s'il est vide) et durée de l'appel.
#[derive(Debug, Clone)]
pub struct Reply {
    pub status: StatusCode,
    pub body: Value,
    pub elapsed: Duration,
}

impl Reply {
    /// Le corps, si le statut est un succès ; sinon une erreur qui cite la requête.
    pub fn ok(self, what: &str) -> SimResult<Value> {
        if self.status.is_success() {
            Ok(self.body)
        } else {
            Err(SimError(format!("{what} : {} {}", self.status, self.body)))
        }
    }
}

/// Client de l'API ; peu coûteux à cloner (connexions partagées).
#[derive(Clone)]
pub struct Api {
    base: String,
    http: reqwest::Client,
}

impl Api {
    pub fn new(base: &str) -> SimResult<Self> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .pool_max_idle_per_host(512)
            // Plus court que le keep-alive du serveur (5 s) : pas de connexion fermée réutilisée.
            .pool_idle_timeout(Duration::from_secs(3))
            .build()?;
        Ok(Api {
            base: base.trim_end_matches('/').to_string(),
            http,
        })
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub async fn call(
        &self,
        method: Method,
        path: &str,
        token: Option<&str>,
        body: Option<&Value>,
    ) -> SimResult<Reply> {
        let idempotent = method != Method::POST;
        let build = || {
            let mut request = self
                .http
                .request(method.clone(), format!("{}{path}", self.base));
            if let Some(token) = token {
                request = request.bearer_auth(token);
            }
            if let Some(body) = body {
                request = request.json(body);
            }
            request
        };
        let started = Instant::now();
        let response = match build().send().await {
            // Connexion perdue avant toute réponse : une requête idempotente se rejoue.
            Err(err) if idempotent && (err.is_connect() || err.is_request()) => {
                build().send().await?
            }
            other => other?,
        };
        let status = response.status();
        let text = response.text().await?;
        let elapsed = started.elapsed();
        let body = if text.is_empty() {
            Value::Null
        } else {
            serde_json::from_str(&text).unwrap_or(Value::String(text))
        };
        Ok(Reply {
            status,
            body,
            elapsed,
        })
    }

    pub async fn get(&self, path: &str, token: &str) -> SimResult<Value> {
        self.call(Method::GET, path, Some(token), None)
            .await?
            .ok(&format!("GET {path}"))
    }

    pub async fn post(&self, path: &str, token: &str, body: &Value) -> SimResult<Value> {
        self.call(Method::POST, path, Some(token), Some(body))
            .await?
            .ok(&format!("POST {path}"))
    }

    pub async fn put(&self, path: &str, token: &str, body: &Value) -> SimResult<Value> {
        self.call(Method::PUT, path, Some(token), Some(body))
            .await?
            .ok(&format!("PUT {path}"))
    }

    pub async fn patch(&self, path: &str, token: &str, body: &Value) -> SimResult<Value> {
        self.call(Method::PATCH, path, Some(token), Some(body))
            .await?
            .ok(&format!("PATCH {path}"))
    }
}

/// Identifiant texte d'un objet JSON (`id`).
pub fn id_of(value: &Value) -> SimResult<String> {
    value["id"]
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| SimError(format!("identifiant absent : {value}")))
}
