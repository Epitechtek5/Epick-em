use actix_web::{ResponseError, body::to_bytes, http::StatusCode};
use api_public::error::ApiError;
use serde_json::Value;

#[actix_web::test]
async fn error_responses_preserve_stable_codes_and_hide_internal_details() {
    for (error, status, code) in [
        (
            ApiError::VerificationLimited,
            StatusCode::TOO_MANY_REQUESTS,
            "verification_limited",
        ),
        (
            ApiError::OwnershipChanged,
            StatusCode::CONFLICT,
            "ownership_changed",
        ),
        (
            ApiError::SyncInProgress,
            StatusCode::CONFLICT,
            "sync_in_progress",
        ),
        (
            ApiError::ReauthenticationRequired,
            StatusCode::FORBIDDEN,
            "reauthentication_required",
        ),
        (
            ApiError::internal("private database error"),
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
        ),
    ] {
        assert_eq!(error.status_code(), status);
        let response = error.error_response();
        assert_eq!(response.status(), status);
        let body: Value =
            serde_json::from_slice(&to_bytes(response.into_body()).await.unwrap()).unwrap();
        assert_eq!(body["error"], code);
        assert_eq!(body["message"], error.to_string());
        assert!(!body.to_string().contains("private database error"));
    }
}
