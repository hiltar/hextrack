use crate::app::*;
use crate::hexjson::*;
use crate::types::*;
use crate::wallet::*;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tracing::{error, info, warn};
pub(crate) async fn live_data_updater(state: Arc<AppState>) {
    let mut rx = state.config_tx.subscribe();
    match fetch_live_data_retry(&state).await {
        Ok(d) => publish_live(&state, d).await,
        Err(e) => {
            error!("initial live fetch: {e}");
            state.status.write().await.last_live_error = e;
        }
    }
    loop {
        let freq = state.config.read().await.live_data_frequency.max(1);
        let wait = Duration::from_secs(freq * 60) + Duration::from_millis(jitter_ms(1500));
        tokio::select! {
            _ = state.shutdown.cancelled() => break,
            _ = tokio::time::sleep(wait) => {}
            r = rx.recv() => { if r.is_err() { continue; } }
        }
        if state.shutdown.is_cancelled() {
            break;
        }
        match fetch_live_data_retry(&state).await {
            Ok(d) => publish_live(&state, d).await,
            Err(e) => {
                warn!("live fetch: {e}");
                state.status.write().await.last_live_error = e;
            }
        }
    }
}
pub(crate) async fn price_sampler(state: Arc<AppState>) {
    loop {
        let wait = Duration::from_secs(PRICE_SAMPLE_SECS) + Duration::from_millis(jitter_ms(1000));
        tokio::select! { _ = state.shutdown.cancelled() => break, _ = tokio::time::sleep(wait) => {} }
        if state.shutdown.is_cancelled() {
            break;
        }
        if let Ok(p) = fetch_price_rpc(&state).await {
            record_live_price_point(&state, p).await;
        }
    }
}
pub(crate) async fn hex_json_updater(state: Arc<AppState>) {
    if let Ok(txt) = tokio::fs::read_to_string(hexjson_path()).await {
        match serde_json::from_str::<Vec<HexJsonEntry>>(&txt) {
            Ok(v) => {
                info!("Loaded {} hexjson entries", v.len());
                publish_hexjson(&state, v).await;
            }
            Err(e) => warn!("hexjson.json corrupt ({e}); rebuilding"),
        }
    }
    catch_up_hexjson(&state).await;
    let mut retry_at: Option<tokio::time::Instant> = None;
    loop {
        let now = unix_now();
        let today_1am = now - now % SECS_PER_DAY + 3_600;
        let next_1am = if today_1am <= now {
            today_1am + SECS_PER_DAY
        } else {
            today_1am
        };
        let secs = (next_1am - now) + 120;
        let mut wake = tokio::time::Instant::now() + Duration::from_secs(secs);
        if let Some(t) = retry_at {
            wake = wake.min(t);
        }
        tokio::select! {
            _ = state.shutdown.cancelled() => break,
            _ = tokio::time::sleep_until(wake) => {}
            _ = state.backfill.notified() => { info!("Config change triggered hexjson catch-up"); }
        }
        if state.shutdown.is_cancelled() {
            break;
        }
        retry_at = None;
        if !catch_up_hexjson(&state).await {
            retry_at = Some(tokio::time::Instant::now() + Duration::from_secs(DAILY_RETRY_SECS));
        }
    }
}
pub(crate) async fn wallet_updater(state: Arc<AppState>) {
    let mut rx = state.config_tx.subscribe();
    let mut current: Vec<String> = Vec::new();
    loop {
        let addrs = parse_addresses(&state.config.read().await.wallet_addresses);
        if addrs != current {
            current = addrs.clone();
            if !addrs.is_empty() {
                refresh_wallet_data(&state, &addrs).await;
            }
        }
        if addrs.is_empty() {
            tokio::select! { _ = state.shutdown.cancelled() => break, _ = rx.recv() => {} }
            continue;
        }
        tokio::select! {
            _ = state.shutdown.cancelled() => break,
            _ = tokio::time::sleep(Duration::from_secs(WALLET_REFRESH_SECS)) => {
                refresh_wallet_data(&state, &current).await;
            }
            _ = rx.recv() => {}
        }
    }
}
pub(crate) async fn chart_janitor(state: Arc<AppState>) {
    loop {
        tokio::select! {
            _ = state.shutdown.cancelled() => break,
            _ = tokio::time::sleep(Duration::from_secs(60)) => {}
        }
        let mut pts = state.live_chart.write().await;
        compact_series(&mut pts, unix_now());
    }
}
pub(crate) async fn status_broadcaster(state: Arc<AppState>) {
    loop {
        tokio::select! { _ = state.shutdown.cancelled() => break, _ = tokio::time::sleep(Duration::from_secs(30)) => {} }
        state.emit(AppEvent::Status {
            status: status_snapshot(&state).await,
        });
    }
}
pub(crate) async fn status_snapshot(state: &AppState) -> Status {
    let mut s = state.status.read().await.clone();
    let cfg = state.config.read().await.clone();
    let live = state.live_data.read().await.clone();
    let hj = state.hex_json.read().await.clone();
    let miners = state.miners.read().await.clone();
    let pts = state.live_chart.read().await;
    s.version = env!("CARGO_PKG_VERSION").into();
    s.uptime_secs = state.started.elapsed().as_secs();
    s.active_rpc = state.rpc.endpoints.read().await[state.rpc.active.load(Ordering::Relaxed)]
        .url
        .into();
    s.rpc = state.rpc.snapshot().await;
    s.multicall = state.multicall.load(Ordering::Relaxed);
    s.sample_secs = PRICE_SAMPLE_SECS;
    s.live_points = pts.len();
    s.live_first_ts = pts.front().map(|p| p.ts).unwrap_or(0);
    s.live_last_ts = pts.back().map(|p| p.ts).unwrap_or(0);
    s.hexjson_days = hj.len();
    s.hexjson_first_day = hj.first().map(|e| e.current_day).unwrap_or(0);
    s.hexjson_last_day = hj.last().map(|e| e.current_day).unwrap_or(0);
    s.hex_day_today = hj
        .last()
        .map(|e| e.current_day)
        .unwrap_or_else(|| hex_today());
    s.miners_active = miners.iter().filter(|m| !m.is_completed()).count();
    s.miners_completed = miners.iter().filter(|m| m.is_completed()).count();
    s.wallet_addresses = parse_addresses(&cfg.wallet_addresses).len();
    if s.last_live_fetch == 0 {
        s.last_live_fetch = live.updated_at;
    }
    s.tx_history_wallets = state.tx_history_cache.read().await.len();
    s
}
