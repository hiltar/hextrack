use crate::app::AppState;
use crate::types::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, RwLock};
use tracing::warn;
pub(crate) struct RpcEndpoint {
    pub(crate) url: &'static str,
    pub(crate) failures: u32,
    pub(crate) cooldown_until: u64,
    pub(crate) latency_ms: u64,
}
pub(crate) struct RpcPool {
    pub(crate) endpoints: RwLock<Vec<RpcEndpoint>>,
    pub(crate) active: AtomicUsize,
    pub(crate) gate: Mutex<Instant>,
}
impl RpcPool {
    pub(crate) fn new() -> Self {
        Self {
            endpoints: RwLock::new(
                RPC_ENDPOINTS
                    .iter()
                    .map(|u| RpcEndpoint {
                        url: u,
                        failures: 0,
                        cooldown_until: 0,
                        latency_ms: 0,
                    })
                    .collect(),
            ),
            active: AtomicUsize::new(0),
            gate: Mutex::new(Instant::now()),
        }
    }
    pub(crate) async fn order(&self) -> Vec<usize> {
        let now = unix_now();
        let eps = self.endpoints.read().await;
        let act = self.active.load(Ordering::Relaxed);
        let mut idx: Vec<usize> = (0..eps.len()).collect();
        idx.sort_by_key(|i| {
            let e = &eps[*i];
            (
                if e.cooldown_until > now { 1 } else { 0 },
                e.failures,
                if *i == act { 0 } else { 1 },
                *i,
            )
        });
        idx
    }
    pub(crate) async fn throttle(&self) {
        let mut next = self.gate.lock().await;
        let now = Instant::now();
        let slot = (*next).max(now);
        *next = slot + Duration::from_millis(RPC_MIN_GAP_MS);
        drop(next);
        if slot > now {
            tokio::time::sleep(slot - now).await;
        }
    }
    pub(crate) async fn ok(&self, idx: usize, ms: u64) {
        let mut eps = self.endpoints.write().await;
        eps[idx].failures = 0;
        eps[idx].cooldown_until = 0;
        eps[idx].latency_ms = ms;
        self.active.store(idx, Ordering::Relaxed);
    }
    pub(crate) async fn bad(&self, idx: usize) {
        let mut eps = self.endpoints.write().await;
        let e = &mut eps[idx];
        e.failures = e.failures.saturating_add(1);
        let back = (5u64 << e.failures.min(6)).min(RPC_COOLDOWN_MAX_SECS);
        e.cooldown_until = unix_now() + back;
    }
    pub(crate) async fn snapshot(&self) -> Vec<RpcStatus> {
        let now = unix_now();
        let act = self.active.load(Ordering::Relaxed);
        self.endpoints
            .read()
            .await
            .iter()
            .enumerate()
            .map(|(i, e)| RpcStatus {
                url: e.url.to_string(),
                failures: e.failures,
                cooldown_secs: e.cooldown_until.saturating_sub(now),
                latency_ms: e.latency_ms,
                active: i == act,
            })
            .collect()
    }
}

pub(crate) async fn rpc_send(
    state: &AppState,
    body: &serde_json::Value,
    batch: bool,
) -> Result<serde_json::Value, String> {
    let order = state.rpc.order().await;
    let mut last = String::from("no endpoints");
    for idx in order {
        let url = state.rpc.endpoints.read().await[idx].url;
        state.rpc.throttle().await;
        let t0 = Instant::now();
        let res = state
            .client
            .post(url)
            .timeout(Duration::from_secs(RPC_TIMEOUT_SECS))
            .json(body)
            .send()
            .await;
        match res {
            Ok(resp) if resp.status().is_success() => {
                match resp.json::<serde_json::Value>().await {
                    Ok(v) => {
                        let bad = if batch {
                            !v.is_array()
                        } else {
                            v.get("error").is_some()
                        };
                        if bad {
                            last =
                                format!("{url}: {}", v.get("error").map(|e| e.to_string())
                                .unwrap_or_else(|| "batch not supported / malformed".into()));
                            state.rpc.bad(idx).await;
                            continue;
                        }
                        state.rpc.ok(idx, t0.elapsed().as_millis() as u64).await;
                        return Ok(v);
                    }
                    Err(e) => {
                        last = format!("{url}: decode: {e}");
                        state.rpc.bad(idx).await;
                    }
                }
            }
            Ok(resp) => {
                last = format!("{url}: HTTP {}", resp.status());
                state.rpc.bad(idx).await;
            }
            Err(e) => {
                last = format!("{url}: {e}");
                state.rpc.bad(idx).await;
            }
        }
    }
    Err(format!("all RPC endpoints failed: {last}"))
}
pub(crate) async fn rpc_call(
    state: &AppState,
    method: &str,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({"jsonrpc":"2.0","id":1,"method":method,"params":params});
    let v = rpc_send(state, &body, false).await?;
    Ok(v.get("result").cloned().unwrap_or(serde_json::Value::Null))
}
pub(crate) async fn rpc_batch(
    state: &AppState,
    reqs: Vec<serde_json::Value>,
) -> Result<Vec<serde_json::Value>, String> {
    let v = rpc_send(state, &serde_json::Value::Array(reqs), true).await?;
    Ok(v.as_array().cloned().unwrap_or_default())
}
pub(crate) async fn rpc_block_number(state: &AppState) -> Result<u64, String> {
    let v = rpc_call(state, "eth_blockNumber", serde_json::json!([])).await?;
    parse_hex_u64(v.as_str().ok_or("blockNumber not a string")?).map_err(|e| e.to_string())
}

// ============================================================
// MULTICALL3
// ============================================================

pub(crate) fn encode_aggregate3(calls: &[Call]) -> String {
    let w = |x: u64| format!("{x:064x}");
    let mut elems = Vec::with_capacity(calls.len());
    for c in calls {
        let bytes = strip0x(&c.data);
        let padded = bytes.len().div_ceil(64) * 64;
        let mut e = String::new();
        e.push_str(&pad32(&c.to));
        e.push_str(&w(1));
        e.push_str(&w(0x60));
        e.push_str(&w((bytes.len() / 2) as u64));
        e.push_str(bytes);
        for _ in bytes.len()..padded {
            e.push('0');
        }
        elems.push(e);
    }
    let mut body = w(calls.len() as u64);
    let mut off = (calls.len() * 32) as u64;
    let mut tails = String::new();
    for e in &elems {
        body.push_str(&w(off));
        off += (e.len() / 2) as u64;
        tails.push_str(e);
    }
    body.push_str(&tails);
    format!("0x{SEL_AGGREGATE3}{}{body}", w(0x20))
}
pub(crate) fn decode_aggregate3(s: &str, expect: usize) -> Result<Vec<Option<String>>, String> {
    let raw = strip0x(s);
    if !raw.is_ascii() {
        return Err("non-ASCII multicall payload".into());
    }
    let outer = word_u64(raw, 0)? as usize;
    if outer % 32 != 0 {
        return Err("bad multicall outer offset".into());
    }
    let base = outer / 32;
    let n = word_u64(raw, base)? as usize;
    if n != expect {
        return Err(format!("multicall length {n} != {expect}"));
    }
    let offs = base + 1;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let o = word_u64(raw, offs + i)? as usize;
        if o % 32 != 0 {
            return Err("bad multicall element offset".into());
        }
        let e = offs + o / 32;
        let success = word_u64(raw, e)? != 0;
        let d = word_u64(raw, e + 1)? as usize;
        if d % 32 != 0 {
            return Err("bad multicall data offset".into());
        }
        let lw = e + d / 32;
        let len = word_u64(raw, lw)? as usize;
        let (a, b) = ((lw + 1) * 64, (lw + 1) * 64 + len * 2);
        let data = raw.get(a..b).ok_or("multicall payload truncated")?;
        out.push(if success && len > 0 {
            Some(format!("0x{data}"))
        } else {
            None
        });
    }
    Ok(out)
}
pub(crate) async fn multicall3(
    state: &AppState,
    block: Option<u64>,
    calls: &[Call],
) -> Result<Vec<Option<String>>, String> {
    let params = serde_json::json!([{"to": MULTICALL3, "data": encode_aggregate3(calls)}, block_param(block)]);
    let v = rpc_call(state, "eth_call", params).await?;
    decode_aggregate3(
        v.as_str().ok_or("multicall result not a string")?,
        calls.len(),
    )
}
pub(crate) async fn batch_calls(
    state: &AppState,
    block: u64,
    calls: &[Call],
) -> Result<Vec<Option<String>>, String> {
    let blk = block_param(Some(block));
    let reqs: Vec<_> = calls
        .iter()
        .enumerate()
        .map(|(i, c)| {
            serde_json::json!({
                "jsonrpc":"2.0","id":i,"method":"eth_call",
                "params":[{"to":c.to,"data":c.data}, blk]
            })
        })
        .collect();
    let resp = rpc_batch(state, reqs).await?;
    let mut out = vec![None; calls.len()];
    for item in resp {
        let id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(u64::MAX) as usize;
        if id >= out.len() || item.get("error").is_some() {
            continue;
        }
        if let Some(s) = item.get("result").and_then(|v| v.as_str()) {
            if strip0x(s).len() >= 64 {
                out[id] = Some(s.to_string());
            }
        }
    }
    Ok(out)
}
pub(crate) async fn eth_calls(
    state: &AppState,
    block: Option<u64>,
    calls: &[Call],
) -> Result<Vec<Option<String>>, String> {
    if calls.is_empty() {
        return Ok(vec![]);
    }
    let pinned = match block {
        Some(b) => Some(b),
        None => {
            if state.multicall.load(Ordering::Relaxed) {
                None
            } else {
                Some(rpc_block_number(state).await?)
            }
        }
    };
    let mut out = Vec::with_capacity(calls.len());
    for chunk in calls.chunks(MAX_CALLS_PER_REQ) {
        let r = if state.multicall.load(Ordering::Relaxed) {
            match multicall3(state, pinned, chunk).await {
                Ok(v) => v,
                Err(e) => {
                    warn!("Multicall3 failed ({e}); disabling and using pinned-block batches");
                    state.multicall.store(false, Ordering::Relaxed);
                    let b = match pinned {
                        Some(b) => b,
                        None => rpc_block_number(state).await?,
                    };
                    batch_calls(state, b, chunk).await?
                }
            }
        } else {
            batch_calls(state, pinned.unwrap_or(0), chunk).await?
        };
        out.extend(r);
    }
    Ok(out)
}

// ============================================================
// CHAIN DECODERS
// ============================================================
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Globals {
    pub(crate) tshare_rate: f64,
    pub(crate) day_count: u64,
    pub(crate) penalties: f64,
}
pub(crate) fn decode_globals(s: &str) -> Result<Globals, String> {
    Ok(Globals {
        tshare_rate: word_f64(s, 2)? / SHARE_RATE_DIVISOR,
        penalties: word_f64(s, 3)? / HEARTS_PER_HEX,
        day_count: word_u64(s, 4)?,
    })
}
pub(crate) fn decode_daily(s: &str) -> Result<(f64, f64), String> {
    Ok((word_f64(s, 0)?, word_f64(s, 1)?))
}
pub(crate) fn decode_price(s: &str, hex_is_token0: bool) -> Result<f64, String> {
    let (r0, r1) = (word_f64(s, 0)?, word_f64(s, 1)?);
    let (usdc, hex) = if hex_is_token0 { (r1, r0) } else { (r0, r1) };
    if usdc <= 0.0 || hex <= 0.0 {
        return Err("zero reserves".into());
    }
    let scale = 10f64.powi(HEX_DECIMALS as i32 - USDC_DECIMALS as i32);
    let p = (usdc / hex) * scale;
    if !p.is_finite() || p <= 0.0 {
        return Err("invalid price".into());
    }
    Ok(p)
}
pub(crate) fn calc_payout_per_tshare(payout_hearts: f64, shares: f64) -> f64 {
    if shares <= 0.0 || !shares.is_finite() || !payout_hearts.is_finite() {
        return 0.0;
    }
    (payout_hearts / shares) * TSHARE_UNIT
}
pub(crate) fn last_finalized_day(g: &Globals) -> u64 {
    hex_today()
        .saturating_sub(1)
        .min(g.day_count.saturating_sub(1))
}
pub(crate) fn globals_call() -> Call {
    call(HEX_CONTRACT, calldata(SEL_GLOBALS, &[]))
}
pub(crate) fn daily_call(day: u64) -> Call {
    call(
        HEX_CONTRACT,
        calldata(SEL_DAILY_DATA, &[format!("{day:064x}")]),
    )
}
pub(crate) fn reserves_call() -> Call {
    call(USDC_HEX_PAIR, calldata(SEL_GET_RESERVES, &[]))
}
pub(crate) fn balance_call(a: &str) -> Call {
    call(HEX_CONTRACT, calldata(SEL_BALANCE_OF, &[pad32(a)]))
}

pub(crate) async fn read_globals(state: &AppState, block: Option<u64>) -> Result<Globals, String> {
    let r = eth_calls(state, block, &[globals_call()]).await?;
    decode_globals(r[0].as_deref().ok_or("globals() empty result")?)
}
pub(crate) async fn globals_cached(state: &AppState) -> Result<Globals, String> {
    let mut guard = state.globals_cache.lock().await;
    if let Some((at, g)) = *guard {
        if at.elapsed() < Duration::from_secs(GLOBALS_TTL_SECS) {
            return Ok(g);
        }
    }
    let g = read_globals(state, None).await?;
    *guard = Some((Instant::now(), g));
    Ok(g)
}

#[derive(Clone, Copy)]
pub(crate) struct BlockFinder {
    pub(crate) latest_block: u64,
    pub(crate) latest_ts: u64,
    pub(crate) genesis_ts: u64,
    pub(crate) spb: f64,
}
impl BlockFinder {
    pub(crate) async fn new(state: &AppState) -> Result<Self, String> {
        let latest_block = rpc_block_number(state).await?;
        let latest_ts = block_ts(state, latest_block).await?;
        let sample = latest_block.saturating_sub(BLOCK_TIME_SAMPLE_BLOCKS);
        let sample_ts = if sample > 0 {
            block_ts(state, sample).await.unwrap_or(0)
        } else {
            0
        };
        let mut spb = DEFAULT_SECONDS_PER_BLOCK;
        if sample_ts > 0 && latest_ts > sample_ts && latest_block > sample {
            spb = (latest_ts - sample_ts) as f64 / (latest_block - sample) as f64;
        }
        if !spb.is_finite() || spb <= 0.0 {
            spb = DEFAULT_SECONDS_PER_BLOCK;
        }
        let genesis_ts = block_ts(state, 0).await.unwrap_or(0);
        Ok(Self {
            latest_block,
            latest_ts,
            genesis_ts,
            spb,
        })
    }
    pub(crate) fn target_ts(day: u64) -> u64 {
        (HEX_DAY_ZERO_UNIX as u64) + (day + 1) * SECS_PER_DAY + HISTORICAL_QUERY_OFFSET_SECS
    }
    pub(crate) async fn find(
        &self,
        state: &AppState,
        target: u64,
        hint: (u64, u64),
    ) -> Result<u64, String> {
        if self.genesis_ts > 0 && target <= self.genesis_ts {
            return Ok(0);
        }
        if target >= self.latest_ts {
            return Ok(self.latest_block);
        }
        let (hb, ht) = if hint.0 > 0 && hint.1 > 0 {
            hint
        } else {
            (self.latest_block, self.latest_ts)
        };
        let est = if target >= ht {
            hb.saturating_add(((target - ht) as f64 / self.spb) as u64)
        } else {
            hb.saturating_sub(((ht - target) as f64 / self.spb) as u64)
        }
        .clamp(1, self.latest_block);
        let mut span = ((3600.0 / self.spb) as u64).max(16);
        let mut lo = est.saturating_sub(span).max(1);
        let mut hi = (est + span).min(self.latest_block);
        for _ in 0..4 {
            if hi <= lo {
                break;
            }
            let probes: Vec<u64> = (0..9).map(|i| lo + (hi - lo) * i / 8).collect();
            let ts = block_ts_batch(state, &probes).await?;
            let hit = probes
                .iter()
                .zip(&ts)
                .position(|(_, t)| t.map(|t| t >= target).unwrap_or(false));
            match hit {
                Some(i) => {
                    let t = ts[i].unwrap_or(0);
                    if t <= target + HISTORICAL_TIMESTAMP_TOLERANCE_SECS {
                        return Ok(probes[i]);
                    }
                    hi = probes[i];
                    lo = if i > 0 { probes[i - 1] } else { lo };
                    if hi.saturating_sub(lo) <= 2 {
                        break;
                    }
                }
                None => {
                    lo = hi;
                    span *= 2;
                    hi = (hi + span).min(self.latest_block);
                    if hi == lo {
                        break;
                    }
                }
            }
        }
        let probes: Vec<u64> = (lo..=hi.min(lo + 8)).collect();
        let ts = block_ts_batch(state, &probes).await?;
        for (b, t) in probes.iter().zip(&ts) {
            if t.map(|t| t >= target).unwrap_or(false) {
                return Ok(*b);
            }
        }
        Ok(hi.min(self.latest_block))
    }
}
pub(crate) async fn block_ts(state: &AppState, n: u64) -> Result<u64, String> {
    let v = rpc_call(
        state,
        "eth_getBlockByNumber",
        serde_json::json!([format!("0x{n:x}"), false]),
    )
    .await?;
    if v.is_null() {
        return Err(format!("block {n} not found"));
    }
    let s = v
        .get("timestamp")
        .and_then(|x| x.as_str())
        .ok_or("block has no timestamp")?;
    parse_hex_u64(s).map_err(|e| e.to_string())
}
pub(crate) async fn block_ts_batch(
    state: &AppState,
    blocks: &[u64],
) -> Result<Vec<Option<u64>>, String> {
    let reqs: Vec<_> = blocks.iter().enumerate().map(|(i, b)| serde_json::json!({
        "jsonrpc":"2.0","id":i,"method":"eth_getBlockByNumber","params":[format!("0x{b:x}"), false]
    })).collect();
    let resp = rpc_batch(state, reqs).await?;
    let mut out = vec![None; blocks.len()];
    for item in resp {
        let id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(u64::MAX) as usize;
        if id >= out.len() {
            continue;
        }
        if let Some(s) = item.pointer("/result/timestamp").and_then(|v| v.as_str()) {
            out[id] = parse_hex_u64(s).ok();
        }
    }
    Ok(out)
}
