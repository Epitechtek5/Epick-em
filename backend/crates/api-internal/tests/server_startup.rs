#[path = "../../../tests/support/http_process.rs"]
mod http_process;

use std::net::TcpListener;
use std::process::Command;

#[test]
fn missing_database_configuration_is_reported_at_startup() {
    let output = Command::new(env!("CARGO_BIN_EXE_api-internal"))
        .env_remove("DATABASE_URL")
        .output()
        .unwrap();
    assert!(!output.status.success());
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(
        error.contains("api-internal :") && error.contains("DATABASE_URL"),
        "{error}"
    );
}

#[test]
#[ignore = "requires migrated PostgreSQL and Redis"]
fn initialized_worker_reports_an_occupied_health_port() {
    let listener = TcpListener::bind("0.0.0.0:0").unwrap();
    let address = listener.local_addr().unwrap();
    let expected_error = TcpListener::bind(address).unwrap_err().to_string();
    let output = Command::new(env!("CARGO_BIN_EXE_api-internal"))
        .env("API_INTERNAL_PORT", address.port().to_string())
        .env("SYNC_INTERVAL_SECS", "5")
        .env("RESOLVE_INTERVAL_SECS", "300")
        .env_remove("STARTGG_TOKEN")
        .env_remove("EXTERNAL_JSON_DIR")
        .env_remove("HOSTNAME")
        .output()
        .unwrap();
    assert!(!output.status.success());
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(
        error.contains("api-internal :") && error.contains(&expected_error),
        "{error}"
    );
}

#[test]
#[ignore = "requires migrated PostgreSQL and Redis"]
fn serves_a_successful_health_probe_after_initialization() {
    http_process::assert_healthy(
        Command::new(env!("CARGO_BIN_EXE_api-internal"))
            .env("API_INTERNAL_PORT", "0")
            .env_remove("STARTGG_TOKEN")
            .env_remove("EXTERNAL_JSON_DIR"),
    );
}
