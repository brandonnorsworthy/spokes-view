//! `GET /doc/{name}/{id}/{kind}/{version}`: one Spokes document page, served as a web page.
//!
//! The HTML was written by an agent, so it is untrusted. It is served alone (never inside
//! JSON) with a policy that lets it run its own inline script and style but nothing else:
//! no network, no cookies or storage (the `sandbox` directive gives it an opaque origin),
//! no popups, no navigation, no forms. The page's viewer frames it with `sandbox="allow-scripts"`
//! as well, so the restriction does not rest on this header alone.

use axum::extract::{Path, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Router, body::Bytes};
use serde::Deserialize;

use crate::api::{self, AppState};
use crate::upstream::{self, UpstreamError};

/// What the document page may do: run inline script and style, show embedded images.
pub const DOC_CSP: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; \
     style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; \
     connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/doc/{name}/{id}/{kind}/{version}", get(doc))
        .with_state(state)
}

/// Adds the strict headers every `/doc` answer carries.
fn harden(mut res: Response) -> Response {
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(DOC_CSP),
    );
    h.insert(
        header::X_FRAME_OPTIONS,
        HeaderValue::from_static("SAMEORIGIN"),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    res
}

fn text_page(status: StatusCode, message: &str) -> Response {
    harden(
        (
            status,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            message.to_string(),
        )
            .into_response(),
    )
}

#[derive(Deserialize)]
struct DocBody {
    html: String,
}

async fn doc(
    State(state): State<AppState>,
    Path((name, id, kind, version)): Path<(String, String, String, String)>,
) -> Response {
    let checked = (|| {
        let server = state.server(&name)?;
        let id = api::parse_id(&id, "id")?;
        let kind = api::parse_kind(&kind)?;
        let version = api::parse_doc_version(&version)?;
        Ok::<_, api::ApiError>((server, id, kind, version))
    })();
    let (server, id, kind, version) = match checked {
        Ok(v) => v,
        Err(e) => return text_page(e.status(), e.message()),
    };
    // Uncompressed, so the JSON can be read here.
    let got = upstream::get(
        state.client(),
        server,
        &format!("/api/nodes/{id}/documents/{kind}/{version}"),
        None,
        false,
    )
    .await;
    match got {
        Ok(p) => match serde_json::from_slice::<DocBody>(&p.body) {
            Ok(d) => harden(
                (
                    [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
                    Bytes::from(d.html),
                )
                    .into_response(),
            ),
            Err(_) => text_page(
                StatusCode::BAD_GATEWAY,
                "the Spokes server sent a page this viewer cannot read",
            ),
        },
        Err(UpstreamError::NotFound(msg)) if !upstream::is_missing_endpoint(&msg) => {
            text_page(StatusCode::NOT_FOUND, "there is no such page on this node")
        }
        Err(e) => {
            let e = api::documents_error(server, e, "that page");
            text_page(e.status(), e.message())
        }
    }
}
