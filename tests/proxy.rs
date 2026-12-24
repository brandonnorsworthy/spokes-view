//! Starts the real service on a random port against stub Spokes servers (a 0.2.0 with
//! `/api`, a 0.1.0 without it, and a dead address) and drives it over HTTP.

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use serde_json::{Value, json};
use spokes_view::config::{Config, parse_servers};

/// What the stub saw: path + query, and selected headers.
#[derive(Default)]
struct Seen {
    requests: Vec<String>,
    origins: usize,
}

type Log = Arc<Mutex<Seen>>;

const TAG: &str = "W/\"t.1.3.0.boot.1.2.0.2026-11-15\"";

fn record(log: &Log, path: &str, q: &Option<String>, h: &HeaderMap) {
    let mut s = log.lock().unwrap();
    s.requests.push(match q {
        Some(q) => format!("{path}?{q}"),
        None => path.to_string(),
    });
    if h.contains_key(header::ORIGIN) {
        s.origins += 1;
    }
}

fn json_error(status: StatusCode, msg: &str) -> Response {
    (status, axum::Json(json!({ "error": msg }))).into_response()
}

async fn stub_tree(State(log): State<Log>, RawQuery(q): RawQuery, h: HeaderMap) -> Response {
    record(&log, "/api/tree", &q, &h);
    if q.as_deref().is_some_and(|q| q.contains("root=404")) {
        return json_error(StatusCode::NOT_FOUND, "SPOKE-404 does not exist");
    }
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, TAG)]).into_response();
    }
    let body = json!({
        "rev": 7, "version": "0.2.0", "time_zone": "America/Chicago", "today": "2026-11-15",
        "root": 1, "depth": 3, "include_closed": false, "node_limit": 2000, "path": [],
        "truncated": false,
        "nodes": [{"id": 1, "parent": null, "title": "To do", "children_loaded": true}]
    });
    (
        [
            (header::ETAG, TAG),
            (header::CACHE_CONTROL, "no-cache"),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

async fn stub_node(
    State(log): State<Log>,
    Path(id): Path<String>,
    RawQuery(q): RawQuery,
    h: HeaderMap,
) -> Response {
    record(&log, &format!("/api/nodes/{id}"), &q, &h);
    if id != "3" {
        return json_error(StatusCode::NOT_FOUND, "no such node");
    }
    let body = json!({
        "rev": 7, "version": "0.2.0", "time_zone": "UTC", "today": "2026-11-15",
        "path": [{"id": 1, "title": "To do"}],
        "node": {"id": 3, "title": "Deploy", "notes": "the plan"},
        "events": []
    });
    ([(header::ETAG, "W/\"n.3\"")], axum::Json(body)).into_response()
}

const HIST_TAG: &str = "W/\"h.7\"";
const GZ_BODY: &[u8] = b"\x1f\x8bnot-really-gzip";

/// A Spokes 0.4.0 `/api/history`: unknown root 404s, gzip is "applied" when asked.
async fn stub_history(State(log): State<Log>, RawQuery(q): RawQuery, h: HeaderMap) -> Response {
    record(&log, "/api/history", &q, &h);
    if q.as_deref().is_some_and(|q| q.contains("root=404")) {
        return json_error(StatusCode::NOT_FOUND, "SPOKE-404 does not exist");
    }
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(HIST_TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, HIST_TAG)]).into_response();
    }
    if h.get(header::ACCEPT_ENCODING).and_then(|v| v.to_str().ok()) == Some("gzip") {
        return (
            [
                (header::ETAG, HIST_TAG),
                (header::CONTENT_ENCODING, "gzip"),
                (header::CONTENT_TYPE, "application/json"),
            ],
            GZ_BODY,
        )
            .into_response();
    }
    let body = json!({
        "rev": 7, "version": "0.4.0", "time_zone": "UTC", "today": "2026-11-15",
        "root": 1, "path": [], "node_limit": 2000, "event_limit": 5000, "truncated": false,
        "nodes": [{"id": 1, "parent": null, "title": "To do"}], "events": []
    });
    (
        [
            (header::ETAG, HIST_TAG),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

const SEARCH_TAG: &str = "W/\"s.7\"";

/// A Spokes 0.5.0 `/api/search`: scope=404 is an unknown node.
async fn stub_search(State(log): State<Log>, RawQuery(q): RawQuery, h: HeaderMap) -> Response {
    record(&log, "/api/search", &q, &h);
    if q.as_deref().is_some_and(|q| q.contains("scope=404")) {
        return json_error(StatusCode::NOT_FOUND, "SPOKE-404 does not exist");
    }
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(SEARCH_TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, SEARCH_TAG)]).into_response();
    }
    let body = json!({"rev": 7, "query": "x", "results": [{"id": 4, "title": "Fuzzy search"}]});
    (
        [
            (header::ETAG, SEARCH_TAG),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

async fn stub_tracked(State(log): State<Log>, RawQuery(q): RawQuery, h: HeaderMap) -> Response {
    record(&log, "/api/tracked", &q, &h);
    let body = json!({
        "time_zone": "America/Chicago", "today": "2026-11-27",
        "nodes": [{"node": {"id": 1017, "title": "Epic", "tracked": true},
                   "path": [{"id": 1, "title": "To do"}],
                   "progress": {"done": 2, "in_progress": 1, "total": 9},
                   "tracked_at": "2026-11-27T08:00:00Z"}]
    });
    ([(header::ETAG, TAG)], axum::Json(body)).into_response()
}

const TOOLS_TAG: &str = "W/\"tl.7\"";

/// A Spokes 0.45.0 `/api/tools`: the list, with one read and one write tool.
async fn stub_tools(State(log): State<Log>, RawQuery(q): RawQuery, h: HeaderMap) -> Response {
    record(&log, "/api/tools", &q, &h);
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(TOOLS_TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, TOOLS_TAG)]).into_response();
    }
    let body = json!({"rev": 7, "version": "0.45.0", "time_zone": "UTC", "today": "2026-12-19",
        "instructions": "Spokes is one tree.",
        "tools": [
            {"name": "next", "description": "What to do.", "input_schema": {"type": "object", "properties": {}}, "read_only": true},
            {"name": "add", "description": "Add.", "input_schema": {"type": "object", "properties": {}}, "read_only": false}]});
    (
        [
            (header::ETAG, TOOLS_TAG),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

/// A Spokes 0.45.0 `/api/tools/{name}`: runs nothing, echoes the tool and args.
async fn stub_tool(
    State(log): State<Log>,
    Path(tool): Path<String>,
    RawQuery(q): RawQuery,
    h: HeaderMap,
) -> Response {
    record(&log, &format!("/api/tools/{tool}"), &q, &h);
    if tool == "add" {
        return json_error(StatusCode::NOT_FOUND, "not a read-only tool");
    }
    let body = json!({"rev": 7, "version": "0.45.0", "time_zone": "UTC", "today": "2026-12-19",
        "tool": tool, "args": {}, "text": "UP NEXT\n  SPOKE-1  Do it", "is_error": false});
    (
        [(header::CONTENT_TYPE, "application/json")],
        body.to_string(),
    )
        .into_response()
}

const DOC_TAG: &str = "W/\"d.7\"";
const DOC_HTML: &str = "<!DOCTYPE html><html><body><h1>Road</h1><script>1</script></body></html>";

/// A Spokes 0.43.0 documents route: node 3 has a roadmap (versions 1 and 2), others none.
async fn stub_doc_versions(
    State(log): State<Log>,
    Path((id, kind)): Path<(String, String)>,
    RawQuery(q): RawQuery,
    h: HeaderMap,
) -> Response {
    record(&log, &format!("/api/nodes/{id}/documents/{kind}"), &q, &h);
    if id != "3" || kind != "roadmap" {
        return json_error(StatusCode::NOT_FOUND, &format!("SPOKE-{id} has no {kind}"));
    }
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(DOC_TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, DOC_TAG)]).into_response();
    }
    let body = json!({"rev": 7, "version": "0.43.0", "node": 3, "kind": "roadmap",
        "versions": [{"version": 2, "title": "Plan", "bytes": 70, "created_at": "2026-12-16T10:00:00Z", "agent": "a"},
                     {"version": 1, "title": "Plan", "bytes": 60, "created_at": "2026-12-10T10:00:00Z", "agent": "a"}]});
    (
        [
            (header::ETAG, DOC_TAG),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

async fn stub_doc(
    State(log): State<Log>,
    Path((id, kind, version)): Path<(String, String, String)>,
    RawQuery(q): RawQuery,
    h: HeaderMap,
) -> Response {
    record(
        &log,
        &format!("/api/nodes/{id}/documents/{kind}/{version}"),
        &q,
        &h,
    );
    if id != "3" || kind != "roadmap" || version == "9" {
        return json_error(StatusCode::NOT_FOUND, &format!("SPOKE-{id} has no {kind}"));
    }
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(DOC_TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, DOC_TAG)]).into_response();
    }
    let body = json!({"rev": 7, "version": "0.43.0", "node": 3, "node_title": "Deploy",
        "kind": "roadmap",
        "document": {"version": 2, "title": "Plan", "bytes": 70, "created_at": "2026-12-16T10:00:00Z", "agent": "a"},
        "current_version": 2, "changes_since": 4, "html": DOC_HTML});
    (
        [
            (header::ETAG, DOC_TAG),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

async fn stub_info(State(log): State<Log>, RawQuery(q): RawQuery, h: HeaderMap) -> Response {
    record(&log, "/api/info", &q, &h);
    if h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some(DOC_TAG) {
        return (StatusCode::NOT_MODIFIED, [(header::ETAG, DOC_TAG)]).into_response();
    }
    let body = json!({"rev": 7, "version": "0.43.0", "schema": 12,
        "encourage_documents": true, "max_document_bytes": 524288});
    (
        [
            (header::ETAG, DOC_TAG),
            (header::CONTENT_TYPE, "application/json"),
        ],
        body.to_string(),
    )
        .into_response()
}

/// Like Spokes, compresses error bodies when gzip is accepted (the body here is not real
/// gzip: the service must not try to read it, only ask again for the plain text).
async fn gzip_missing_endpoint(h: HeaderMap) -> Response {
    let gzip = h
        .get(header::ACCEPT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.contains("gzip"));
    if gzip {
        (
            StatusCode::NOT_FOUND,
            [
                (header::CONTENT_TYPE, "application/json"),
                (header::CONTENT_ENCODING, "gzip"),
            ],
            vec![0x1f_u8, 0x8b, 0x08, 0x00, 0xde, 0xad],
        )
            .into_response()
    } else {
        json_error(StatusCode::NOT_FOUND, "no such endpoint; use /api/tree")
    }
}

async fn spawn(router: Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    addr
}

/// A Spokes 0.2.0 stand-in.
async fn new_spokes(log: Log) -> SocketAddr {
    spawn(
        Router::new()
            .route("/health", get(|| async { "ok" }))
            .route("/api/tree", get(stub_tree))
            .route("/api/nodes/{id}", get(stub_node))
            .route("/api/tracked", get(gzip_missing_endpoint))
            .route(
                "/api/history",
                get(|| async {
                    json_error(
                        StatusCode::NOT_FOUND,
                        "no such endpoint; use /api/tree or /api/nodes/{id}",
                    )
                }),
            )
            .route(
                "/api/search",
                get(|| async {
                    json_error(
                        StatusCode::NOT_FOUND,
                        "no such endpoint; use /api/tree, /api/nodes/{id} or /api/history",
                    )
                }),
            )
            .fallback(|| async { json_error(StatusCode::NOT_FOUND, "no such endpoint") })
            .with_state(log),
    )
    .await
}

/// A Spokes 0.4.0 stand-in: the 0.2.0 routes plus `/api/history`.
async fn history_spokes(log: Log) -> SocketAddr {
    spawn(
        Router::new()
            .route("/health", get(|| async { "ok" }))
            .route("/api/tree", get(stub_tree))
            .route("/api/history", get(stub_history))
            .route("/api/search", get(stub_search))
            .route("/api/tracked", get(stub_tracked))
            .route("/api/info", get(stub_info))
            .route("/api/tools", get(stub_tools))
            .route("/api/tools/{tool}", get(stub_tool))
            .route("/api/nodes/{id}/documents/{kind}", get(stub_doc_versions))
            .route("/api/nodes/{id}/documents/{kind}/{version}", get(stub_doc))
            .fallback(|| async { json_error(StatusCode::NOT_FOUND, "no such endpoint") })
            .with_state(log),
    )
    .await
}

/// A Spokes 0.1.0 stand-in: `/health` only, untyped empty 404 elsewhere.
async fn old_spokes() -> SocketAddr {
    spawn(Router::new().route("/health", get(|| async { "ok" }))).await
}

/// An address nothing listens on.
async fn dead_addr() -> SocketAddr {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    drop(l);
    addr
}

struct Env {
    base: String,
    log: Log,
    http: reqwest::Client,
}

async fn start() -> Env {
    let log: Log = Arc::default();
    let new = new_spokes(log.clone()).await;
    let hist = history_spokes(log.clone()).await;
    let old = old_spokes().await;
    let dead = dead_addr().await;
    let servers = parse_servers(&format!(
        "New=http://{new},Old=http://{old},Dead=http://{dead},Hist=http://{hist}"
    ))
    .unwrap();
    let config = Config {
        bind: "127.0.0.1:0".parse().unwrap(),
        servers,
        update_check: false,
        github_api: spokes_view::config::DEFAULT_GITHUB_API.to_string(),
    };
    let app = spokes_view::app(&config).unwrap();
    let addr = spawn(app).await;
    Env {
        base: format!("http://{addr}"),
        log,
        http: reqwest::Client::builder().no_proxy().build().unwrap(),
    }
}

impl Env {
    async fn get(&self, path: &str) -> reqwest::Response {
        self.http
            .get(format!("{}{path}", self.base))
            .send()
            .await
            .unwrap()
    }

    async fn json(&self, path: &str) -> (StatusCode, Value) {
        let r = self.get(path).await;
        let status = r.status();
        let r = r.bytes().await.unwrap();
        let v = serde_json::from_slice(&r)
            .unwrap_or_else(|e| panic!("{path}: {status} {e}: {}", String::from_utf8_lossy(&r)));
        (status, v)
    }

    fn seen(&self) -> Vec<String> {
        self.log.lock().unwrap().requests.clone()
    }
}

#[tokio::test]
async fn health_and_page() {
    let env = start().await;
    let r = env.get("/health").await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.text().await.unwrap(), "ok");
    // The page is either the embedded build or a clear "not built" message.
    let r = env.get("/").await;
    assert!(
        r.status() == StatusCode::OK || r.status() == StatusCode::SERVICE_UNAVAILABLE,
        "{}",
        r.status()
    );
    assert!(r.headers().contains_key(header::CONTENT_SECURITY_POLICY));
    assert_eq!(env.get("/nope.js").await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn server_list_shows_each_state_without_urls() {
    let env = start().await;
    let (status, v) = env.json("/api/servers").await;
    assert_eq!(status, StatusCode::OK);
    let s = v["servers"].as_array().unwrap();
    assert_eq!(s.len(), 4);
    assert_eq!(s[0]["name"], "New");
    assert_eq!(s[0]["status"], "ok");
    assert_eq!(s[0]["version"], "0.2.0");
    assert_eq!(s[1]["name"], "Old");
    assert_eq!(s[1]["status"], "too_old");
    assert_eq!(
        s[1]["message"],
        "this Spokes server is older than 0.2.0 and has no read API"
    );
    assert_eq!(s[2]["name"], "Dead");
    assert_eq!(s[2]["status"], "unreachable");
    assert_eq!(s[3]["name"], "Hist");
    assert_eq!(s[3]["status"], "ok");
    assert!(
        !v.to_string().contains("127.0.0.1"),
        "URLs must not leak: {v}"
    );
}

#[tokio::test]
async fn tree_is_passed_through_with_canonical_parameters() {
    let env = start().await;
    let r = env.get("/api/servers/New/tree").await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.headers()[header::ETAG], TAG);
    assert_eq!(r.headers()[header::CACHE_CONTROL], "no-cache");
    let v: Value = serde_json::from_slice(&r.bytes().await.unwrap()).unwrap();
    assert_eq!(v["nodes"][0]["title"], "To do");

    // Names match without case; ids accept the SPOKE- form; values are re-written.
    let r = env
        .get("/api/servers/new/tree?root=SPOKE-12&depth=1&include_closed=TRUE")
        .await;
    assert_eq!(r.status(), StatusCode::OK);
    let seen = env.seen();
    assert_eq!(seen[0], "/api/tree?root=1&depth=3&include_closed=false");
    assert_eq!(seen[1], "/api/tree?root=12&depth=1&include_closed=true");
}

#[tokio::test]
async fn include_dropped_is_forwarded_only_when_sent() {
    let env = start().await;
    for path in [
        "/api/servers/New/tree?root=2&depth=1&include_closed=true&include_dropped=FALSE",
        "/api/servers/New/tree?include_dropped=1",
        "/api/servers/New/nodes/3?include_closed=1&include_dropped=0",
    ] {
        assert_eq!(env.get(path).await.status(), StatusCode::OK, "{path}");
    }
    let r = env
        .get("/api/servers/Hist/search?q=a&include_closed=true&include_dropped=false")
        .await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(
        env.seen(),
        vec![
            "/api/tree?root=2&depth=1&include_closed=true&include_dropped=false",
            "/api/tree?root=1&depth=3&include_closed=false&include_dropped=true",
            "/api/nodes/3?include_closed=true&include_dropped=false",
            "/api/search?q=a&include_closed=true&include_dropped=false",
        ]
    );
}

#[tokio::test]
async fn not_modified_is_passed_through() {
    let env = start().await;
    let r = env
        .http
        .get(format!("{}/api/servers/New/tree", env.base))
        .header(header::IF_NONE_MATCH, TAG)
        .header(header::ORIGIN, "http://evil.example")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(r.headers()[header::ETAG], TAG);
    assert!(r.bytes().await.unwrap().is_empty());
    // The browser's Origin is never forwarded (Spokes would refuse it).
    assert_eq!(env.log.lock().unwrap().origins, 0);
}

#[tokio::test]
async fn node_detail() {
    let env = start().await;
    let (status, v) = env.json("/api/servers/New/nodes/SPOKE-3").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["node"]["notes"], "the plan");
    assert_eq!(env.seen(), vec!["/api/nodes/3?include_closed=false"]);

    let (status, v) = env.json("/api/servers/New/nodes/99").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "not_found");
    assert!(v["error"].as_str().unwrap().contains("SPOKE-99"), "{v}");

    let (status, v) = env.json("/api/servers/New/tree?root=404").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "not_found");
}

#[tokio::test]
async fn unknown_server_is_refused_without_any_upstream_call() {
    let env = start().await;
    for path in [
        "/api/servers/Nope/tree",
        "/api/servers/Nope/nodes/3",
        "/api/servers/Nope/history",
        "/api/servers/Nope/search?q=hello",
        "/api/servers/http:%2F%2F127.0.0.1:1%2F/tree",
    ] {
        let (status, v) = env.json(path).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}");
        assert_eq!(v["code"], "unknown_server", "{path}");
    }
    assert!(env.seen().is_empty());
}

#[tokio::test]
async fn unreachable_upstream() {
    let env = start().await;
    let (status, v) = env.json("/api/servers/Dead/tree").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(v["code"], "unreachable");
    assert!(
        v["error"]
            .as_str()
            .unwrap()
            .contains("'Dead' is unreachable"),
        "{v}"
    );
    let (_, v) = env.json("/api/servers/Dead/nodes/1").await;
    assert_eq!(v["code"], "unreachable");
}

#[tokio::test]
async fn too_old_upstream() {
    let env = start().await;
    for path in ["/api/servers/Old/tree", "/api/servers/Old/nodes/3"] {
        let (status, v) = env.json(path).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY, "{path}");
        assert_eq!(v["code"], "too_old");
        assert_eq!(
            v["error"],
            "this Spokes server is older than 0.2.0 and has no read API"
        );
    }
}

#[tokio::test]
async fn bad_parameters_never_reach_upstream() {
    let env = start().await;
    for path in [
        "/api/servers/New/tree?depth=11",
        "/api/servers/New/tree?depth=-1",
        "/api/servers/New/tree?depth=two",
        "/api/servers/New/tree?root=0",
        "/api/servers/New/tree?root=abc",
        "/api/servers/New/tree?root=1%26depth%3D10",
        "/api/servers/New/tree?root=1&root=2",
        "/api/servers/New/tree?include_closed=maybe",
        "/api/servers/New/tree?include_dropped=maybe",
        "/api/servers/New/tree?include_dropped=true&include_dropped=false",
        "/api/servers/New/nodes/3?include_dropped=maybe",
        "/api/servers/Hist/search?q=a&include_dropped=maybe",
        "/api/servers/New/tree?url=http://evil.example",
        "/api/servers/New/nodes/x",
        "/api/servers/New/nodes/0",
        "/api/servers/New/nodes/3?depth=1",
        "/api/servers/Hist/history?root=0",
        "/api/servers/Hist/history?root=abc",
        "/api/servers/Hist/history?root=1%26x%3D1",
        "/api/servers/Hist/history?root=1&root=2",
        "/api/servers/Hist/history?depth=3",
        "/api/servers/Hist/history?url=http://evil.example",
        "/api/servers?x=1",
        "/api/servers/Hist/search",
        "/api/servers/Hist/search?q=",
        "/api/servers/Hist/search?q=%20",
        "/api/servers/Hist/search?q=!!!",
        &format!("/api/servers/Hist/search?q={}", "a".repeat(201)),
        "/api/servers/Hist/search?q=a&limit=0",
        "/api/servers/Hist/search?q=a&limit=51",
        "/api/servers/Hist/search?q=a&limit=x",
        "/api/servers/Hist/search?q=a&offset=-1",
        "/api/servers/Hist/search?q=a&offset=10001",
        "/api/servers/Hist/search?q=a&offset=x",
        "/api/servers/Hist/search?q=a&match=some",
        "/api/servers/Hist/search?q=a&match=",
        "/api/servers/Hist/search?q=a&include_closed=maybe",
        "/api/servers/Hist/search?q=a&scope=banana",
        "/api/servers/Hist/search?q=a&root=1",
        "/api/servers/Hist/search?q=a&q=b",
        "/api/servers/Hist/nodes/3/documents/notes",
        "/api/servers/Hist/nodes/x/documents/roadmap",
        "/api/servers/Hist/nodes/3/documents/roadmap?x=1",
        "/api/servers/Hist/nodes/3/documents/roadmap/0",
        "/api/servers/Hist/nodes/3/documents/roadmap/-1",
        "/api/servers/Hist/nodes/3/documents/roadmap/1.5",
        "/api/servers/Hist/nodes/3/documents/roadmap/+1",
        "/api/servers/Hist/nodes/3/documents/roadmap/newest",
        "/api/servers/Hist/nodes/3/documents/roadmap/latest?x=1",
        "/api/servers/Hist/nodes/3/documents/other/latest",
        "/api/servers/Hist/info?x=1",
        "/doc/Hist/x/roadmap/latest",
        "/doc/Hist/3/notes/latest",
        "/doc/Hist/3/roadmap/0",
        "/doc/Hist/3/roadmap/1%26x",
    ] {
        let r = env.get(path).await;
        assert_eq!(r.status(), StatusCode::BAD_REQUEST, "{path}");
        if !path.starts_with("/doc/") {
            let v: Value = serde_json::from_slice(&r.bytes().await.unwrap()).unwrap();
            assert_eq!(v["code"], "bad_request", "{path}");
        }
    }
    assert!(env.seen().is_empty(), "{:?}", env.seen());

    let r = env
        .http
        .post(format!("{}/api/servers/New/tree", env.base))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::METHOD_NOT_ALLOWED);
    let (status, v) = env.json("/api/nothing").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "not_found");
}

#[tokio::test]
async fn history_is_passed_through_with_canonical_parameters() {
    let env = start().await;
    let r = env.get("/api/servers/Hist/history").await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.headers()[header::ETAG], HIST_TAG);
    assert_eq!(r.headers()[header::CACHE_CONTROL], "no-cache");
    let v: Value = serde_json::from_slice(&r.bytes().await.unwrap()).unwrap();
    assert_eq!(v["version"], "0.4.0");

    let r = env.get("/api/servers/hist/history?root=SPOKE-12").await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(env.seen(), vec!["/api/history", "/api/history?root=12"]);
}

#[tokio::test]
async fn history_not_modified_gzip_and_origin() {
    let env = start().await;
    let r = env
        .http
        .get(format!("{}/api/servers/Hist/history?root=3", env.base))
        .header(header::IF_NONE_MATCH, HIST_TAG)
        .header(header::ORIGIN, "http://evil.example")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(r.headers()[header::ETAG], HIST_TAG);
    assert!(r.bytes().await.unwrap().is_empty());

    let r = env
        .http
        .get(format!("{}/api/servers/Hist/history", env.base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.headers()[header::CONTENT_ENCODING], "gzip");
    assert_eq!(r.bytes().await.unwrap().as_ref(), GZ_BODY);
    assert_eq!(env.log.lock().unwrap().origins, 0);
}

#[tokio::test]
async fn history_errors() {
    let env = start().await;
    let (status, v) = env.json("/api/servers/Hist/history?root=404").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "not_found");
    assert!(v["error"].as_str().unwrap().contains("SPOKE-404"), "{v}");

    // A 0.2.0/0.3.0 answers "no such endpoint", which is not a missing node.
    let (status, v) = env.json("/api/servers/New/history").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(v["code"], "history_unsupported");
    assert_eq!(
        v["error"],
        "this Spokes server is older than 0.4.0 and has no history API"
    );

    let (_, v) = env.json("/api/servers/Old/history").await;
    assert_eq!(v["code"], "too_old");
    let (_, v) = env.json("/api/servers/Dead/history").await;
    assert_eq!(v["code"], "unreachable");
}

#[tokio::test]
async fn search_is_passed_through_with_canonical_parameters() {
    let env = start().await;
    let r = env
        .get("/api/servers/hist/search?scope=SPOKE-4&q=%20fuzy%20serch%20&include_closed=1&limit=5")
        .await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.headers()[header::ETAG], SEARCH_TAG);
    assert_eq!(r.headers()[header::CACHE_CONTROL], "no-cache");
    let v: Value = serde_json::from_slice(&r.bytes().await.unwrap()).unwrap();
    assert_eq!(v["results"][0]["id"], 4);

    let r = env
        .get("/api/servers/Hist/search?q=a%26b%3Dc%2B%C3%A9")
        .await;
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(
        env.seen(),
        vec![
            "/api/search?q=fuzy%20serch&limit=5&include_closed=true&scope=4",
            "/api/search?q=a%26b%3Dc%2B%C3%A9",
        ]
    );
}

#[tokio::test]
async fn search_forwards_offset_and_match_only_when_sent() {
    let env = start().await;
    for u in [
        "/api/servers/Hist/search?q=a&offset=0&match=all",
        "/api/servers/Hist/search?q=a&offset=10000&match=any&limit=10",
        "/api/servers/Hist/search?q=a",
        "/api/servers/Hist/search?q=a&match=BEST",
    ] {
        assert_eq!(env.get(u).await.status(), StatusCode::OK);
    }
    assert_eq!(
        env.seen(),
        vec![
            "/api/search?q=a&offset=0&match=all",
            "/api/search?q=a&limit=10&offset=10000&match=any",
            "/api/search?q=a",
            "/api/search?q=a&match=best",
        ]
    );
}

#[tokio::test]
async fn search_not_modified_and_origin() {
    let env = start().await;
    let r = env
        .http
        .get(format!("{}/api/servers/Hist/search?q=abc", env.base))
        .header(header::IF_NONE_MATCH, SEARCH_TAG)
        .header(header::ORIGIN, "http://evil.example")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(r.headers()[header::ETAG], SEARCH_TAG);
    assert!(r.bytes().await.unwrap().is_empty());
    assert_eq!(env.log.lock().unwrap().origins, 0);
}

#[tokio::test]
async fn search_errors() {
    let env = start().await;
    let (status, v) = env.json("/api/servers/Hist/search?q=a&scope=404").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "not_found");
    assert!(v["error"].as_str().unwrap().contains("SPOKE-404"), "{v}");

    // A pre-0.5.0 server answers "no such endpoint", which is not a missing node.
    let (status, v) = env.json("/api/servers/New/search?q=abc&scope=3").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(v["code"], "search_unsupported");
    assert_eq!(
        v["error"],
        "this Spokes server is older than 0.5.0 and has no search API"
    );

    let (_, v) = env.json("/api/servers/Old/search?q=abc").await;
    assert_eq!(v["code"], "too_old");
    let (_, v) = env.json("/api/servers/Dead/search?q=abc").await;
    assert_eq!(v["code"], "unreachable");
}

#[tokio::test]
async fn tracked_is_passed_through_and_old_servers_say_so() {
    let env = start().await;
    let (status, v) = env.json("/api/servers/Hist/tracked").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["nodes"][0]["node"]["id"], 1017);
    assert_eq!(v["nodes"][0]["progress"]["total"], 9);
    assert!(
        env.seen().contains(&"/api/tracked".to_string()),
        "{:?}",
        env.seen()
    );

    // It takes no parameters; anything else is refused before reaching Spokes.
    let before = env.seen().len();
    let (status, v) = env.json("/api/servers/Hist/tracked?root=1").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(v["code"], "bad_request");
    assert_eq!(env.seen().len(), before);

    // A Spokes older than 0.15.0 answers "no such endpoint".
    let (status, v) = env.json("/api/servers/New/tracked").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(v["code"], "tracked_unsupported");
    assert_eq!(
        v["error"],
        "this Spokes server is older than 0.15.0 and has no tracked list"
    );
    let (_, v) = env.json("/api/servers/Old/tracked").await;
    assert_eq!(v["code"], "too_old");
    let (_, v) = env.json("/api/servers/Dead/tracked").await;
    assert_eq!(v["code"], "unreachable");
}

#[tokio::test]
async fn tools_are_passed_through_and_validated_at_the_boundary() {
    let env = start().await;
    let (status, v) = env.json("/api/servers/Hist/tools").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["tools"][0]["name"], "next");
    let r = env
        .http
        .get(format!("{}/api/servers/Hist/tools", env.base))
        .header(header::IF_NONE_MATCH, TOOLS_TAG)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::NOT_MODIFIED);

    let (status, v) = env
        .json("/api/servers/Hist/tools/next?args=%7B%22limit%22%3A5%7D")
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["is_error"], false);
    assert!(
        env.seen()
            .contains(&"/api/tools/next?args=%7B%22limit%22%3A5%7D".to_string()),
        "{:?}",
        env.seen()
    );
    // No args means an empty object.
    let (status, _) = env.json("/api/servers/Hist/tools/recent").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        env.seen()
            .contains(&"/api/tools/recent?args=%7B%7D".to_string())
    );

    // Write tools and unknown names are a 404 and never forwarded.
    let before = env.seen().len();
    for tool in ["add", "claim", "NEXT", "..%2Fhealth"] {
        let (status, v) = env.json(&format!("/api/servers/Hist/tools/{tool}")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{tool}");
        assert_eq!(v["code"], "not_found", "{tool}");
    }
    // Bad args, extra parameters and an oversized args never reach Spokes.
    let big = format!("%7B%22query%22%3A%22{}%22%7D", "a".repeat(4100));
    for path in [
        "/api/servers/Hist/tools/next?args=nope".to_string(),
        "/api/servers/Hist/tools/next?args=%5B%5D".to_string(),
        "/api/servers/Hist/tools/next?x=1".to_string(),
        "/api/servers/Hist/tools/next?args=%7B%7D&args=%7B%7D".to_string(),
        "/api/servers/Hist/tools?x=1".to_string(),
        format!("/api/servers/Hist/tools/search?args={big}"),
    ] {
        let (status, v) = env.json(&path).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(v["code"], "bad_request", "{path}");
    }
    assert_eq!(env.seen().len(), before);

    // A Spokes older than 0.45.0 answers "no such endpoint".
    for path in ["/api/servers/New/tools", "/api/servers/New/tools/next"] {
        let (status, v) = env.json(path).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY, "{path}");
        assert_eq!(v["code"], "tools_unsupported", "{path}");
    }
    let (_, v) = env.json("/api/servers/Old/tools").await;
    assert_eq!(v["code"], "too_old");
    let (_, v) = env.json("/api/servers/Dead/tools/next").await;
    assert_eq!(v["code"], "unreachable");
}

#[tokio::test]
async fn a_gzipped_missing_endpoint_is_still_recognised() {
    // Browsers always accept gzip; Spokes then compresses its 404 "no such endpoint" too.
    let env = start().await;
    let r = env
        .http
        .get(format!("{}/api/servers/New/tracked", env.base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::BAD_GATEWAY);
    let v: Value = gunzipped_json(r).await;
    assert_eq!(v["code"], "tracked_unsupported", "{v}");
}

#[tokio::test]
async fn documents_are_passed_through() {
    let env = start().await;
    let (status, v) = env
        .json("/api/servers/Hist/nodes/SPOKE-3/documents/roadmap")
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["versions"][0]["version"], 2);
    let (status, v) = env
        .json("/api/servers/Hist/nodes/3/documents/roadmap/latest")
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["document"]["version"], 2);
    assert_eq!(v["version"], "0.43.0");
    assert_eq!(v["html"], DOC_HTML);
    let (status, v) = env.json("/api/servers/Hist/info").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(v["encourage_documents"], true);
    let seen = env.seen();
    for p in [
        "/api/nodes/3/documents/roadmap",
        "/api/nodes/3/documents/roadmap/latest",
        "/api/info",
    ] {
        assert!(seen.contains(&p.to_string()), "{p} in {seen:?}");
    }

    // 304 passthrough.
    for path in [
        "/api/servers/Hist/nodes/3/documents/roadmap",
        "/api/servers/Hist/nodes/3/documents/roadmap/2",
        "/api/servers/Hist/info",
    ] {
        let r = env
            .http
            .get(format!("{}{path}", env.base))
            .header(header::IF_NONE_MATCH, DOC_TAG)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::NOT_MODIFIED, "{path}");
        assert_eq!(r.headers()[header::ETAG], DOC_TAG);
    }

    // A node without one: Spokes' own 404 becomes not_found.
    let (status, v) = env
        .json("/api/servers/Hist/nodes/4/documents/takeaway")
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "not_found");

    // Unknown server, other failures.
    let (status, v) = env.json("/api/servers/Nope/info").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(v["code"], "unknown_server");
    let (_, v) = env
        .json("/api/servers/Nope/nodes/3/documents/roadmap")
        .await;
    assert_eq!(v["code"], "unknown_server");
    let (_, v) = env.json("/api/servers/Dead/info").await;
    assert_eq!(v["code"], "unreachable");
    let (_, v) = env.json("/api/servers/Old/info").await;
    assert_eq!(v["code"], "too_old");
}

#[tokio::test]
async fn older_spokes_say_documents_are_unsupported() {
    let env = start().await;
    for path in [
        "/api/servers/New/info",
        "/api/servers/New/nodes/3/documents/roadmap",
        "/api/servers/New/nodes/3/documents/roadmap/latest",
    ] {
        let r = env
            .http
            .get(format!("{}{path}", env.base))
            .header(header::ACCEPT_ENCODING, "gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), StatusCode::BAD_GATEWAY, "{path}");
        let v: Value = gunzipped_json(r).await;
        assert_eq!(v["code"], "documents_unsupported", "{path}");
        assert_eq!(
            v["error"],
            "this Spokes server is older than 0.43.0 and has no documents"
        );
    }
    let r = env.get("/doc/New/3/roadmap/latest").await;
    assert_eq!(r.status(), StatusCode::BAD_GATEWAY);
}

const WANT_CSP: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; \
     style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; \
     connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

#[tokio::test]
async fn doc_serves_only_the_html_with_strict_headers() {
    let env = start().await;
    for v in ["latest", "2"] {
        let r = env.get(&format!("/doc/hist/SPOKE-3/roadmap/{v}")).await;
        assert_eq!(r.status(), StatusCode::OK);
        let h = r.headers().clone();
        assert_eq!(h[header::CONTENT_TYPE], "text/html; charset=utf-8");
        assert_eq!(h[header::CONTENT_SECURITY_POLICY], WANT_CSP);
        assert_eq!(h[header::X_FRAME_OPTIONS], "SAMEORIGIN");
        assert_eq!(h[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(h[header::REFERRER_POLICY], "no-referrer");
        assert_eq!(h[header::CACHE_CONTROL], "no-cache");
        assert_eq!(r.text().await.unwrap(), DOC_HTML);
    }
    // Errors carry the same headers and no document text.
    for path in [
        "/doc/Hist/4/takeaway/latest",
        "/doc/Hist/3/roadmap/9",
        "/doc/Nope/3/roadmap/latest",
        "/doc/Dead/3/roadmap/latest",
        "/doc/Hist/x/roadmap/latest",
    ] {
        let r = env.get(path).await;
        assert!(!r.status().is_success(), "{path}");
        assert_eq!(r.headers()[header::CONTENT_SECURITY_POLICY], WANT_CSP);
        assert_eq!(r.headers()[header::X_FRAME_OPTIONS], "SAMEORIGIN");
        assert!(!r.text().await.unwrap().contains("Road"));
    }
    assert_eq!(
        env.get("/doc/Hist/4/takeaway/latest").await.status(),
        StatusCode::NOT_FOUND
    );

    // Everything else keeps the page's own policy.
    for path in ["/", "/api/servers", "/nope.js"] {
        let r = env.get(path).await;
        let csp = r.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(csp.contains("frame-ancestors 'none'"), "{path}: {csp}");
        assert_eq!(r.headers()[header::X_FRAME_OPTIONS], "DENY", "{path}");
    }
    // A /doc path no route handles is not left without headers.
    let r = env.get("/doc/unknown").await;
    assert_eq!(r.headers()[header::X_FRAME_OPTIONS], "DENY");
}

/// The built page, or `None` when `web/dist` was not built (the page then says 503).
async fn built_page(env: &Env) -> Option<String> {
    let r = env.get("/").await;
    (r.status() == StatusCode::OK).then_some(())?;
    r.text().await.ok()
}

fn first_asset(html: &str, ext: &str) -> String {
    let end = html
        .find(&format!(".{ext}\""))
        .expect("asset in index.html");
    let start = html[..end].rfind("/assets/").expect("assets path");
    html[start..end + ext.len() + 1].to_string()
}

#[tokio::test]
async fn static_files_are_compressed_and_cached_as_designed() {
    let env = start().await;
    let Some(html) = built_page(&env).await else {
        return;
    };
    let js = first_asset(&html, "js");

    let plain = env.get(&js).await;
    assert!(!plain.headers().contains_key(header::CONTENT_ENCODING));
    let plain_len = plain.bytes().await.unwrap().len();

    let gz = env
        .http
        .get(format!("{}{js}", env.base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(gz.headers()[header::CONTENT_ENCODING], "gzip");
    assert_eq!(
        gz.headers()[header::CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    assert!(gz.bytes().await.unwrap().len() < plain_len / 2);

    let br = env
        .http
        .get(format!("{}{js}", env.base))
        .header(header::ACCEPT_ENCODING, "br, gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(br.headers()[header::CONTENT_ENCODING], "br");

    // index.html stays uncached (compressed or not).
    for path in ["/", "/index.html"] {
        let r = env
            .http
            .get(format!("{}{path}", env.base))
            .header(header::ACCEPT_ENCODING, "gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(r.headers()[header::CACHE_CONTROL], "no-cache", "{path}");
    }
}

#[tokio::test]
async fn favicon_is_cached_for_a_day() {
    let env = start().await;
    if built_page(&env).await.is_none() {
        return;
    }
    let r = env.get("/favicon.svg").await;
    if r.status() == StatusCode::OK {
        assert_eq!(r.headers()[header::CACHE_CONTROL], "public, max-age=86400");
    }
}

#[tokio::test]
async fn api_passthrough_is_not_encoded_twice() {
    let env = start().await;
    let r = env
        .http
        .get(format!("{}/api/servers/Hist/history", env.base))
        .header(header::ACCEPT_ENCODING, "br, gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    // Upstream's own gzip, byte for byte: the layer neither re-encodes nor swaps it for br.
    assert_eq!(r.headers()[header::CONTENT_ENCODING], "gzip");
    assert_eq!(r.bytes().await.unwrap().as_ref(), GZ_BODY);
}

/// The JSON body of a reply that may have been gzipped on its way out (the service compresses
/// its own error bodies for a client that accepts gzip).
async fn gunzipped_json(r: reqwest::Response) -> Value {
    use std::io::Read;
    let gz = r
        .headers()
        .get(header::CONTENT_ENCODING)
        .is_some_and(|v| v == "gzip");
    let bytes = r.bytes().await.unwrap();
    if !gz {
        return serde_json::from_slice(&bytes).unwrap();
    }
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(bytes.as_ref())
        .read_to_end(&mut out)
        .unwrap();
    serde_json::from_slice(&out).unwrap()
}
