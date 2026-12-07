#[path = "../../../tests/support/http_process.rs"]
mod http_process;

use serde_json::Value;
use std::net::TcpListener;
use std::process::Command;

fn server() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_api-public"));
    for key in [
        "STARTGG_TOKEN",
        "EXTERNAL_JSON_DIR",
        "PUSH_ENABLED",
        "RESEND_API_KEY",
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "GOOGLE_REDIRECT_URI",
        "GOOGLE_WEB_REDIRECT_URI",
        "INVITATION_DEFAULT_TTL_HOURS",
        "INVITATION_MAX_TTL_HOURS",
        "TOTP_ENCRYPTION_KEY",
        "TRUSTED_PROXIES",
        "ACCESS_TOKEN_TTL_SECS",
        "REFRESH_TOKEN_TTL_SECS",
    ] {
        command.env_remove(key);
    }
    command.env("JWT_SECRET", "test-only-signing-key-with-at-least-32-bytes");
    command
}

fn assert_failure(command: &mut Command, reason: &str) {
    let output = command.output().unwrap();
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success());
    assert!(
        error.contains("api-public :") && error.contains(reason),
        "{error}"
    );
}

#[test]
fn missing_signing_key_prevents_startup_before_opening_connections() {
    assert_failure(
        server()
            .env("DATABASE_URL", "postgres://127.0.0.1:0/unused")
            .env("REDIS_URL", "redis://127.0.0.1:0")
            .env_remove("JWT_SECRET"),
        "JWT_SECRET",
    );
}

#[test]
fn openapi_command_exports_the_health_contract_without_a_database() {
    let output = Command::new(env!("CARGO_BIN_EXE_openapi"))
        .env_remove("DATABASE_URL")
        .output()
        .unwrap();
    assert!(output.status.success());
    let document: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert!(document["openapi"].as_str().unwrap().starts_with("3."));
    assert!(document["paths"]["/health"]["get"]["responses"]["200"].is_object());
}

#[test]
#[ignore = "requires migrated PostgreSQL and Redis"]
fn initialized_server_reports_an_occupied_port_with_optional_services_on_or_off() {
    let listener = TcpListener::bind("0.0.0.0:0").unwrap();
    let address = listener.local_addr().unwrap();
    let expected_error = TcpListener::bind(address).unwrap_err().to_string();
    for enable_providers in [false, true] {
        let mut command = server();
        command.env("API_PUBLIC_PORT", address.port().to_string());
        if enable_providers {
            command
                .env("PUSH_ENABLED", "true")
                .env("GOOGLE_CLIENT_ID", "test-client")
                .env("GOOGLE_CLIENT_SECRET", "test-secret")
                .env(
                    "GOOGLE_REDIRECT_URI",
                    "http://localhost:3000/auth/google/callback",
                )
                .env("RESEND_API_KEY", "test-only")
                .env("TOTP_ENCRYPTION_KEY", "ab".repeat(32))
                .env("INVITATION_DEFAULT_TTL_HOURS", "24")
                .env("INVITATION_MAX_TTL_HOURS", "48");
        }
        assert_failure(&mut command, &expected_error);
    }
}

#[test]
#[ignore = "requires migrated PostgreSQL and Redis"]
fn invalid_invitation_lifetimes_prevent_serving_requests() {
    let listener = TcpListener::bind("0.0.0.0:0").unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    for (default, max, expected) in [
        ("0", "24", "INVITATION_DEFAULT_TTL_HOURS"),
        ("12", "invalid", "INVITATION_MAX_TTL_HOURS"),
        ("25", "24", "dépasse"),
    ] {
        assert_failure(
            server()
                .env("API_PUBLIC_PORT", &port)
                .env("INVITATION_DEFAULT_TTL_HOURS", default)
                .env("INVITATION_MAX_TTL_HOURS", max),
            expected,
        );
    }
}

#[test]
#[ignore = "requires migrated PostgreSQL and Redis"]
fn serves_a_successful_health_probe_after_initialization() {
    http_process::assert_healthy(server().env("API_PUBLIC_PORT", "0"));
}
