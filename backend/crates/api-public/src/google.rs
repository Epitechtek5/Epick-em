//! Connexion Google : OpenID Connect avec code d'autorisation et PKCE (S256).
//!
//! Le serveur génère `state`, `nonce` et le vérificateur PKCE et les garde (empreinte du `state`
//! en base, voir [`crate::store::OAuthState`]) ; le navigateur ne transporte que `state` et le
//! code. Le jeton d'identité est validé ici : signature RS256 avec les clés publiées par Google
//! (JWKS), émetteur, audience (notre `client_id`), expiration et `nonce`. Le compte est identifié
//! par le claim `sub`, stable, jamais par l'adresse e-mail.
//!
//! Les appels sortants ne visent que les deux URL fixes de Google ci-dessous : aucune URL fournie
//! par un client n'est jamais appelée.

use crate::config::GoogleConfig;
use async_trait::async_trait;
use data_encoding::BASE64URL_NOPAD;
use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fmt;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const AUTHORIZATION_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
const JWKS_URI: &str = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS: [&str; 2] = ["https://accounts.google.com", "accounts.google.com"];
const HTTP_TIMEOUT: Duration = Duration::from_secs(10);
/// Les clés de Google changent rarement ; un `kid` inconnu force un rechargement.
const JWKS_TTL: Duration = Duration::from_secs(60 * 60);

#[derive(Debug)]
pub enum OidcError {
    /// Google est injoignable ou a refusé l'échange (code expiré, déjà utilisé…).
    Provider(String),
    /// Jeton d'identité invalide (signature, émetteur, audience, expiration ou nonce).
    InvalidToken(String),
}

impl fmt::Display for OidcError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OidcError::Provider(detail) => write!(f, "fournisseur OIDC : {detail}"),
            OidcError::InvalidToken(detail) => write!(f, "jeton d'identité invalide : {detail}"),
        }
    }
}

impl std::error::Error for OidcError {}

/// Accès réseau au fournisseur, remplaçable dans les tests.
#[async_trait]
pub trait OidcProvider: Send + Sync {
    /// Échange le code d'autorisation contre le jeton d'identité (JWT brut).
    /// `redirect_uri` est celle de la demande d'autorisation.
    async fn exchange_code(
        &self,
        code: &str,
        code_verifier: &str,
        redirect_uri: &str,
    ) -> Result<String, OidcError>;

    /// Clés publiques de signature ; `refresh` ignore le cache.
    async fn signing_keys(&self, refresh: bool) -> Result<JwkSet, OidcError>;
}

/// Préfixe du `state` d'une demande faite par le front web.
pub const WEB_STATE_PREFIX: &str = "web.";

/// Identité vérifiée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub subject: String,
    pub email: Option<String>,
    pub email_verified: bool,
    pub name: Option<String>,
}

#[derive(Deserialize)]
struct IdTokenClaims {
    sub: String,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    email_verified: Option<serde_json::Value>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    nonce: Option<String>,
}

/// Connexion Google configurée : identifiants de l'application et accès réseau.
pub struct GoogleAuth {
    pub config: GoogleConfig,
    provider: Arc<dyn OidcProvider>,
}

impl GoogleAuth {
    pub fn new(config: GoogleConfig, provider: Arc<dyn OidcProvider>) -> Self {
        GoogleAuth { config, provider }
    }

    /// Avec l'accès réseau réel à Google.
    pub fn connect(config: GoogleConfig) -> Result<Self, reqwest::Error> {
        let provider = Arc::new(GoogleHttp::new(&config)?);
        Ok(Self::new(config, provider))
    }

    /// URL de retour du client qui a lancé la demande, lue dans le `state`. Celui-ci vient du
    /// serveur et n'est accepté que si son empreinte est enregistrée : le client ne peut pas être
    /// changé entre l'autorisation et l'échange du code.
    fn redirect_uri(&self, state: &str) -> &str {
        match &self.config.web_redirect_uri {
            Some(uri) if state.starts_with(WEB_STATE_PREFIX) => uri,
            _ => &self.config.redirect_uri,
        }
    }

    /// URL vers laquelle rediriger le navigateur.
    pub fn authorization_url(&self, state: &str, nonce: &str, code_verifier: &str) -> String {
        let mut url = url::Url::parse(AUTHORIZATION_ENDPOINT).expect("URL constante valide");
        url.query_pairs_mut()
            .append_pair("client_id", &self.config.client_id)
            .append_pair("redirect_uri", self.redirect_uri(state))
            .append_pair("response_type", "code")
            .append_pair("scope", "openid email profile")
            .append_pair("state", state)
            .append_pair("nonce", nonce)
            .append_pair("code_challenge", &pkce_challenge(code_verifier))
            .append_pair("code_challenge_method", "S256")
            .append_pair("prompt", "select_account");
        url.into()
    }

    /// Échange le code et valide le jeton d'identité obtenu.
    pub async fn authenticate(
        &self,
        code: &str,
        state: &str,
        code_verifier: &str,
        nonce: &str,
    ) -> Result<Identity, OidcError> {
        let id_token = self
            .provider
            .exchange_code(code, code_verifier, self.redirect_uri(state))
            .await?;
        let kid = jsonwebtoken::decode_header(&id_token)
            .map_err(|err| OidcError::InvalidToken(err.to_string()))?
            .kid
            .ok_or_else(|| OidcError::InvalidToken("kid absent".into()))?;
        let mut keys = self.provider.signing_keys(false).await?;
        if keys.find(&kid).is_none() {
            keys = self.provider.signing_keys(true).await?;
        }
        verify_id_token(&id_token, &keys, &self.config.client_id, nonce)
    }
}

/// `code_challenge` PKCE S256 : base64url(SHA-256(vérificateur)).
pub fn pkce_challenge(code_verifier: &str) -> String {
    BASE64URL_NOPAD.encode(&Sha256::digest(code_verifier.as_bytes()))
}

/// Valide le jeton d'identité : RS256 avec une clé de `keys`, émetteur Google, audience
/// `client_id`, non expiré, `nonce` attendu.
pub fn verify_id_token(
    token: &str,
    keys: &JwkSet,
    client_id: &str,
    nonce: &str,
) -> Result<Identity, OidcError> {
    let invalid = |detail: &str| OidcError::InvalidToken(detail.to_string());
    let header = jsonwebtoken::decode_header(token).map_err(|e| invalid(&e.to_string()))?;
    if header.alg != Algorithm::RS256 {
        return Err(invalid("algorithme inattendu"));
    }
    let kid = header.kid.ok_or_else(|| invalid("kid absent"))?;
    let jwk = keys.find(&kid).ok_or_else(|| invalid("clé inconnue"))?;
    let key = DecodingKey::from_jwk(jwk).map_err(|e| invalid(&e.to_string()))?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_audience(&[client_id]);
    validation.set_issuer(&ISSUERS);
    validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
    let claims = jsonwebtoken::decode::<IdTokenClaims>(token, &key, &validation)
        .map_err(|e| invalid(&e.to_string()))?
        .claims;
    // Comparaison sur les empreintes : durée indépendante du contenu.
    let expected = Sha256::digest(nonce.as_bytes());
    let received = Sha256::digest(claims.nonce.unwrap_or_default().as_bytes());
    if nonce.is_empty() || expected != received {
        return Err(invalid("nonce inattendu"));
    }
    if claims.sub.is_empty() || claims.sub.len() > 255 {
        return Err(invalid("sub invalide"));
    }
    // Google renvoie un booléen, parfois la chaîne "true".
    let email_verified = match claims.email_verified {
        Some(serde_json::Value::Bool(value)) => value,
        Some(serde_json::Value::String(value)) => value == "true",
        _ => false,
    };
    Ok(Identity {
        subject: claims.sub,
        email: claims.email,
        email_verified,
        name: claims.name,
    })
}

/// Accès HTTP réel à Google.
struct GoogleHttp {
    client: reqwest::Client,
    token_endpoint: String,
    jwks_uri: String,
    client_id: String,
    client_secret: String,
    keys: Mutex<Option<(JwkSet, Instant)>>,
}

impl GoogleHttp {
    fn new(config: &GoogleConfig) -> Result<Self, reqwest::Error> {
        Ok(GoogleHttp {
            client: reqwest::Client::builder()
                .timeout(HTTP_TIMEOUT)
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            token_endpoint: TOKEN_ENDPOINT.into(),
            jwks_uri: JWKS_URI.into(),
            client_id: config.client_id.clone(),
            client_secret: config.client_secret.clone(),
            keys: Mutex::new(None),
        })
    }
}

#[derive(Deserialize)]
struct TokenEndpointResponse {
    id_token: Option<String>,
}

#[async_trait]
impl OidcProvider for GoogleHttp {
    async fn exchange_code(
        &self,
        code: &str,
        code_verifier: &str,
        redirect_uri: &str,
    ) -> Result<String, OidcError> {
        let response = self
            .client
            .post(&self.token_endpoint)
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("code_verifier", code_verifier),
                ("client_id", &self.client_id),
                ("client_secret", &self.client_secret),
                ("redirect_uri", redirect_uri),
            ])
            .send()
            .await
            .map_err(|err| OidcError::Provider(err.without_url().to_string()))?;
        let status = response.status();
        if !status.is_success() {
            // Le corps (qui peut citer le code) n'est pas journalisé.
            return Err(OidcError::Provider(format!("échange refusé ({status})")));
        }
        response
            .json::<TokenEndpointResponse>()
            .await
            .map_err(|err| OidcError::Provider(err.without_url().to_string()))?
            .id_token
            .ok_or_else(|| OidcError::Provider("id_token absent".into()))
    }

    async fn signing_keys(&self, refresh: bool) -> Result<JwkSet, OidcError> {
        if !refresh
            && let Some((keys, fetched)) = &*self.keys.lock().unwrap_or_else(|e| e.into_inner())
            && fetched.elapsed() < JWKS_TTL
        {
            return Ok(keys.clone());
        }
        let keys = self
            .client
            .get(&self.jwks_uri)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|err| OidcError::Provider(err.without_url().to_string()))?
            .json::<JwkSet>()
            .await
            .map_err(|err| OidcError::Provider(err.without_url().to_string()))?;
        *self.keys.lock().unwrap_or_else(|e| e.into_inner()) = Some((keys.clone(), Instant::now()));
        Ok(keys)
    }
}

#[cfg(test)]
#[path = "../../../test-support/http.rs"]
mod test_server;

#[cfg(test)]
mod tests {
    use super::*;

    fn provider(server: &test_server::TestServer) -> GoogleHttp {
        let config = GoogleConfig {
            client_id: "test-client".into(),
            client_secret: "test-secret".into(),
            redirect_uri: "http://localhost:3000/auth/google/callback".into(),
            web_redirect_uri: None,
        };
        GoogleHttp {
            token_endpoint: format!("http://{}/token", server.addr),
            jwks_uri: format!("http://{}/certs", server.addr),
            ..GoogleHttp::new(&config).unwrap()
        }
    }

    #[actix_web::test]
    async fn token_exchange_binds_the_original_redirect_and_verifier_and_handles_refusals() {
        use actix_web::{App, HttpResponse, web};
        use std::collections::HashMap;

        let server = test_server::start!(|| {
            App::new().route(
                "/token",
                web::post().to(|form: web::Form<HashMap<String, String>>| async move {
                    assert_eq!(form["client_id"], "test-client");
                    assert_eq!(form["client_secret"], "test-secret");
                    assert_eq!(form["code_verifier"], "test-verifier");
                    assert_eq!(form["grant_type"], "authorization_code");
                    assert_eq!(
                        form["redirect_uri"],
                        "http://localhost:3000/auth/google/callback"
                    );
                    match form["code"].as_str() {
                        "valid" => {
                            HttpResponse::Ok().json(serde_json::json!({"id_token": "signed-token"}))
                        }
                        "missing" => HttpResponse::Ok().json(serde_json::json!({})),
                        "malformed" => HttpResponse::Ok().body("invalid JSON"),
                        _ => HttpResponse::BadRequest().body("private response from provider"),
                    }
                }),
            )
        });
        let provider = provider(&server);
        let exchange = |code| {
            provider.exchange_code(
                code,
                "test-verifier",
                "http://localhost:3000/auth/google/callback",
            )
        };
        assert_eq!(exchange("valid").await.unwrap(), "signed-token");
        assert!(
            exchange("missing")
                .await
                .unwrap_err()
                .to_string()
                .contains("id_token")
        );
        assert!(matches!(
            exchange("malformed").await,
            Err(OidcError::Provider(_))
        ));
        let error = exchange("expired").await.unwrap_err().to_string();
        assert!(error.contains("400"));
        assert!(!error.contains("private response"));
    }

    #[actix_web::test]
    async fn cached_keys_survive_an_unsuccessful_rotation_and_refresh_on_request() {
        use actix_web::{App, HttpResponse, web};
        use std::sync::atomic::{AtomicUsize, Ordering};

        let calls = web::Data::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let server = test_server::start!(move || {
            App::new().app_data(counter.clone()).route(
                "/certs",
                web::get().to(|calls: web::Data<AtomicUsize>| async move {
                    let attempt = calls.fetch_add(1, Ordering::SeqCst);
                    if attempt == 1 {
                        return HttpResponse::ServiceUnavailable().finish();
                    }
                    HttpResponse::Ok().json(serde_json::json!({"keys": [{
                        "kid": format!("key-{attempt}"), "kty": "RSA", "n": "AQAB", "e": "AQAB"
                    }]}))
                }),
            )
        });
        let provider = provider(&server);
        assert!(
            provider
                .signing_keys(false)
                .await
                .unwrap()
                .find("key-0")
                .is_some()
        );
        assert!(
            provider
                .signing_keys(false)
                .await
                .unwrap()
                .find("key-0")
                .is_some()
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(matches!(
            provider.signing_keys(true).await,
            Err(OidcError::Provider(_))
        ));
        assert!(
            provider
                .signing_keys(false)
                .await
                .unwrap()
                .find("key-0")
                .is_some()
        );
        let keys = provider.signing_keys(true).await.unwrap();
        assert!(keys.find("key-2").is_some() && keys.find("key-0").is_none());
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    /// Exemple de l'annexe B de la RFC 7636.
    #[test]
    fn pkce_s256_matches_rfc7636() {
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn authorization_url_carries_pkce_state_and_nonce() {
        struct Never;
        #[async_trait]
        impl OidcProvider for Never {
            async fn exchange_code(&self, _: &str, _: &str, _: &str) -> Result<String, OidcError> {
                unreachable!()
            }
            async fn signing_keys(&self, _: bool) -> Result<JwkSet, OidcError> {
                unreachable!()
            }
        }
        let google = GoogleAuth::new(
            GoogleConfig {
                client_id: "client".into(),
                client_secret: "secret".into(),
                redirect_uri: "https://epickem.test/auth/google".into(),
                web_redirect_uri: None,
            },
            Arc::new(Never),
        );
        let url = url::Url::parse(&google.authorization_url("st", "no", "verifier")).unwrap();
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        assert_eq!(query["client_id"], "client");
        assert_eq!(query["redirect_uri"], "https://epickem.test/auth/google");
        assert_eq!(query["state"], "st");
        assert_eq!(query["nonce"], "no");
        assert_eq!(query["code_challenge"], pkce_challenge("verifier"));
        assert_eq!(query["code_challenge_method"], "S256");
        assert_eq!(query["response_type"], "code");
        assert!(query["scope"].contains("openid"));
        assert!(!url.as_str().contains("secret"));
    }
}
