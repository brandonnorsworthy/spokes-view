//! `/api/versions` end to end: the real service against a stub Spokes and a stub GitHub.

use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

use axum::Router;
use axum::routing::get;
use serde_json::{Value, json};
use spokes_view::config::{Config, parse_servers};

async fn spawn(router: Router) -> SocketAddr {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, router).await.unwrap() });
    addr
}

async fn start(update_check: bool) -> (String, Arc<AtomicUsize>) {
    let spokes = spawn(Router::new().route(
        "/api/tree",
        get(|| async { axum::Json(json!({"version": "0.40.0", "root": 1, "nodes": []})) }),
    ))
    .await;
    let hits = Arc::new(AtomicUsize::new(0));
    let h = hits.clone();
    let github = spawn(Router::new().route(
        "/repos/{owner}/{repo}/tags",
        get(move || {
            let h = h.clone();
            async move {
                h.fetch_add(1, SeqCst);
                axum::Json(
                    json!([{"name": "v0.9.0"}, {"name": "v0.99.0"}, {"name": "v1.0.0-rc.1"}]),
                )
            }
        }),
    ))
    .await;
    let config = Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        servers: parse_servers(&format!("Dev=http://{spokes}")).unwrap(),
        update_check,
        github_api: format!("http://{github}"),
    };
    let app = spokes_view::app(&config).unwrap();
    (format!("http://{}", spawn(app).await), hits)
}

async fn get_json(base: &str, path: &str) -> Value {
    let c = reqwest::Client::builder().no_proxy().build().unwrap();
    serde_json::from_slice(
        &c.get(format!("{base}{path}"))
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap(),
    )
    .unwrap()
}

#[tokio::test]
async fn versions_shape_and_status() {
    let (base, hits) = start(true).await;
    let v = get_json(&base, "/api/versions").await;
    assert_eq!(v["view"]["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(v["view"]["latest"], "0.99.0");
    assert_eq!(v["view"]["status"], "outdated");
    assert_eq!(
        v["view"]["url"],
        "https://github.com/brandonnorsworthy/spokes-view/releases/tag/v0.99.0"
    );
    assert_eq!(v["servers"][0]["name"], "Dev");
    assert_eq!(v["servers"][0]["version"], "0.40.0");
    assert_eq!(v["servers"][0]["latest"], "0.99.0");
    assert_eq!(v["servers"][0]["status"], "outdated");
    assert_eq!(v["update_check"], true);
    let at = v["checked_at"].as_str().unwrap();
    assert!(at.ends_with('Z') && at.len() == 20, "{at}");
    // Two repos, one request each; the second call is served from the cache.
    assert_eq!(hits.load(SeqCst), 2);
    get_json(&base, "/api/versions").await;
    assert_eq!(hits.load(SeqCst), 2);
}

#[tokio::test]
async fn versions_with_the_check_off_asks_nobody() {
    let (base, hits) = start(false).await;
    let v = get_json(&base, "/api/versions").await;
    assert_eq!(v["update_check"], false);
    assert_eq!(v["checked_at"], Value::Null);
    assert_eq!(v["view"]["latest"], Value::Null);
    assert_eq!(v["view"]["status"], "unknown");
    assert_eq!(v["servers"][0]["version"], "0.40.0");
    assert_eq!(v["servers"][0]["status"], "unknown");
    assert_eq!(hits.load(SeqCst), 0);
}
