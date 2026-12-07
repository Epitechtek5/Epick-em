//! Test contre un vrai Redis, ignoré par défaut :
//! `REDIS_URL=redis://localhost:6379 cargo test -p infra -- --ignored`

use infra::{Cache, RedisCache, Ttl};
use std::time::Duration;

#[tokio::test]
#[ignore = "nécessite un Redis (REDIS_URL)"]
async fn redis_set_get_delete() {
    let url = std::env::var("REDIS_URL").expect("REDIS_URL");
    let cache = RedisCache::connect(&url).await.unwrap();
    let key = format!("infra-test:{}", std::process::id());

    cache
        .set(&key, b"v".to_vec(), Ttl::from_secs(60))
        .await
        .unwrap();
    assert_eq!(cache.get(&key).await.unwrap(), Some(b"v".to_vec()));
    cache.delete(&[&key]).await.unwrap();
    assert_eq!(cache.get(&key).await.unwrap(), None);
    cache.delete(&[]).await.unwrap();

    cache
        .set(&key, b"v".to_vec(), Ttl::from_secs(1))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(cache.get(&key).await.unwrap(), None);
}

#[tokio::test]
#[ignore = "requires Redis"]
async fn taking_a_cached_value_concurrently_returns_it_only_once() {
    let cache = RedisCache::connect(&std::env::var("REDIS_URL").unwrap())
        .await
        .unwrap();
    let key = format!("infra-test:take:{}", uuid::Uuid::new_v4());
    cache
        .set(&key, b"single-use".to_vec(), Ttl::from_secs(60))
        .await
        .unwrap();
    let (a, b) = tokio::join!(cache.take(&key), cache.take(&key));
    let found: Vec<_> = [a.unwrap(), b.unwrap()].into_iter().flatten().collect();
    assert_eq!(found, [b"single-use".to_vec()]);
    assert!(cache.get(&key).await.unwrap().is_none());
}
