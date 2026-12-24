//! "Is there a newer release?" for Spokes View itself and for the Spokes server(s).
//!
//! The page can't call GitHub (its CSP only allows its own origin), so the backend asks, at
//! most once per repo per [`CACHE_TTL`], failures included. The newest release is taken from
//! the repo's version tags (`vX.Y.Z`), because the repos publish tags, not GitHub Releases.
//! No token, one request per repo, nothing at all when `SPOKES_VIEW_UPDATE_CHECK` is off.

use std::cmp::Ordering;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

/// How long an answer (or a failure) is reused before GitHub is asked again.
pub const CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);
/// Longest a request to GitHub may take, so `/api/versions` never waits longer than this.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(5);

/// The GitHub repos whose tags are the releases.
pub const VIEW_REPO: &str = "brandonnorsworthy/spokes-view";
pub const SPOKES_REPO: &str = "brandonnorsworthy/spokes";

/// `major.minor.patch`; compared field by field, so 0.10.0 is above 0.9.0.
pub type Semver = (u64, u64, u64);

/// Parses `1.2.3` or `v1.2.3`. Anything else (pre-releases such as `1.2.3-rc.1`, build
/// metadata, a short or non-numeric version) is `None`.
pub fn parse_semver(s: &str) -> Option<Semver> {
    let s = s.trim();
    let s = s.strip_prefix(['v', 'V']).unwrap_or(s);
    let mut parts = s.split('.');
    let mut num = || {
        let p = parts.next()?;
        if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        p.parse::<u64>().ok()
    };
    let v = (num()?, num()?, num()?);
    parts.next().is_none().then_some(v)
}

/// `current` against `latest`: `current`, `outdated`, `newer` or `unknown`.
pub fn status(current: Option<&str>, latest: Option<&str>) -> &'static str {
    match (
        current.and_then(parse_semver),
        latest.and_then(parse_semver),
    ) {
        (Some(c), Some(l)) => match c.cmp(&l) {
            Ordering::Equal => "current",
            Ordering::Less => "outdated",
            Ordering::Greater => "newer",
        },
        _ => "unknown",
    }
}

/// The highest stable version among tag names, without the `v` (`None` if there is none).
pub fn newest_tag<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<String> {
    names
        .into_iter()
        .filter_map(|n| parse_semver(n).map(|v| (v, n)))
        .max_by_key(|(v, _)| *v)
        .map(|((a, b, c), _)| format!("{a}.{b}.{c}"))
}

#[derive(Clone)]
struct Entry {
    latest: Option<String>,
    at: Instant,
    when: SystemTime,
}

/// What GitHub said (or didn't), and when it was asked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Latest {
    pub version: Option<String>,
    pub checked_at: Option<SystemTime>,
}

struct Slot {
    repo: &'static str,
    entry: Mutex<Option<Entry>>,
}

/// Cached, single-flight lookups of the newest release of both repos.
pub struct UpdateChecker {
    enabled: bool,
    api: String,
    ttl: Duration,
    view: Slot,
    spokes: Slot,
}

#[derive(Copy, Clone)]
pub enum Repo {
    View,
    Spokes,
}

impl UpdateChecker {
    pub fn new(enabled: bool, api: &str, ttl: Duration) -> UpdateChecker {
        let slot = |repo| Slot {
            repo,
            entry: Mutex::new(None),
        };
        UpdateChecker {
            enabled,
            api: api.trim_end_matches('/').to_string(),
            ttl,
            view: slot(VIEW_REPO),
            spokes: slot(SPOKES_REPO),
        }
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    /// The newest release of `repo`: from the cache, or from GitHub when the cache is empty
    /// or older than the TTL. A second caller waits for the first one's request (at most
    /// [`FETCH_TIMEOUT`]) instead of making its own. Never an error: a failure is `None`.
    pub async fn latest(&self, client: &reqwest::Client, repo: Repo) -> Latest {
        if !self.enabled {
            return Latest {
                version: None,
                checked_at: None,
            };
        }
        let slot = match repo {
            Repo::View => &self.view,
            Repo::Spokes => &self.spokes,
        };
        let mut guard = slot.entry.lock().await;
        if let Some(e) = guard.as_ref().filter(|e| e.at.elapsed() < self.ttl) {
            return Latest {
                version: e.latest.clone(),
                checked_at: Some(e.when),
            };
        }
        let latest = match fetch_newest(client, &self.api, slot.repo).await {
            Ok(v) => v,
            Err(why) => {
                tracing::warn!(repo = slot.repo, %why, "update check failed; will retry after the cache period");
                None
            }
        };
        let e = Entry {
            latest: latest.clone(),
            at: Instant::now(),
            when: SystemTime::now(),
        };
        let when = e.when;
        *guard = Some(e);
        Latest {
            version: latest,
            checked_at: Some(when),
        }
    }
}

async fn fetch_newest(
    client: &reqwest::Client,
    api: &str,
    repo: &str,
) -> Result<Option<String>, String> {
    #[derive(Deserialize)]
    struct Tag {
        name: String,
    }
    let res = client
        .get(format!("{api}/repos/{repo}/tags?per_page=100"))
        .header("Accept", "application/vnd.github+json")
        .timeout(FETCH_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "timed out".to_string()
            } else {
                "could not connect".to_string()
            }
        })?;
    if !res.status().is_success() {
        return Err(format!("GitHub answered {}", res.status().as_u16()));
    }
    let body = res.bytes().await.map_err(|_| "unreadable answer")?;
    let tags: Vec<Tag> = serde_json::from_slice(&body).map_err(|_| "unreadable answer")?;
    Ok(newest_tag(tags.iter().map(|t| t.name.as_str())))
}

/// One version line of `/api/versions`.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct VersionInfo {
    pub version: Option<String>,
    pub latest: Option<String>,
    pub status: &'static str,
    /// The release page of `latest` on GitHub, when it is known.
    pub url: Option<String>,
}

impl VersionInfo {
    pub fn new(version: Option<String>, latest: &Latest, repo: &str) -> VersionInfo {
        let status = status(version.as_deref(), latest.version.as_deref());
        VersionInfo {
            status,
            url: latest
                .version
                .as_ref()
                .map(|v| format!("https://github.com/{repo}/releases/tag/v{v}")),
            latest: latest.version.clone(),
            version,
        }
    }
}

/// `2026-12-19T16:04:05Z`.
pub fn rfc3339(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let (days, rem) = (secs / 86400, secs % 86400);
    // Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::routing::get;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

    #[test]
    fn semver_parses_and_compares_numerically() {
        assert_eq!(parse_semver("v0.44.0"), Some((0, 44, 0)));
        assert_eq!(parse_semver("1.2.3"), Some((1, 2, 3)));
        for bad in [
            "1.2",
            "1.2.3.4",
            "1.2.3-rc.1",
            "v1.2.3+b",
            "x.y.z",
            "",
            "1..3",
        ] {
            assert_eq!(parse_semver(bad), None, "{bad}");
        }
        assert_eq!(status(Some("0.9.0"), Some("0.10.0")), "outdated");
        assert_eq!(status(Some("0.10.0"), Some("0.9.0")), "newer");
        assert_eq!(status(Some("0.19.1"), Some("v0.19.1")), "current");
        assert_eq!(status(None, Some("0.19.1")), "unknown");
        assert_eq!(status(Some("0.19.1"), None), "unknown");
        assert_eq!(status(Some("dev"), Some("0.19.1")), "unknown");
    }

    #[test]
    fn newest_tag_ignores_prereleases_and_junk() {
        let tags = [
            "v0.9.0",
            "v0.10.0",
            "v0.19.1",
            "v0.20.0-rc.1",
            "nightly",
            "v0.17.10",
        ];
        assert_eq!(newest_tag(tags), Some("0.19.1".to_string()));
        assert_eq!(newest_tag(["latest", "v1-beta"]), None);
        assert_eq!(newest_tag([]), None);
    }

    #[test]
    fn rfc3339_formats() {
        assert_eq!(rfc3339(UNIX_EPOCH), "1970-01-01T00:00:00Z");
        let t = UNIX_EPOCH + Duration::from_secs(1_782_000_000 + 45);
        assert_eq!(rfc3339(t), "2026-06-21T00:00:45Z");
        let leap = UNIX_EPOCH + Duration::from_secs(1_709_208_000);
        assert_eq!(rfc3339(leap), "2024-02-29T12:00:00Z");
    }

    /// A stand-in for api.github.com that counts requests; `fail` makes it answer 500.
    async fn mock(fail: bool) -> (String, Arc<AtomicUsize>) {
        let hits = Arc::new(AtomicUsize::new(0));
        let h = hits.clone();
        let app = Router::new().route(
            "/repos/{owner}/{repo}/tags",
            get(move || {
                let h = h.clone();
                async move {
                    h.fetch_add(1, SeqCst);
                    if fail {
                        return (axum::http::StatusCode::INTERNAL_SERVER_ERROR, String::new());
                    }
                    (
                        axum::http::StatusCode::OK,
                        r#"[{"name":"v0.9.0"},{"name":"v0.10.0"},{"name":"v0.11.0-rc.1"}]"#.into(),
                    )
                }
            }),
        );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        (format!("http://{addr}"), hits)
    }

    #[tokio::test]
    async fn off_never_makes_a_request() {
        let (api, hits) = mock(false).await;
        let c = UpdateChecker::new(false, &api, CACHE_TTL);
        let client = reqwest::Client::new();
        let l = c.latest(&client, Repo::View).await;
        assert_eq!(l.version, None);
        assert_eq!(l.checked_at, None);
        assert_eq!(hits.load(SeqCst), 0);
    }

    #[tokio::test]
    async fn answers_are_cached_failures_too() {
        let client = reqwest::Client::new();
        let (api, hits) = mock(false).await;
        let c = UpdateChecker::new(true, &api, CACHE_TTL);
        for _ in 0..3 {
            assert_eq!(
                c.latest(&client, Repo::View).await.version.as_deref(),
                Some("0.10.0")
            );
        }
        assert_eq!(hits.load(SeqCst), 1);
        c.latest(&client, Repo::Spokes).await;
        assert_eq!(hits.load(SeqCst), 2, "each repo is asked once");

        let (api, hits) = mock(true).await;
        let c = UpdateChecker::new(true, &api, CACHE_TTL);
        for _ in 0..3 {
            assert_eq!(c.latest(&client, Repo::View).await.version, None);
        }
        assert_eq!(hits.load(SeqCst), 1, "a failure is cached as well");
    }

    #[tokio::test]
    async fn an_expired_entry_is_fetched_again() {
        let client = reqwest::Client::new();
        let (api, hits) = mock(false).await;
        let c = UpdateChecker::new(true, &api, Duration::ZERO);
        c.latest(&client, Repo::View).await;
        c.latest(&client, Repo::View).await;
        assert_eq!(hits.load(SeqCst), 2);
    }

    #[tokio::test]
    async fn concurrent_callers_share_one_request() {
        let client = reqwest::Client::new();
        let (api, hits) = mock(false).await;
        let c = Arc::new(UpdateChecker::new(true, &api, CACHE_TTL));
        let tasks: Vec<_> = (0..5)
            .map(|_| {
                let (c, client) = (c.clone(), client.clone());
                tokio::spawn(async move { c.latest(&client, Repo::View).await })
            })
            .collect();
        for t in tasks {
            assert_eq!(t.await.unwrap().version.as_deref(), Some("0.10.0"));
        }
        assert_eq!(hits.load(SeqCst), 1);
    }
}
