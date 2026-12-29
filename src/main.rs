mod app;
mod handlers;
mod hexjson;
mod rpc;
mod tasks;
mod types;
mod wallet;

use axum::Router;
use axum::routing::{get, post};
use reqwest::Client;
use std::collections::{HashMap, HashSet, VecDeque};
use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, Notify, RwLock, broadcast, mpsc};
use tokio_util::sync::CancellationToken;
use tower_http::compression::CompressionLayer;
use tracing::info;

use app::*;
use handlers::*;
use rpc::*;
use tasks::*;
use types::*;
use wallet::*;

#[tokio::main]
async fn main() {
    let level = std::env::var("RUST_LOG")
        .ok()
        .and_then(|s| s.parse::<tracing::Level>().ok())
        .unwrap_or(tracing::Level::INFO);
    tracing_subscriber::fmt().with_max_level(level).init();
    tokio::fs::create_dir_all(data_dir())
        .await
        .expect("cannot create data dir");

    let initial_config = sanitize_config(
        tokio::fs::read_to_string(config_path())
            .await
            .ok()
            .and_then(|c| serde_json::from_str(&c).ok())
            .unwrap_or_default(),
    );
    let raw_miners: Vec<Miner> = tokio::fs::read_to_string(miners_path())
        .await
        .ok()
        .and_then(|c| serde_json::from_str(&c).ok())
        .unwrap_or_default();
    let (initial_miners, next_id) = normalize_miners(raw_miners);

    let roots: Vec<reqwest::Certificate> = webpki_root_certs::TLS_SERVER_ROOT_CERTS
        .iter()
        .filter_map(|cert| reqwest::Certificate::from_der(cert.as_ref()).ok())
        .collect();

    let client = Client::builder()
        .tls_certs_only(roots)
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(5))
        .pool_max_idle_per_host(16)
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_keepalive(Duration::from_secs(30))
        .user_agent(concat!("hextrack/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap();

    let (ptx, prx) = mpsc::unbounded_channel();
    let (etx, _) = broadcast::channel(256);
    let (ctx, _) = broadcast::channel(16);
    let shutdown = CancellationToken::new();

    let state = Arc::new(AppState {
        client,
        rpc: RpcPool::new(),
        config: RwLock::new(initial_config),
        live_data: RwLock::new(LiveData::default()),
        hex_json: RwLock::new(Arc::<[HexJsonEntry]>::from(Vec::new())),
        miners: RwLock::new(initial_miners),
        status: RwLock::new(Status::default()),
        events: etx,
        config_tx: ctx,
        backfill: Arc::new(Notify::new()),
        hex_json_version: AtomicU64::new(1),
        config_version: AtomicU64::new(1),
        miners_version: AtomicU64::new(1),
        next_miner_id: AtomicU64::new(next_id),
        live_chart: RwLock::new(VecDeque::new()),
        live_chart_cache: RwLock::new(HashMap::new()),
        live_chart_version: AtomicU64::new(0),
        globals_cache: Mutex::new(None),
        multicall: AtomicBool::new(false),
        hex_is_token0: AtomicBool::new(false),
        persister: Persister { tx: ptx },
        shutdown: shutdown.clone(),
        started: Instant::now(),
        pls_price_cache: Mutex::new(None),
        tx_history_cache: RwLock::new(HashMap::new()),
        tx_history_inflight: Mutex::new(HashSet::new()),
        historical_miners_cache: RwLock::new(HashMap::new()),
    });

    {
        let code = rpc_call(
            &state,
            "eth_getCode",
            serde_json::json!([MULTICALL3, "latest"]),
        )
        .await;
        let has = code
            .ok()
            .and_then(|v| v.as_str().map(|s| strip0x(s).len() > 2))
            .unwrap_or(false);
        state.multicall.store(has, Ordering::Relaxed);
        if let Ok(Some(t0)) = eth_calls(
            &state,
            None,
            &[call(USDC_HEX_PAIR, calldata(SEL_TOKEN0, &[]))],
        )
        .await
        .map(|mut v| v.pop().flatten())
        {
            if let Ok(w) = word(&t0, 0) {
                let is_hex = strip0x(w).to_lowercase().ends_with(strip0x(HEX_CONTRACT));
                state.hex_is_token0.store(is_hex, Ordering::Relaxed);
            }
        }
    }

    let writer = tokio::spawn(persistence_worker(prx));
    let tasks = vec![
        tokio::spawn(live_data_updater(state.clone())),
        tokio::spawn(price_sampler(state.clone())),
        tokio::spawn(hex_json_updater(state.clone())),
        tokio::spawn(wallet_updater(state.clone())),
        tokio::spawn(chart_janitor(state.clone())),
        tokio::spawn(status_broadcaster(state.clone())),
        tokio::spawn(tx_history_updater(state.clone())),
    ];

    let app = Router::new()
        .route("/api/live-data", get(handle_live_data))
        .route("/api/live-chart", get(handle_live_chart))
        .route("/api/hexjson", get(handle_hex_json))
        .route("/api/miners", get(handle_miners))
        .route(
            "/api/config",
            get(handle_get_config).post(handle_post_config),
        )
        .route("/api/add-miner", post(handle_add_miner))
        .route("/api/end-miner", post(handle_end_miner))
        .route("/api/delete-miner", post(handle_delete_miner))
        .route("/api/refresh", post(handle_refresh))
        .route("/api/status", get(handle_status))
        .route("/api/events", get(handle_events))
        .route("/api/wallet-transactions", get(handle_wallet_transactions))
        .fallback(get(handle_static))
        .layer(CompressionLayer::new())
        .with_state(state.clone());

    let addr: SocketAddr = std::env::var("HEXTRACK_BIND")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| SocketAddr::from(([0, 0, 0, 0], 5555)));
    info!("⬢ HEXTRACK v{} -> {addr} ⬢", env!("CARGO_PKG_VERSION"));
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app)
        .with_graceful_shutdown({
            let sd = shutdown.clone();
            async move {
                let _ = tokio::signal::ctrl_c().await;
                info!("Shutdown requested");
                sd.cancel();
            }
        })
        .await
        .unwrap();

    for t in tasks {
        let _ = tokio::time::timeout(Duration::from_secs(5), t).await;
    }
    drop(state);
    let _ = tokio::time::timeout(Duration::from_secs(10), writer).await;
    info!("Shutdown complete");
}
