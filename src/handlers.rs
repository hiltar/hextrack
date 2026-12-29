use crate::app::*;
use crate::tasks::status_snapshot;
use crate::types::*;
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response, Sse, sse::Event as SseEvent, sse::KeepAlive},
};
use futures_util::stream::{self, Stream, StreamExt};
use jiff::civil::Date;
use serde::Deserialize;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;
pub(crate) async fn handle_live_data(State(state): State<Arc<AppState>>) -> Json<LiveData> {
    let mut d = state.live_data.read().await.clone();
    let freq = state.config.read().await.live_data_frequency.max(1);
    d.stale = d.updated_at == 0 || unix_now().saturating_sub(d.updated_at) > freq * 120;
    Json(d)
}
#[derive(Deserialize)]
pub(crate) struct LiveChartQuery {
    pub(crate) range: Option<u64>,
    pub(crate) interval: Option<u64>,
}
pub(crate) async fn handle_live_chart(
    State(state): State<Arc<AppState>>,
    Query(q): Query<LiveChartQuery>,
) -> Json<Arc<LiveChartResponse>> {
    let cfg = state.config.read().await.clone();
    let range = q
        .range
        .unwrap_or(cfg.live_chart_range_minutes)
        .clamp(5, 7 * 24 * 60);
    let min_i = range.div_ceil(MAX_CANDLES as u64).max(1);
    let interval = q
        .interval
        .unwrap_or(cfg.live_chart_candle_minutes)
        .clamp(min_i, range);
    let version = state.live_chart_version.load(Ordering::Relaxed);
    let bucket = unix_now() / (interval * 60);
    let key = (version, range, interval, bucket);
    if let Some(resp) = state.live_chart_cache.read().await.get(&key) {
        return Json(Arc::clone(resp));
    }
    let resp = Arc::new(build_live_chart(&state, range, interval).await);
    {
        let mut cache = state.live_chart_cache.write().await;
        if cache.len() >= MAX_CHART_CACHE_ENTRIES {
            cache.retain(|k, _| k.0 == version);
            if cache.len() >= MAX_CHART_CACHE_ENTRIES {
                cache.clear();
            }
        }
        cache.insert(key, Arc::clone(&resp));
    }
    Json(resp)
}
pub(crate) async fn handle_miners(State(state): State<Arc<AppState>>) -> Json<Vec<Miner>> {
    Json(state.miners.read().await.clone())
}
pub(crate) async fn handle_get_config(State(state): State<Arc<AppState>>) -> Json<Config> {
    Json(state.config.read().await.clone())
}
pub(crate) async fn handle_status(State(state): State<Arc<AppState>>) -> Json<Status> {
    Json(status_snapshot(&state).await)
}
pub(crate) async fn handle_refresh(State(state): State<Arc<AppState>>) -> Response {
    match fetch_live_data_retry(&state).await {
        Ok(d) => {
            publish_live(&state, d.clone()).await;
            Json(d).into_response()
        }
        Err(e) => (StatusCode::BAD_GATEWAY, e).into_response(),
    }
}
pub(crate) async fn handle_post_config(
    State(state): State<Arc<AppState>>,
    Json(new): Json<Config>,
) -> impl IntoResponse {
    let new = sanitize_config(new);
    let (hist_changed, ver) = {
        let mut c = state.config.write().await;
        let hist_changed = new.historical_start_day < c.historical_start_day;
        *c = new.clone();
        (
            hist_changed,
            state.config_version.fetch_add(1, Ordering::Relaxed) + 1,
        )
    };
    state.live_data.write().await.liquid_hex = new.liquid_hex;
    persist_config(&state.persister, ver, &new);
    state.emit(AppEvent::Config { config: new });
    let _ = state.config_tx.send(());
    if hist_changed {
        state.backfill.notify_one();
    }
    StatusCode::OK
}
#[derive(Deserialize)]
pub(crate) struct HexJsonQuery {
    pub(crate) from: Option<u64>,
    pub(crate) limit: Option<usize>,
}
pub(crate) async fn handle_hex_json(
    State(state): State<Arc<AppState>>,
    Query(q): Query<HexJsonQuery>,
    headers: HeaderMap,
) -> Response {
    let data = Arc::clone(&*state.hex_json.read().await);
    let version = state.hex_json_version.load(Ordering::Relaxed);
    let full = q.from.is_none() && q.limit.is_none();
    let etag = format!(
        "\"hj-{}-{}-{}-{}\"",
        q.from.unwrap_or(0),
        q.limit.unwrap_or(0),
        data.len(),
        version
    );
    if let Some(inm) = headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
    {
        let matches = inm.split(',').any(|t| {
            let t = t.trim().trim_start_matches("W/");
            t == etag || t == "*"
        });
        if matches {
            return Response::builder()
                .status(StatusCode::NOT_MODIFIED)
                .header(header::ETAG, &etag)
                .header(header::CACHE_CONTROL, "no-cache")
                .body(axum::body::Body::empty())
                .unwrap_or_else(|_| StatusCode::NOT_MODIFIED.into_response());
        }
    }
    let mut resp = if full {
        Json(data).into_response()
    } else {
        let from = q.from.unwrap_or(0);
        let it = data.iter().filter(|e| e.current_day >= from);
        let v: Vec<HexJsonEntry> = match q.limit {
            Some(n) => it.take(n).cloned().collect(),
            None => it.cloned().collect(),
        };
        Json(v).into_response()
    };
    if let Ok(hv) = header::HeaderValue::from_str(&etag) {
        resp.headers_mut().insert(header::ETAG, hv);
    }
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-cache"),
    );
    resp
}
pub(crate) fn parse_date(s: &str) -> Option<(i16, i8, i8)> {
    let d = Date::strptime("%d-%m-%Y", s.trim()).ok()?;
    if !(2000..=2100).contains(&d.year()) {
        return None;
    }
    Some((d.year(), d.month(), d.day()))
}
pub(crate) async fn handle_add_miner(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AddMinerRequest>,
) -> impl IntoResponse {
    let (Some(s), Some(e)) = (parse_date(&req.start_date), parse_date(&req.end_date)) else {
        return StatusCode::BAD_REQUEST;
    };
    if e < s || !req.t_shares.is_finite() || req.t_shares <= 0.0 || req.t_shares > 1e12 {
        return StatusCode::BAD_REQUEST;
    }
    let miner = Miner {
        id: Some(state.next_miner_id.fetch_add(1, Ordering::Relaxed)),
        address: String::new(),
        stake_id: None,
        start_date: req.start_date.trim().into(),
        end_date: req.end_date.trim().into(),
        t_shares: req.t_shares,
        staked_hex: 0.0,
        auto_stake: false,
        ended_on_chain: false,
        status: None,
    };
    let snapshot = {
        let mut m = state.miners.write().await;
        if m.iter().any(|x| {
            x.address.is_empty()
                && x.start_date == miner.start_date
                && x.end_date == miner.end_date
                && (x.t_shares - miner.t_shares).abs() < 0.001
        }) {
            return StatusCode::CONFLICT;
        }
        if m.len() >= 1000 {
            return StatusCode::BAD_REQUEST;
        }
        m.push(miner);
        m.clone()
    };
    let ver = state.miners_version.fetch_add(1, Ordering::Relaxed) + 1;
    persist_miners(&state.persister, ver, &snapshot);
    state.emit(AppEvent::Miners {
        count: snapshot.len(),
    });
    StatusCode::CREATED
}
pub(crate) async fn handle_end_miner(
    State(state): State<Arc<AppState>>,
    Json(req): Json<MinerIdRequest>,
) -> impl IntoResponse {
    let snapshot = {
        let mut m = state.miners.write().await;
        let Some(x) = m.iter_mut().find(|x| x.id == Some(req.id)) else {
            return StatusCode::NOT_FOUND;
        };
        x.status = Some("completed".into());
        m.clone()
    };
    let ver = state.miners_version.fetch_add(1, Ordering::Relaxed) + 1;
    persist_miners(&state.persister, ver, &snapshot);
    state.emit(AppEvent::Miners {
        count: snapshot.len(),
    });
    StatusCode::OK
}
pub(crate) async fn handle_delete_miner(
    State(state): State<Arc<AppState>>,
    Json(req): Json<MinerIdRequest>,
) -> impl IntoResponse {
    let snapshot = {
        let mut m = state.miners.write().await;
        let before = m.len();
        m.retain(|x| x.id != Some(req.id));
        if m.len() == before {
            return StatusCode::NOT_FOUND;
        }
        m.clone()
    };
    let ver = state.miners_version.fetch_add(1, Ordering::Relaxed) + 1;
    persist_miners(&state.persister, ver, &snapshot);
    state.emit(AppEvent::Miners {
        count: snapshot.len(),
    });
    StatusCode::OK
}
pub(crate) async fn handle_events(
    State(state): State<Arc<AppState>>,
) -> Sse<impl Stream<Item = Result<SseEvent, std::convert::Infallible>>> {
    let live = state.live_data.read().await.clone();
    let status = status_snapshot(&state).await;
    let hello = stream::once(async move {
        Ok(SseEvent::default()
            .event("live")
            .json_data(AppEvent::Live { data: live })
            .unwrap_or_default())
    });
    let status_ev = stream::once(async move {
        Ok(SseEvent::default()
            .event("status")
            .json_data(AppEvent::Status { status })
            .unwrap_or_default())
    });
    let rx = state.events.subscribe();
    let updates = tokio_stream::wrappers::BroadcastStream::new(rx).filter_map(|r| async move {
        match r {
            Ok(ev) => Some(Ok(SseEvent::default().json_data(ev).unwrap_or_default())),
            Err(_) => None,
        }
    });
    Sse::new(hello.chain(status_ev).chain(updates)).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(20))
            .text("ping"),
    )
}
pub(crate) fn get_mime_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" | "webmanifest" => "application/json",
        "txt" => "text/plain; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}
pub(crate) async fn handle_static(uri: axum::http::Uri) -> Response {
    let p = uri.path().trim_start_matches('/');
    let p = if p.is_empty() { "index.html" } else { p };
    if p.split('/').any(|s| s == ".." || s == ".") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(c) = Assets::get(p) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let cache = if p == "index.html" {
        "no-cache"
    } else {
        "public, max-age=300"
    };
    let body = match c.data {
        std::borrow::Cow::Borrowed(b) => axum::body::Body::from(b),
        std::borrow::Cow::Owned(v) => axum::body::Body::from(v),
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, get_mime_type(p))
        .header(header::CACHE_CONTROL, cache)
        .header("X-Content-Type-Options", "nosniff")
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
