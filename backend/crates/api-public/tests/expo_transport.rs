#[path = "../../../test-support/http.rs"]
mod test_server;

use actix_web::{App, HttpRequest, HttpResponse, web};
use api_public::push::{ExpoPush, PushError, PushSender};
use serde_json::{Value, json};

#[actix_web::test]
async fn sends_the_notification_payload_and_only_configured_credentials() {
    for credential in [None, Some("expo-test-token")] {
        let server = test_server::start!(move || {
            App::new().route(
                "/deliver",
                web::post().to(
                    move |req: HttpRequest, payload: web::Json<Value>| async move {
                        assert_eq!(
                            req.headers()
                                .get("authorization")
                                .map(|header| header.to_str().unwrap()),
                            credential.map(|_| "Bearer expo-test-token")
                        );
                        assert_eq!(
                            payload.into_inner(),
                            json!({
                                "to": "ExpoPushToken[abc]", "title": "Match", "body": "Ready",
                                "data": {"match_id": "42"}, "sound": "default",
                            })
                        );
                        HttpResponse::Ok().json(json!({"data": [{"status": "ok"}]}))
                    },
                ),
            )
        });
        let sender = ExpoPush::with_endpoint(
            credential.map(str::to_owned),
            &format!("http://{}/deliver", server.addr),
        )
        .unwrap();
        sender
            .send(
                "ExpoPushToken[abc]",
                "Match",
                "Ready",
                &json!({"match_id": "42"}),
            )
            .await
            .unwrap();
    }
}

#[actix_web::test]
async fn delivery_distinguishes_invalid_devices_temporary_failures_and_permanent_refusals() {
    let server = test_server::start!(|| {
        App::new()
            .route(
                "/removed",
                web::post().to(|| async {
                    HttpResponse::Ok()
                        .json(json!({"data":{"details":{"error":"DeviceNotRegistered"}}}))
                }),
            )
            .route(
                "/limited",
                web::post().to(|| async {
                    HttpResponse::Ok()
                        .json(json!({"data":{"details":{"error":"MessageRateExceeded"}}}))
                }),
            )
            .route(
                "/offline",
                web::post().to(|| async { HttpResponse::ServiceUnavailable().body("maintenance") }),
            )
            .route(
                "/rejected",
                web::post().to(|| async {
                    HttpResponse::Ok().json(json!({"data":{"message":"invalid payload"}}))
                }),
            )
            .route(
                "/empty",
                web::post().to(|| async { HttpResponse::Ok().json(json!({"data":[]})) }),
            )
    });
    let send = |path| {
        let sender =
            ExpoPush::with_endpoint(None, &format!("http://{}{path}", server.addr)).unwrap();
        async move {
            sender
                .send("ExpoPushToken[abc]", "Match", "Ready", &Value::Null)
                .await
                .unwrap_err()
        }
    };
    assert_eq!(send("/removed").await, PushError::InvalidToken);
    assert!(matches!(send("/limited").await, PushError::Transient(_)));
    assert!(
        matches!(send("/offline").await, PushError::Transient(detail) if detail.contains("503"))
    );
    assert_eq!(
        send("/rejected").await,
        PushError::Rejected("invalid payload".into())
    );
    assert!(matches!(send("/empty").await, PushError::Rejected(_)));
}
