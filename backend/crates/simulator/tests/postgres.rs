//! Création des comptes simulés dans une vraie base (`DATABASE_URL`, migrations appliquées).

use simulator::actors::{Bootstrap, PgBootstrap, accounts, organizer};
use simulator::rng::Rng;

#[tokio::test]
#[ignore = "requiert PostgreSQL : DATABASE_URL"]
async fn accounts_are_created_verified_and_the_organizer_is_admin() {
    let url = std::env::var("DATABASE_URL").expect("DATABASE_URL");
    let bootstrap = PgBootstrap::connect(&url).await.unwrap();
    let tag = format!("pg{}", std::process::id());
    let people = accounts(&tag, "s", 3, &mut Rng::new(5));
    let admin = organizer(&tag);
    bootstrap.ensure(&people, &admin).await.unwrap();
    // Une deuxième fois : rien ne casse, rien ne double.
    bootstrap.ensure(&people, &admin).await.unwrap();

    let pool = sqlx::PgPool::connect(&url).await.unwrap();
    let rows: Vec<(String, String, bool)> = sqlx::query_as(
        "SELECT username, role, email_verified_at IS NOT NULL FROM users \
         WHERE username LIKE $1 ORDER BY username",
    )
    .bind(format!("{tag}.%"))
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rows.len(), 4);
    assert!(rows.iter().all(|(_, _, verified)| *verified));
    let admins: Vec<&str> = rows
        .iter()
        .filter(|(_, role, _)| role == "admin")
        .map(|(name, _, _)| name.as_str())
        .collect();
    assert_eq!(admins, [admin.username.as_str()]);
    sqlx::query("DELETE FROM users WHERE username LIKE $1")
        .bind(format!("{tag}.%"))
        .execute(&pool)
        .await
        .unwrap();
    assert!(PgBootstrap::connect("pas-une-url").await.is_err());
}
