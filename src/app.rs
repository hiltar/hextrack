use crate::rpc::*;
use crate::types::*;
use crate::wallet::WalletTxResponse;
use reqwest::Client;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, Notify, RwLock, broadcast, mpsc};
use tokio_util::sync::CancellationToken;
use tracing::{error, info};
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Kind {
    Config,
    Miners,
    HexJson,
}
pub(crate) struct WriteJob {
    pub(crate) kind: Kind,
    pub(crate) version: u64,
    pub(crate) path: PathBuf,
    pub(crate) bytes: Vec<u8>,
}
#[derive(Clone)]
pub(crate) struct Persister {
    pub(crate) tx: mpsc::UnboundedSender<WriteJob>,
}
impl Persister {
    pub(crate) fn submit(&self, kind: Kind, version: u64, path: PathBuf, bytes: Vec<u8>) {
        let _ = self.tx.send(WriteJob {
            kind,
            version,
            path,
            bytes,
        });
    }
}
pub(crate) fn data_dir() -> &'static Path {
    pub(crate) static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        if let Ok(p) = std::env::var("HEXTRACK_DATA_DIR") {
            if !p.trim().is_empty() {
                return PathBuf::from(p);
            }
        }
        std::env::current_exe()
            .ok()
            .and_then(|e| e.parent().map(|p| p.to_path_buf()))
            .unwrap_or_else(|| PathBuf::from("."))
    })
}
pub(crate) fn hexjson_path() -> PathBuf {
    data_dir().join("hexjson.json")
}
pub(crate) fn config_path() -> PathBuf {
    data_dir().join("config.json")
}
pub(crate) fn miners_path() -> PathBuf {
    data_dir().join("miners.json")
}

pub(crate) async fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut f = tokio::fs::File::create(&tmp).await?;
    tokio::io::AsyncWriteExt::write_all(&mut f, bytes).await?;
    f.sync_all().await?;
    tokio::fs::rename(&tmp, path).await
}
pub(crate) async fn persistence_worker(mut rx: mpsc::UnboundedReceiver<WriteJob>) {
    let mut written: HashMap<Kind, u64> = HashMap::new();
    while let Some(first) = rx.recv().await {
        let mut latest: HashMap<Kind, WriteJob> = HashMap::new();
        latest.insert(first.kind, first);
        while let Ok(j) = rx.try_recv() {
            latest.insert(j.kind, j);
        } // coalesce
        for (kind, job) in latest {
            if written.get(&kind).copied().unwrap_or(0) >= job.version {
                continue;
            }
            match atomic_write(&job.path, &job.bytes).await {
                Ok(_) => {
                    written.insert(kind, job.version);
                }
                Err(e) => error!("Failed to persist {}: {e}", job.path.display()),
            }
        }
    }
    info!("Persistence worker flushed and stopped");
}
pub(crate) fn persist_config(p: &Persister, v: u64, c: &Config) {
    if let Ok(b) = serde_json::to_vec_pretty(c) {
        p.submit(Kind::Config, v, config_path(), b);
    }
}
pub(crate) fn persist_miners(p: &Persister, v: u64, m: &[Miner]) {
    if let Ok(b) = serde_json::to_vec_pretty(m) {
        p.submit(Kind::Miners, v, miners_path(), b);
    }
}
pub(crate) fn persist_hexjson(p: &Persister, v: u64, d: &[HexJsonEntry]) {
    if let Ok(b) = serde_json::to_vec(d) {
        p.submit(Kind::HexJson, v, hexjson_path(), b);
    }
}

pub(crate) struct AppState {
    pub(crate) client: Client,
    pub(crate) rpc: RpcPool,
    pub(crate) config: RwLock<Config>,
    pub(crate) live_data: RwLock<LiveData>,
    pub(crate) hex_json: RwLock<Arc<[HexJsonEntry]>>,
    pub(crate) miners: RwLock<Vec<Miner>>,
    pub(crate) status: RwLock<Status>,
    pub(crate) events: broadcast::Sender<AppEvent>,
    pub(crate) config_tx: broadcast::Sender<()>,
    pub(crate) backfill: Arc<Notify>,
    pub(crate) hex_json_version: AtomicU64,
    pub(crate) config_version: AtomicU64,
    pub(crate) miners_version: AtomicU64,
    pub(crate) next_miner_id: AtomicU64,
    pub(crate) live_chart: RwLock<VecDeque<LivePricePoint>>,
    pub(crate) live_chart_cache: RwLock<HashMap<(u64, u64, u64, u64), Arc<LiveChartResponse>>>,
    pub(crate) live_chart_version: AtomicU64,
    pub(crate) globals_cache: Mutex<Option<(Instant, Globals)>>,
    pub(crate) multicall: AtomicBool,
    pub(crate) hex_is_token0: AtomicBool,
    pub(crate) persister: Persister,
    pub(crate) shutdown: CancellationToken,
    pub(crate) started: Instant,
    pub(crate) pls_price_cache: Mutex<Option<(Instant, f64)>>,
    pub(crate) tx_history_cache:
        RwLock<HashMap<String, HashMap<Option<String>, Arc<WalletTxResponse>>>>,
    pub(crate) tx_history_inflight: Mutex<HashSet<String>>,
    pub(crate) historical_miners_cache:
        RwLock<HashMap<String, (Instant, Vec<Miner>)>>,
}
impl AppState {
    pub(crate) fn emit(&self, e: AppEvent) {
        let _ = self.events.send(e);
    }
}

pub(crate) async fn fetch_price_rpc(state: &AppState) -> Result<f64, String> {
    let r = eth_calls(state, None, &[reserves_call()]).await?;
    decode_price(
        r[0].as_deref().ok_or("getReserves() empty")?,
        state.hex_is_token0.load(Ordering::Relaxed),
    )
}
pub(crate) async fn fetch_dexscreener_price(
    state: &AppState,
    url: &str,
    label: &str,
) -> Result<f64, String> {
    let v: serde_json::Value = state
        .client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("{label} request: {e}"))?
        .json()
        .await
        .map_err(|e| format!("{label} decode: {e}"))?;
    let mut pairs: Vec<&serde_json::Value> = v
        .get("pairs")
        .and_then(|p| p.as_array())
        .map(|a| {
            a.iter()
                .filter(|p| p.get("chainId").and_then(|c| c.as_str()) == Some("pulsechain"))
                .collect()
        })
        .unwrap_or_default();
    pairs.sort_by(|a, b| {
        let l = |p: &serde_json::Value| {
            p.pointer("/liquidity/usd")
                .and_then(|x| x.as_f64())
                .unwrap_or(0.0)
        };
        l(b).partial_cmp(&l(a)).unwrap_or(std::cmp::Ordering::Equal)
    });
    let p = pairs
        .first()
        .and_then(|p| p.get("priceUsd"))
        .and_then(|x| {
            x.as_f64()
                .or_else(|| x.as_str().and_then(|s| s.parse().ok()))
        })
        .unwrap_or(0.0);
    if p > 0.0 && p.is_finite() {
        Ok(p)
    } else {
        Err(format!("{label}: no valid price"))
    }
}
pub(crate) async fn fetch_gecko_price(
    state: &AppState,
    url: &str,
    label: &str,
) -> Result<f64, String> {
    let v: serde_json::Value = state
        .client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("{label} request: {e}"))?
        .json()
        .await
        .map_err(|e| format!("{label} decode: {e}"))?;
    let p = v
        .pointer("/data/attributes/price_usd")
        .and_then(|x| x.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    if p > 0.0 && p.is_finite() {
        Ok(p)
    } else {
        Err(format!("{label}: no valid price"))
    }
}
pub(crate) async fn fetch_price(state: &AppState) -> Result<(f64, &'static str), String> {
    if let Ok(p) = fetch_price_rpc(state).await {
        return Ok((p, "rpc"));
    }
    if let Ok(p) = fetch_dexscreener_price(state, DEXSCREENER_URL, "dexscreener").await {
        return Ok((p, "dexscreener"));
    }
    fetch_gecko_price(state, GECKOTERMINAL_URL, "gecko")
        .await
        .map(|p| (p, "geckoterminal"))
}

// ============================================================
// LIVE DATA
// ============================================================
pub(crate) async fn fetch_live_data(state: &AppState) -> Result<LiveData, String> {
    let expected_day = hex_today().saturating_sub(1);
    let calls = [reserves_call(), globals_call(), daily_call(expected_day)];
    let (res, gas) = tokio::join!(
        eth_calls(state, None, &calls),
        rpc_call(state, "eth_gasPrice", serde_json::json!([]))
    );
    let res = res?;
    let g = decode_globals(
        res[1]
            .as_deref()
            .ok_or("globals() missing from live batch")?,
    )?;
    let day = last_finalized_day(&g);

    let (price, source) = match res[0]
        .as_deref()
        .and_then(|r| decode_price(r, state.hex_is_token0.load(Ordering::Relaxed)).ok())
    {
        Some(p) => (p, "rpc"),
        None => fetch_price(state).await?,
    };
    let daily = if day == expected_day {
        res[2].clone()
    } else {
        eth_calls(state, None, &[daily_call(day)])
            .await?
            .into_iter()
            .next()
            .flatten()
    };
    let payout = daily
        .as_deref()
        .and_then(|d| decode_daily(d).ok())
        .map(|(p, s)| calc_payout_per_tshare(p, s))
        .unwrap_or(0.0);
    let beat = gas
        .ok()
        .and_then(|v| v.as_str().and_then(|s| U256::from_hex(s).ok()))
        .map(|u| u.to_f64() / 1e9)
        .unwrap_or(0.0);

    Ok(LiveData {
        price_pulsechain: price,
        tshare_price_pulsechain: g.tshare_rate * price,
        tshare_rate_hex_pulsechain: g.tshare_rate,
        penalties_hex_pulsechain: g.penalties,
        payout_per_tshare_pulsechain: payout,
        beat,
        liquid_hex: state.config.read().await.liquid_hex,
        updated_at: unix_now(),
        price_source: source.to_string(),
        current_day: day,
        stale: false,
    })
}
pub(crate) async fn fetch_live_data_retry(state: &AppState) -> Result<LiveData, String> {
    let start = Instant::now();
    let mut delay = Duration::from_secs(1);
    let mut last = String::new();
    for attempt in 0..5 {
        match fetch_live_data(state).await {
            Ok(d) => return Ok(d),
            Err(e) => {
                last = e;
                if attempt == 4 || start.elapsed() > Duration::from_secs(60) {
                    break;
                }
                tokio::time::sleep(delay + Duration::from_millis(jitter_ms(400))).await;
                delay = (delay * 2).min(Duration::from_secs(15));
            }
        }
    }
    Err(last)
}
pub(crate) async fn publish_live(state: &Arc<AppState>, data: LiveData) {
    record_live_price_point(state, data.price_pulsechain).await;
    *state.live_data.write().await = data.clone();
    {
        let mut s = state.status.write().await;
        s.last_live_fetch = data.updated_at;
        s.last_live_error.clear();
    }
    state.emit(AppEvent::Live { data });
}

// ============================================================
// LIVE CHART SERIES
// ============================================================
pub(crate) async fn record_live_price_point(state: &Arc<AppState>, price: f64) {
    if !price.is_finite() || price <= 0.0 {
        return;
    }
    let now = unix_now();
    {
        let mut pts = state.live_chart.write().await;
        if pts.back().is_some_and(|p| now <= p.ts) {
            return;
        }
        pts.push_back(LivePricePoint { ts: now, price });
        while pts
            .front()
            .is_some_and(|p| p.ts < now.saturating_sub(MAX_RETENTION_SECS))
        {
            pts.pop_front();
        }
        while pts.len() > MAX_POINTS {
            pts.pop_front();
        }
    }
    state.live_chart_version.fetch_add(1, Ordering::Relaxed);
    state.emit(AppEvent::Chart {
        version: state.live_chart_version.load(Ordering::Relaxed),
    });
}
pub(crate) fn compact_series(pts: &mut VecDeque<LivePricePoint>, now: u64) {
    while pts
        .front()
        .is_some_and(|p| p.ts < now.saturating_sub(MAX_RETENTION_SECS))
    {
        pts.pop_front();
    }
    if pts.len() < 2 {
        return;
    }
    pts.make_contiguous().sort_by_key(|p| p.ts);
    let cutoff = now.saturating_sub(RAW_WINDOW_SECS);
    let idx = pts
        .binary_search_by(|p| p.ts.cmp(&cutoff))
        .unwrap_or_else(|i| i);
    if idx > 1 {
        let mut kept: Vec<LivePricePoint> = Vec::with_capacity(idx / 4 + 1);
        let mut last_bucket = u64::MAX;
        for i in (0..idx).rev() {
            let p = pts[i];
            let b = p.ts / COARSE_SECS;
            if b != last_bucket {
                kept.push(p);
                last_bucket = b;
            }
        }
        kept.reverse();
        let tail: Vec<LivePricePoint> = pts.drain(idx..).collect();
        pts.clear();
        pts.extend(kept);
        pts.extend(tail);
    }

    while pts.len() > MAX_POINTS {
        pts.pop_front();
    }
}
pub(crate) async fn build_live_chart(
    state: &AppState,
    range_min: u64,
    interval_min: u64,
) -> LiveChartResponse {
    let now = unix_now();
    let interval = interval_min.max(1) * 60;
    let cutoff = now.saturating_sub(range_min * 60);
    let pts = state.live_chart.read().await;
    let start = pts
        .binary_search_by(|p| p.ts.cmp(&cutoff))
        .unwrap_or_else(|i| i);
    let mut candles: Vec<LiveChartCandle> = Vec::new();
    if start < pts.len() {
        let last_bucket = now - now % interval;
        let first_bucket = cutoff - cutoff % interval;
        let span = ((last_bucket - first_bucket) / interval + 1) as usize;
        let mut bucket = if span > MAX_CANDLES {
            last_bucket - ((MAX_CANDLES - 1) as u64 * interval)
        } else {
            first_bucket
        };
        let mut cursor = start;
        let mut last_close: Option<f64> = None;
        while bucket <= last_bucket && candles.len() < MAX_CANDLES {
            let end = bucket + interval;
            while cursor < pts.len() && pts[cursor].ts < bucket {
                cursor += 1;
            }
            let mut j = cursor;
            let (mut o, mut h, mut l, mut c, mut n) = (None, f64::MIN, f64::MAX, None, 0u32);
            while j < pts.len() && pts[j].ts < end {
                let p = pts[j].price;
                if o.is_none() {
                    o = Some(p);
                }
                h = h.max(p);
                l = l.min(p);
                c = Some(p);
                n += 1;
                j += 1;
            }
            if n > 0 {
                last_close = c;
                candles.push(LiveChartCandle {
                    t: bucket,
                    o: o.unwrap(),
                    h,
                    l,
                    c: c.unwrap(),
                    n,
                });
                cursor = j;
            } else if let Some(pc) = last_close {
                candles.push(LiveChartCandle {
                    t: bucket,
                    o: pc,
                    h: pc,
                    l: pc,
                    c: pc,
                    n: 0,
                });
            }
            bucket = end;
        }
    }
    LiveChartResponse {
        range_minutes: range_min,
        interval_minutes: interval_min.max(1),
        now,
        candles,
    }
}
