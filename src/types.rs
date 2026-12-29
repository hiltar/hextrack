use jiff::Timestamp;
use rust_embed::RustEmbed;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;
use std::sync::Arc;

// ============================================================
// CONSTANTS
// ============================================================
pub(crate) const RPC_ENDPOINTS: &[&str] = &[
    "https://rpc.pulsechain.com",
    "https://rpc.libertyswap.finance",
    "https://pulsechain-rpc.publicnode.com",
    "https://rpc.pulsechainstats.com",
    "https://rpc.hairylabs.io",
    "https://rpc.pulsechainrpc.com",
];
pub(crate) const HEX_CONTRACT: &str = "0x2b591e99afe9f32eaa6214f7b7629768c40eeb39";
pub(crate) const USDC_HEX_PAIR: &str = "0xc475332e92561cd58f278e4e2ed76c17d5b50f05";
pub(crate) const MULTICALL3: &str = "0xca11bde05977b3631167028862be2a173976ca11";
pub(crate) const SEL_GET_RESERVES: &str = "0902f1ac";
pub(crate) const SEL_TOKEN0: &str = "0dfe1681";
pub(crate) const SEL_GLOBALS: &str = "c3124525";
pub(crate) const SEL_DAILY_DATA: &str = "90de6871";
pub(crate) const SEL_STAKE_COUNT: &str = "33060d90";
pub(crate) const SEL_STAKE_LISTS: &str = "2607443b";
pub(crate) const SEL_STAKE: &str = "435c2768";
pub(crate) const SEL_CLAIM: &str = "379607f5";
pub(crate) const SEL_WITHDRAW: &str = "2e1a7d4d";
pub(crate) const SEL_BALANCE_OF: &str = "70a08231";
pub(crate) const SEL_AGGREGATE3: &str = "82ad56cb";
pub(crate) const DEXSCREENER_URL: &str =
    "https://api.dexscreener.com/latest/dex/tokens/0x2b591e99afe9f32eaa6214f7b7629768c40eeb39";
pub(crate) const GECKOTERMINAL_URL: &str = "https://api.geckoterminal.com/api/v2/networks/pulsechain/tokens/0x2b591e99afe9f32eaa6214f7b7629768c40eeb39";
pub(crate) const BLOCKSCOUT_BASES: &[&str] = &["https://api.scan.pulsechain.com/api/v2"];
pub(crate) const DEXSCREENER_PLS_URL: &str =
    "https://api.dexscreener.com/latest/dex/tokens/0xa1077a294dde1b09bb078844df40758a5d0f9a27";
pub(crate) const GECKOTERMINAL_PLS_URL: &str = "https://api.geckoterminal.com/api/v2/networks/pulsechain/tokens/0xa1077a294dde1b09bb078844df40758a5d0f9a27";
pub(crate) const TX_PAGE_CAP: usize = 50;
pub(crate) const TX_REFRESH_SECS: u64 = 3_600;
pub(crate) const TX_DETAIL_CONCURRENCY: usize = 4;
pub(crate) const TX_WALLET_GAP_SECS: u64 = 120;
pub(crate) const TX_MAX_DEPTH_PAGES: usize = 10;
pub(crate) const TX_WINDOW_MAX_PAGES: usize = 4;
pub(crate) const PLS_PRICE_TTL_SECS: u64 = 60;
pub(crate) const BLOCKSCOUT_TIMEOUT_SECS: u64 = 60;
pub(crate) const HISTORICAL_MINERS_CACHE_TTL_SECS: u64 = 86_400;
pub(crate) const HEARTS_PER_HEX: f64 = 1e8;
pub(crate) const USDC_DECIMALS: u32 = 6;
pub(crate) const HEX_DECIMALS: u32 = 8;
pub(crate) const TSHARE_UNIT: f64 = 10_000.0;
pub(crate) const SHARES_PER_TSHARE: f64 = 1e12;
pub(crate) const SHARE_RATE_DIVISOR: f64 = 10.0;
pub(crate) const HEX_DAY_ZERO_UNIX: i64 = 1_575_331_200;
pub(crate) const SECS_PER_DAY: u64 = 86_400;
pub(crate) const HISTORICAL_QUERY_OFFSET_SECS: u64 = 3_700;
pub(crate) const HISTORICAL_TIMESTAMP_TOLERANCE_SECS: u64 = 30;
pub(crate) const DEFAULT_SECONDS_PER_BLOCK: f64 = 10.0;
pub(crate) const BLOCK_TIME_SAMPLE_BLOCKS: u64 = 100_000;
pub(crate) const MAX_CALLS_PER_REQ: usize = 100;
pub(crate) const BACKFILL_CONCURRENCY: usize = 6;
pub(crate) const BACKFILL_PUBLISH_INTERVAL: usize = 200;
pub(crate) const RPC_MIN_GAP_MS: u64 = 25;
pub(crate) const RPC_TIMEOUT_SECS: u64 = 8;
pub(crate) const RPC_COOLDOWN_MAX_SECS: u64 = 300;
pub(crate) const GLOBALS_TTL_SECS: u64 = 10;
pub(crate) const PRICE_SAMPLE_SECS: u64 = 15;
pub(crate) const RAW_WINDOW_SECS: u64 = 24 * 3600;
pub(crate) const COARSE_SECS: u64 = 60;
pub(crate) const MAX_RETENTION_SECS: u64 = 7 * 24 * 3600;
pub(crate) const MAX_POINTS: usize = 20_000;
pub(crate) const MAX_CANDLES: usize = 5_000;
pub(crate) const MAX_CHART_CACHE_ENTRIES: usize = 8;
pub(crate) const WALLET_REFRESH_SECS: u64 = 3_600;
pub(crate) const DAILY_RETRY_SECS: u64 = 900;
pub(crate) const MAX_STAKE_COUNT: u64 = 500;

#[derive(RustEmbed)]
#[folder = "static/"]
pub(crate) struct Assets;

// ============================================================
// SMALL HELPERS
// ============================================================
pub(crate) fn unix_now() -> u64 {
    Timestamp::now().as_second().max(0) as u64
}
pub(crate) fn jitter_ms(max: u64) -> u64 {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as u64)
        .unwrap_or(0);
    if max == 0 { 0 } else { n % max }
}
pub(crate) fn hex_today() -> u64 {
    ((unix_now() as i64 - HEX_DAY_ZERO_UNIX) / SECS_PER_DAY as i64).max(0) as u64
}
pub(crate) fn strip0x(s: &str) -> &str {
    let t = s.trim();
    t.strip_prefix("0x")
        .or_else(|| t.strip_prefix("0X"))
        .unwrap_or(t)
}
pub(crate) fn word(s: &str, i: usize) -> Result<&str, String> {
    let s = strip0x(s);
    if !s.is_ascii() {
        return Err("non-ASCII hex payload".into());
    }
    s.get(i * 64..(i + 1) * 64).ok_or_else(|| {
        format!(
            "hex payload too short: want word {i}, have {} chars",
            s.len()
        )
    })
}
pub(crate) fn word_u256(s: &str, i: usize) -> Result<U256, String> {
    U256::from_hex(word(s, i)?).map_err(|e| e.to_string())
}
pub(crate) fn word_u64(s: &str, i: usize) -> Result<u64, String> {
    let v = word_u256(s, i)?;
    if v.0[1] != 0 || v.0[2] != 0 || v.0[3] != 0 {
        return Err("word overflows u64".into());
    }
    Ok(v.0[0])
}
pub(crate) fn word_f64(s: &str, i: usize) -> Result<f64, String> {
    Ok(word_u256(s, i)?.to_f64())
}
pub(crate) fn word_u128(s: &str, i: usize) -> Result<u128, String> {
    word_u256(s, i)?
        .to_u128()
        .ok_or_else(|| format!("word {i} overflows u128"))
}
pub(crate) fn pad32(a: &str) -> String {
    format!("{:0>64}", strip0x(a).to_lowercase())
}
pub(crate) fn calldata(sel: &str, args: &[String]) -> String {
    let mut s = format!("0x{sel}");
    for a in args {
        s.push_str(a);
    }
    s
}
pub(crate) fn call(to: &str, data: String) -> Call {
    Call {
        to: to.to_string(),
        data,
    }
}
pub(crate) fn block_param(b: Option<u64>) -> serde_json::Value {
    match b {
        Some(n) => serde_json::json!(format!("0x{n:x}")),
        None => serde_json::json!("latest"),
    }
}
pub(crate) fn normalize_address(s: &str) -> Option<String> {
    let t = s.trim();
    if t.len() != 42 || !t.starts_with("0x") && !t.starts_with("0X") {
        return None;
    }
    if !t[2..].chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(t.to_lowercase())
}
pub(crate) fn parse_addresses(s: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    s.split(',')
        .filter_map(normalize_address)
        .filter(|a| seen.insert(a.clone()))
        .collect()
}

// ============================================================
// U256
// ============================================================
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct U256([u64; 4]);
#[derive(Debug, thiserror::Error)]
pub(crate) enum HexParseError {
    #[error("empty hex string")]
    Empty,
    #[error("invalid hex character: {0:?} in {1:?}")]
    InvalidChar(char, String),
    #[error("hex string too long ({0} chars, max {1})")]
    TooLong(usize, usize),
}
impl U256 {
    pub(crate) fn from_hex(s: &str) -> Result<Self, HexParseError> {
        let s = strip0x(s);
        if s.is_empty() {
            return Err(HexParseError::Empty);
        }
        if s.len() > 64 {
            return Err(HexParseError::TooLong(s.len(), 64));
        }
        let mut limbs = [0u64; 4];
        for (i, c) in s.chars().rev().enumerate() {
            let v = match c {
                '0'..='9' => c as u64 - '0' as u64,
                'a'..='f' => c as u64 - 'a' as u64 + 10,
                'A'..='F' => c as u64 - 'A' as u64 + 10,
                _ => return Err(HexParseError::InvalidChar(c, s.to_string())),
            };
            limbs[i / 16] |= v << ((i % 16) * 4);
        }
        Ok(Self(limbs))
    }
    /// Lossy conversion to f64. Exact only for values ≤ 2^53;
    /// larger values lose integer precision. Use `to_u128` for
    /// exact arithmetic when the value fits in 128 bits.
    pub(crate) fn to_f64(self) -> f64 {
        self.0
            .iter()
            .enumerate()
            .map(|(i, l)| (*l as f64) * 2f64.powi(64 * i as i32))
            .sum()
    }
    /// Exact conversion to u128, or None if the value exceeds 128 bits.
    pub(crate) fn to_u128(self) -> Option<u128> {
        if self.0[2] != 0 || self.0[3] != 0 {
            return None;
        }
        Some((self.0[1] as u128) << 64 | self.0[0] as u128)
    }
}
pub(crate) struct Call {
    pub(crate) to: String,
    pub(crate) data: String,
}

pub(crate) fn parse_hex_u64(s: &str) -> Result<u64, HexParseError> {
    let st = strip0x(s);
    if st.is_empty() {
        return Err(HexParseError::Empty);
    }
    if st.len() > 16 {
        return Err(HexParseError::TooLong(st.len(), 16));
    }
    u64::from_str_radix(st, 16)
        .map_err(|_| HexParseError::InvalidChar(st.chars().next().unwrap_or('\0'), s.into()))
}

// ============================================================
// DATA TYPES
// ============================================================
pub(crate) fn f64_or_default<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    Ok(Option::<f64>::deserialize(d)?.unwrap_or(0.0))
}
pub(crate) fn u64_or_default<'de, D: Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    Ok(Option::<u64>::deserialize(d)?.unwrap_or(0))
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub(crate) struct HexJsonEntry {
    #[serde(rename = "currentDay", default, deserialize_with = "u64_or_default")]
    pub current_day: u64,
    #[serde(rename = "tshareRateHEX", default, deserialize_with = "f64_or_default")]
    pub tshare_rate_hex: f64,
    #[serde(
        rename = "dailyPayoutHEX",
        default,
        deserialize_with = "f64_or_default"
    )]
    pub daily_payout_hex: f64,
    #[serde(
        rename = "payoutPerTshareHEX",
        default,
        deserialize_with = "f64_or_default"
    )]
    pub payout_per_tshare_hex: f64,
    #[serde(rename = "pricePulseX", default, deserialize_with = "f64_or_default")]
    pub price_pulse_x: f64,
}
impl HexJsonEntry {
    pub(crate) fn has_payout(&self) -> bool {
        self.daily_payout_hex > 0.0 && self.payout_per_tshare_hex > 0.0
    }
    pub(crate) fn has_market(&self) -> bool {
        self.price_pulse_x > 0.0 && self.tshare_rate_hex > 0.0
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct LivePricePoint {
    pub(crate) ts: u64,
    pub(crate) price: f64,
}
#[derive(Serialize)]
pub(crate) struct LiveChartCandle {
    pub(crate) t: u64,
    pub(crate) o: f64,
    pub(crate) h: f64,
    pub(crate) l: f64,
    pub(crate) c: f64,
    pub(crate) n: u32,
}
#[derive(Serialize)]
pub(crate) struct LiveChartResponse {
    pub(crate) range_minutes: u64,
    pub(crate) interval_minutes: u64,
    pub(crate) now: u64,
    pub(crate) candles: Vec<LiveChartCandle>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub(crate) struct LiveData {
    #[serde(rename = "price_Pulsechain")]
    pub price_pulsechain: f64,
    #[serde(rename = "tsharePrice_Pulsechain")]
    pub tshare_price_pulsechain: f64,
    #[serde(rename = "tshareRateHEX_Pulsechain")]
    pub tshare_rate_hex_pulsechain: f64,
    #[serde(rename = "penaltiesHEX_Pulsechain")]
    pub penalties_hex_pulsechain: f64,
    #[serde(rename = "payoutPerTshare_Pulsechain")]
    pub payout_per_tshare_pulsechain: f64,
    #[serde(rename = "beat")]
    pub beat: f64,
    #[serde(rename = "liquidHEX", default)]
    pub liquid_hex: f64,
    #[serde(rename = "updatedAt", default)]
    pub updated_at: u64, // 5.3
    #[serde(rename = "priceSource", default)]
    pub price_source: String,
    #[serde(rename = "currentDay", default)]
    pub current_day: u64,
    #[serde(rename = "stale", default)]
    pub stale: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(crate) struct Miner {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    #[serde(default)]
    pub address: String,
    #[serde(rename = "stakeId", default, skip_serializing_if = "Option::is_none")]
    pub stake_id: Option<u64>,
    #[serde(rename = "startDate")]
    pub start_date: String,
    #[serde(rename = "endDate")]
    pub end_date: String,
    #[serde(rename = "tShares")]
    pub t_shares: f64,
    #[serde(rename = "stakedHEX", default)]
    pub staked_hex: f64,
    #[serde(rename = "autoStake", default)]
    pub auto_stake: bool,
    #[serde(rename = "endedOnChain", default)]
    pub ended_on_chain: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}
impl Miner {
    pub(crate) fn is_completed(&self) -> bool {
        self.status.as_deref() == Some("completed")
    }
    pub(crate) fn key(&self) -> Option<(String, u64)> {
        self.stake_id.map(|s| (self.address.to_lowercase(), s))
    }
}
#[derive(Deserialize)]
pub(crate) struct AddMinerRequest {
    #[serde(rename = "startDate")]
    pub(crate) start_date: String,
    #[serde(rename = "endDate")]
    pub(crate) end_date: String,
    #[serde(rename = "tShares")]
    pub(crate) t_shares: f64,
}
#[derive(Deserialize)]
pub(crate) struct MinerIdRequest {
    pub(crate) id: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub(crate) struct Config {
    #[serde(rename = "liveDataFrequency")]
    pub live_data_frequency: u64,
    #[serde(rename = "liquidHEX")]
    pub liquid_hex: f64,
    #[serde(rename = "historicalStartDay")]
    pub historical_start_day: u64,
    #[serde(rename = "walletAddresses")]
    pub wallet_addresses: Arc<str>,
    #[serde(rename = "liveChartRangeMinutes", default = "def_range")]
    pub live_chart_range_minutes: u64,
    #[serde(rename = "liveChartCandleMinutes", default = "def_candle")]
    pub live_chart_candle_minutes: u64,
}
pub(crate) fn def_range() -> u64 {
    10_080
}
pub(crate) fn def_candle() -> u64 {
    15
}
impl Default for Config {
    fn default() -> Self {
        Config {
            live_data_frequency: 1,
            liquid_hex: 0.0,
            historical_start_day: 1256,
            wallet_addresses: Arc::from(""),
            live_chart_range_minutes: def_range(),
            live_chart_candle_minutes: def_candle(),
        }
    }
}
pub(crate) fn sanitize_config(mut c: Config) -> Config {
    c.live_data_frequency = c.live_data_frequency.clamp(1, 24 * 60);
    c.live_chart_range_minutes = c.live_chart_range_minutes.clamp(5, 7 * 24 * 60);
    let min_candle = c
        .live_chart_range_minutes
        .div_ceil(MAX_CANDLES as u64)
        .max(1);
    c.live_chart_candle_minutes = c
        .live_chart_candle_minutes
        .clamp(min_candle, c.live_chart_range_minutes);
    if !c.liquid_hex.is_finite() || c.liquid_hex < 0.0 {
        c.liquid_hex = 0.0;
    }
    c.historical_start_day = c.historical_start_day.max(1);
    let norm = parse_addresses(&c.wallet_addresses).join(",");
    c.wallet_addresses = Arc::from(norm.as_str());
    c
}

#[derive(Clone, Default, Serialize)]
pub(crate) struct BackfillStatus {
    pub(crate) running: bool,
    pub(crate) phase: String,
    pub(crate) total: usize,
    pub(crate) done: usize,
}
#[derive(Clone, Default, Serialize)]
pub(crate) struct Status {
    pub(crate) version: String,
    pub(crate) uptime_secs: u64,
    pub(crate) active_rpc: String,
    pub(crate) multicall: bool,
    pub(crate) rpc: Vec<RpcStatus>,
    pub(crate) sample_secs: u64,
    pub(crate) live_points: usize,
    pub(crate) live_first_ts: u64,
    pub(crate) live_last_ts: u64,
    pub(crate) last_live_fetch: u64,
    pub(crate) last_live_error: String,
    pub(crate) hexjson_days: usize,
    pub(crate) hexjson_first_day: u64,
    pub(crate) hexjson_last_day: u64,
    pub(crate) hex_day_today: u64,
    pub(crate) last_daily_record: u64,
    pub(crate) backfill: BackfillStatus,
    pub(crate) miners_active: usize,
    pub(crate) miners_completed: usize,
    pub(crate) wallet_addresses: usize,
    pub(crate) last_wallet_refresh: u64,
    pub(crate) last_wallet_error: String,
    pub(crate) tx_history_wallets: usize,
    pub(crate) last_tx_refresh: u64,
    pub(crate) last_tx_error: String,
}
#[derive(Clone, Serialize)]
pub(crate) struct RpcStatus {
    pub(crate) url: String,
    pub(crate) failures: u32,
    pub(crate) cooldown_secs: u64,
    pub(crate) latency_ms: u64,
    pub(crate) active: bool,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub(crate) enum AppEvent {
    Live { data: LiveData },
    Chart { version: u64 },
    Miners { count: usize },
    Config { config: Config },
    HexJson { version: u64, len: usize },
    Status { status: Status },
}
