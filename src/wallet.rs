use crate::app::*;
use crate::rpc::*;
use crate::types::*;
use axum::{
    Json,
    extract::{Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::stream::{self, StreamExt};
use jiff::{Timestamp, fmt::strtime, tz::TimeZone};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tracing::{info, warn};
pub(crate) async fn fetch_wallet_balances(
    state: &AppState,
    addrs: &[String],
) -> Result<f64, String> {
    if addrs.is_empty() {
        return Ok(0.0);
    }
    let calls: Vec<Call> = addrs.iter().map(|a| balance_call(a)).collect();
    let res = eth_calls(state, None, &calls).await?;
    let mut total: u128 = 0;
    for s in res.iter().flatten() {
        total = total
            .checked_add(word_u128(s, 0)?)
            .ok_or("balance sum overflows u128")?;
    }
    Ok(total as f64 / HEARTS_PER_HEX)
}
pub(crate) async fn fetch_wallet_miners(
    state: &AppState,
    addrs: &[String],
) -> (Vec<Miner>, HashSet<String>) {
    let mut ok_addrs = HashSet::new();
    let mut out = Vec::new();
    if addrs.is_empty() {
        return (out, ok_addrs);
    }
    let count_calls: Vec<Call> = addrs
        .iter()
        .map(|a| call(HEX_CONTRACT, calldata(SEL_STAKE_COUNT, &[pad32(a)])))
        .collect();
    let counts = match eth_calls(state, None, &count_calls).await {
        Ok(r) => r,
        Err(e) => {
            warn!("stakeCount batch failed: {e}");
            return (out, ok_addrs);
        }
    };
    for (addr, c) in addrs.iter().zip(counts) {
        let Some(cs) = c else { continue };
        let count = match word_u64(&cs, 0) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if count == 0 {
            ok_addrs.insert(addr.clone());
            continue;
        }
        if count > MAX_STAKE_COUNT {
            warn!("{addr}: unrealistic stakeCount {count}, skipped");
            continue;
        }
        let mut got_all = true;
        for chunk in (0..count).collect::<Vec<u64>>().chunks(MAX_CALLS_PER_REQ) {
            let calls: Vec<Call> = chunk
                .iter()
                .map(|i| {
                    call(
                        HEX_CONTRACT,
                        calldata(SEL_STAKE_LISTS, &[pad32(addr), format!("{i:064x}")]),
                    )
                })
                .collect();
            let res = match eth_calls(state, None, &calls).await {
                Ok(r) => r,
                Err(e) => {
                    warn!("{addr}: stake chunk failed: {e}");
                    got_all = false;
                    break;
                }
            };
            for r in res.into_iter().flatten() {
                let Ok(stake_id) = word_u64(&r, 0) else {
                    continue;
                };
                let Ok(shares_raw) = word_f64(&r, 2) else {
                    continue;
                };
                if stake_id == 0 && shares_raw == 0.0 {
                    continue;
                }
                let (Ok(locked), Ok(days)) = (word_u64(&r, 3), word_u64(&r, 4)) else {
                    continue;
                };
                let unlocked = word_u64(&r, 5).unwrap_or(0);
                let hearts = word_f64(&r, 1).unwrap_or(0.0);
                let auto = word_u64(&r, 6).map(|v| v != 0).unwrap_or(false);
                let fmt = |d: u64| {
                    let ts =
                        Timestamp::from_second(HEX_DAY_ZERO_UNIX + d as i64 * SECS_PER_DAY as i64)
                            .unwrap_or(Timestamp::UNIX_EPOCH);
                    let zdt = ts.to_zoned_datetime(TimeZone::UTC);
                    strtime::format("%d-%m-%Y", &zdt).unwrap_or_default()
                };
                out.push(Miner {
                    id: None,
                    address: addr.clone(),
                    stake_id: Some(stake_id),
                    start_date: fmt(locked),
                    end_date: fmt(locked + days),
                    t_shares: shares_raw / SHARES_PER_TSHARE,
                    staked_hex: hearts / HEARTS_PER_HEX,
                    auto_stake: auto,
                    ended_on_chain: unlocked != 0,
                    status: if unlocked != 0 {
                        Some("completed".into())
                    } else {
                        None
                    },
                });
            }
        }
        if got_all {
            ok_addrs.insert(addr.clone());
        }
    }
    (out, ok_addrs)
}

// ============================================================
// HISTORICAL MINER DISCOVERY VIA BLOCKSCOUT
// ============================================================

#[derive(Clone, Debug)]
pub(crate) struct BlockscoutTx {
    pub(crate) hash: String,
    pub(crate) timestamp: u64,
    pub(crate) from: String,
    pub(crate) to: String,
    pub(crate) input: String,
}

pub(crate) fn parse_blockscout_tx(v: &serde_json::Value) -> Option<BlockscoutTx> {
    let hash = v.get("hash")?.as_str()?.to_lowercase();
    if hash.len() != 66 || !hash[2..].chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let ts = v.get("timestamp")?.as_str()?.parse::<Timestamp>().ok()?;
    let timestamp = ts.as_second().max(0) as u64;
    let from = v
        .pointer("/from/hash")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    let to = v
        .pointer("/to/hash")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    let input = v
        .get("input")
        .and_then(|x| x.as_str())
        .unwrap_or("0x")
        .to_string();
    Some(BlockscoutTx {
        hash,
        timestamp,
        from,
        to,
        input,
    })
}

pub(crate) async fn fetch_all_wallet_txs(
    state: &AppState,
    addr: &str,
    max_pages: usize,
) -> Vec<BlockscoutTx> {
    let mut txs = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..max_pages {
        if state.shutdown.is_cancelled() {
            break;
        }
        let mut path = format!("/addresses/{addr}/transactions");
        if let Some(c) = &cursor {
            let q = cursor_to_query(c);
            if !q.is_empty() {
                path.push('?');
                path.push_str(&q);
            }
        }
        let Ok(v) = blockscout_get(state, &path).await else {
            break;
        };
        let items = v
            .get("items")
            .and_then(|i| i.as_array())
            .cloned()
            .unwrap_or_default();
        for it in &items {
            if let Some(tx) = parse_blockscout_tx(it) {
                txs.push(tx);
            }
        }
        if items.len() < 50 {
            break;
        }
        cursor = v
            .get("next_page_params")
            .filter(|n| !n.is_null())
            .and_then(encode_cursor);
        if cursor.is_none() {
            break;
        }
    }
    txs
}

pub(crate) fn day_to_date(d: u64) -> String {
    let ts = Timestamp::from_second(HEX_DAY_ZERO_UNIX + d as i64 * SECS_PER_DAY as i64)
        .unwrap_or(Timestamp::UNIX_EPOCH);
    let zdt = ts.to_zoned_datetime(TimeZone::UTC);
    strtime::format("%d-%m-%Y", &zdt).unwrap_or_default()
}

pub(crate) fn parse_stake_input(input: &str) -> Option<(f64, u64, u64, bool)> {
    let raw = strip0x(input);
    if raw.len() < 8 + 5 * 64 {
        return None;
    }
    let sel = &raw[..8];
    if sel != SEL_STAKE {
        return None;
    }
    let params = &raw[8..];
    let amount = word_f64(params, 1).ok()?;
    let start_day = word_u64(params, 2).ok()?;
    let end_day = word_u64(params, 3).ok()?;
    let auto_stake = word_u64(params, 4).map(|v| v != 0).unwrap_or(false);
    Some((amount, start_day, end_day, auto_stake))
}

pub(crate) async fn fetch_historical_miners(state: &AppState, addr: &str) -> Vec<Miner> {
    {
        let cache = state.historical_miners_cache.read().await;
        if let Some((fetched_at, miners)) = cache.get(addr) {
            if fetched_at.elapsed() < Duration::from_secs(HISTORICAL_MINERS_CACHE_TTL_SECS) {
                return miners.clone();
            }
        }
    }
    let txs = fetch_all_wallet_txs(state, addr, 20).await;
    let mut miners = Vec::new();
    let mut seen_keys = HashSet::new();
    for tx in txs {
        if tx.to != HEX_CONTRACT {
            continue;
        }
        if let Some((amount, start_day, end_day, auto_stake)) = parse_stake_input(&tx.input) {
            if amount <= 0.0 || start_day == 0 || end_day == 0 || end_day <= start_day {
                continue;
            }
            let key = (addr.to_string(), start_day, end_day);
            if !seen_keys.insert(key) {
                continue;
            }
            let start_date = day_to_date(start_day);
            let end_date = day_to_date(end_day);
            miners.push(Miner {
                id: None,
                address: addr.to_string(),
                stake_id: None,
                start_date,
                end_date,
                t_shares: 0.0,
                staked_hex: amount / HEARTS_PER_HEX,
                auto_stake,
                ended_on_chain: false,
                status: Some("completed".into()),
            });
        }
    }
    {
        let mut cache = state.historical_miners_cache.write().await;
        cache.insert(addr.to_string(), (Instant::now(), miners.clone()));
    }
    miners
}

pub(crate) fn merge_fetched_miners(
    current: &[Miner],
    fetched: Vec<Miner>,
    tracked: &HashSet<String>,
    ok_addrs: &HashSet<String>,
    next_id: &AtomicU64,
) -> Vec<Miner> {
    let mut by_key: HashMap<(String, u64), &Miner> = HashMap::new();
    let mut legacy: Vec<&Miner> = Vec::new();
    for m in current {
        match m.key() {
            Some(k) => {
                by_key.insert(k, m);
            }
            None => legacy.push(m),
        }
    }
    let mut out: Vec<Miner> = Vec::new();
    let mut seen: HashSet<(String, u64)> = HashSet::new();
    let mut seen_hist: HashSet<(String, String, String)> = HashSet::new();
    for mut f in fetched {
        if let Some(k) = f.key() {
            let prior = by_key.get(&k).copied().or_else(|| {
                legacy.iter().copied().find(|s| {
                    s.address.eq_ignore_ascii_case(&f.address)
                        && s.start_date == f.start_date
                        && s.end_date == f.end_date
                        && (s.t_shares - f.t_shares).abs() < 0.01
                })
            });
            f.id = prior
                .and_then(|p| p.id)
                .or_else(|| Some(next_id.fetch_add(1, Ordering::Relaxed)));
            if f.ended_on_chain {
                f.status = Some("completed".into());
            } else if prior.map(|p| p.is_completed()).unwrap_or(false) {
                f.status = Some("completed".into());
            }
            seen.insert(k);
            out.push(f);
        } else {
            let hkey = (
                f.address.to_lowercase(),
                f.start_date.clone(),
                f.end_date.clone(),
            );
            if seen_hist.contains(&hkey) {
                continue;
            }
            let prior = legacy.iter().copied().find(|s| {
                s.address.eq_ignore_ascii_case(&f.address)
                    && s.start_date == f.start_date
                    && s.end_date == f.end_date
            });
            f.id = prior
                .and_then(|p| p.id)
                .or_else(|| Some(next_id.fetch_add(1, Ordering::Relaxed)));
            f.status = Some("completed".into());
            seen_hist.insert(hkey);
            out.push(f);
        }
    }
    for m in current {
        let addr = m.address.to_lowercase();
        if addr.is_empty() {
            out.push(m.clone());
            continue;
        }
        if !tracked.contains(&addr) {
            continue;
        }
        if let Some(k) = m.key() {
            if seen.contains(&k) {
                continue;
            }
            if ok_addrs.contains(&addr) {
                let mut c = m.clone();
                c.status = Some("completed".into());
                c.ended_on_chain = true;
                out.push(c);
            } else {
                out.push(m.clone());
            }
        } else {
            let hkey = (addr.clone(), m.start_date.clone(), m.end_date.clone());
            if seen_hist.contains(&hkey) {
                continue;
            }
            if !out.iter().any(|o| o.id == m.id) {
                out.push(m.clone());
            }
        }
    }
    out
}
pub(crate) fn miners_equivalent(a: &[Miner], b: &[Miner]) -> bool {
    let norm = |v: &[Miner]| {
        let mut t: Vec<(
            u64,
            String,
            Option<u64>,
            String,
            String,
            f64,
            Option<String>,
        )> = v
            .iter()
            .map(|m| {
                (
                    m.id.unwrap_or(0),
                    m.address.clone(),
                    m.stake_id,
                    m.start_date.clone(),
                    m.end_date.clone(),
                    m.t_shares,
                    m.status.clone(),
                )
            })
            .collect();
        t.sort_by(|x, y| x.0.cmp(&y.0));
        t
    };
    let (na, nb) = (norm(a), norm(b));
    na.len() == nb.len()
        && na.iter().zip(&nb).all(|(x, y)| {
            x.0 == y.0
                && x.1 == y.1
                && x.2 == y.2
                && x.3 == y.3
                && x.4 == y.4
                && (x.5 - y.5).abs() < 0.001
                && x.6 == y.6
        })
}
pub(crate) fn normalize_miners(mut miners: Vec<Miner>) -> (Vec<Miner>, u64) {
    let mut next = miners.iter().filter_map(|m| m.id).max().unwrap_or(0) + 1;
    for m in miners.iter_mut() {
        if m.id.is_none() {
            m.id = Some(next);
            next += 1;
        }
        m.address = m.address.to_lowercase();
    }
    (miners, next)
}
pub(crate) async fn refresh_wallet_data(state: &Arc<AppState>, addrs: &[String]) {
    let (bal, miners) = tokio::join!(
        fetch_wallet_balances(state, addrs),
        fetch_wallet_miners(state, addrs)
    );
    match bal {
        Ok(b) => {
            let (cfg, ver) = {
                let mut c = state.config.write().await;
                c.liquid_hex = b;
                (
                    c.clone(),
                    state.config_version.fetch_add(1, Ordering::Relaxed) + 1,
                )
            };
            state.live_data.write().await.liquid_hex = b;
            persist_config(&state.persister, ver, &cfg);
            state.emit(AppEvent::Config { config: cfg });
        }
        Err(e) => {
            warn!("balance fetch: {e}");
            state.status.write().await.last_wallet_error = e;
        }
    }
    let (fetched, ok_addrs) = miners;
    let tracked: HashSet<String> = addrs.iter().cloned().collect();
    let mut all_fetched = fetched;
    for addr in addrs {
        if state.shutdown.is_cancelled() {
            break;
        }
        let historical = fetch_historical_miners(state, addr).await;
        all_fetched.extend(historical);
    }
    let changed = {
        let mut guard = state.miners.write().await;
        let merged = merge_fetched_miners(
            &guard,
            all_fetched,
            &tracked,
            &ok_addrs,
            &state.next_miner_id,
        );
        if miners_equivalent(&guard, &merged) {
            false
        } else {
            *guard = merged;
            true
        }
    };
    if changed {
        let snapshot = state.miners.read().await.clone();
        let ver = state.miners_version.fetch_add(1, Ordering::Relaxed) + 1;
        persist_miners(&state.persister, ver, &snapshot);
        state.emit(AppEvent::Miners {
            count: snapshot.len(),
        });
        info!("Wallet miners updated ({} records)", snapshot.len());
    }
    let mut s = state.status.write().await;
    s.last_wallet_refresh = unix_now();
    s.last_wallet_error.clear();
}

// ============================================================
// TRANSACTION HISTORY
// ============================================================

#[derive(Serialize, Clone, Debug)]
pub(crate) struct TxToken {
    pub(crate) symbol: String,
    pub(crate) address: String,
    pub(crate) decimals: u32,
}

#[derive(Serialize, Clone)]
pub(crate) struct WalletTx {
    pub(crate) tx_hash: String,
    pub(crate) timestamp: u64,
    pub(crate) kind: &'static str, // buy | sell | received | sent
    pub(crate) hex_amount: f64,
    pub(crate) hex_price_usd: f64,
    pub(crate) hex_value_usd: f64,
    pub(crate) other: Option<TxToken>,
    pub(crate) other_amount: f64,
    pub(crate) gas_used: u64,
    pub(crate) gas_price_beats: f64,
    pub(crate) gas_fee_pls: f64,
    pub(crate) gas_fee_usd: f64,
}

#[derive(Serialize, Clone)]
pub(crate) struct WalletTxResponse {
    pub(crate) address: String,
    pub(crate) transactions: Vec<WalletTx>,
    pub(crate) next_cursor: Option<String>,
    pub(crate) pls_price_usd: f64,
}

#[derive(Clone)]
pub(crate) struct OtherSide {
    pub(crate) token: TxToken,
    pub(crate) amount: f64,
}

pub(crate) struct RawTransfer {
    pub(crate) tx_hash: String,
    pub(crate) ts: u64,
    pub(crate) block_number: u64,
    pub(crate) from: String,
    pub(crate) to: String,
    pub(crate) amount: f64,
    pub(crate) token_addr: String,
    pub(crate) token: TxToken,
}

pub(crate) fn json_num(v: Option<&serde_json::Value>) -> f64 {
    v.and_then(|x| x.as_f64())
        .or_else(|| v.and_then(|x| x.as_str()).and_then(|s| s.parse().ok()))
        .unwrap_or(0.0)
}

pub(crate) fn is_burn_address(a: &str) -> bool {
    a == "0x0000000000000000000000000000000000000000"
        || a == "0x000000000000000000000000000000000000dead"
}

pub(crate) fn parse_transfer_item(it: &serde_json::Value) -> Option<RawTransfer> {
    let tx_hash = it.get("tx_hash")?.as_str()?.to_lowercase();
    // Bug fix #2: validate hash before it ever reaches a frontend href
    if tx_hash.len() != 66 || !tx_hash[2..].chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let ts = it.get("timestamp")?.as_str()?.parse::<Timestamp>().ok()?;
    let ts = ts.as_second().max(0) as u64;
    let block_number = it.get("block_number").and_then(|v| v.as_u64()).unwrap_or(0);
    let from = it
        .pointer("/from/hash")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();
    let to = it
        .pointer("/to/hash")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();
    let token_addr = it
        .pointer("/token/address")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();
    let symbol = it
        .pointer("/token/symbol")
        .and_then(|v| v.as_str())
        .unwrap_or("?")
        .to_string();
    // Bug fix #3: never guess decimals — a missing value would inflate amounts by 10^decimals
    let dec = json_num(
        it.pointer("/token/decimals")
            .or_else(|| it.pointer("/total/decimals")),
    );
    if !(0.0..=36.0).contains(&dec)
        || it
            .pointer("/token/decimals")
            .or_else(|| it.pointer("/total/decimals"))
            .is_none()
    {
        return None;
    }
    let decimals = dec as u32;
    let raw = json_num(it.pointer("/total/value").or_else(|| it.get("total")));
    let amount = raw / 10f64.powi(decimals as i32);
    if !amount.is_finite() || amount < 0.0 {
        return None;
    }
    let token = TxToken {
        symbol,
        address: token_addr.clone(),
        decimals,
    };
    Some(RawTransfer {
        tx_hash,
        ts,
        block_number,
        from,
        to,
        amount,
        token_addr,
        token,
    })
}

pub(crate) async fn blockscout_get(
    state: &AppState,
    path: &str,
) -> Result<serde_json::Value, String> {
    let mut last = String::from("no explorers");
    for base in BLOCKSCOUT_BASES {
        let url = format!("{base}{path}");
        for attempt in 0..3u64 {
            if state.shutdown.is_cancelled() {
                return Err("shutdown".into());
            }
            match state
                .client
                .get(&url)
                .header(header::ACCEPT, "application/json")
                .timeout(Duration::from_secs(BLOCKSCOUT_TIMEOUT_SECS))
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    return resp
                        .json()
                        .await
                        .map_err(|e| format!("explorer decode: {e}"));
                }
                Ok(resp) => {
                    let st = resp.status();
                    last = format!("{base}: HTTP {st}");
                    if st.is_client_error() && st != StatusCode::TOO_MANY_REQUESTS {
                        break;
                    }
                    if attempt < 2 {
                        let pause = if st == StatusCode::TOO_MANY_REQUESTS {
                            30 * (attempt + 1)
                        } else {
                            2 << attempt
                        };
                        tokio::time::sleep(Duration::from_secs(pause)).await;
                    }
                }
                Err(e) => {
                    last = format!("{base}: {e}");
                    if attempt < 2 {
                        tokio::time::sleep(Duration::from_secs(2 << attempt)).await;
                    }
                }
            }
        }
    }
    Err(format!("explorer request failed: {last}"))
}

pub(crate) fn encode_cursor(v: &serde_json::Value) -> Option<String> {
    let obj = v.as_object()?;
    if obj.is_empty() {
        return None;
    }
    serde_json::to_string(v).ok()
}

pub(crate) fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

// Bug fix #1: encode instead of silently dropping params
pub(crate) fn cursor_to_query(cursor: &str) -> String {
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(cursor)
    else {
        return String::new();
    };
    let mut parts = Vec::new();
    for (k, v) in map {
        let val = match v {
            serde_json::Value::String(s) => s.clone(),
            serde_json::Value::Number(n) => n.to_string(),
            serde_json::Value::Bool(b) => b.to_string(),
            _ => continue,
        };
        parts.push(format!("{}={}", pct_encode(&k), pct_encode(&val)));
    }
    parts.join("&")
}

pub(crate) async fn fetch_hex_transfers(
    state: &AppState,
    addr: &str,
    cursor: Option<&str>,
) -> Result<(Vec<RawTransfer>, Option<String>), String> {
    let mut path = format!("/addresses/{addr}/token-transfers?type=ERC-20&token={HEX_CONTRACT}");
    if let Some(c) = cursor {
        let extra = cursor_to_query(c);
        if !extra.is_empty() {
            path.push('&');
            path.push_str(&extra);
        }
    }
    let v = blockscout_get(state, &path).await?;
    let transfers = v
        .get("items")
        .and_then(|i| i.as_array())
        .map(|items| items.iter().filter_map(parse_transfer_item).collect())
        .unwrap_or_default();
    let next = v
        .get("next_page_params")
        .filter(|n| !n.is_null())
        .and_then(encode_cursor);
    Ok((transfers, next))
}

/// Efficiency: fetch the wallet's ALL-token transfers covering [min_block, head]
/// so counterparties resolve locally instead of 1 explorer call per transaction.
/// Returns (transfers grouped by tx, lowest covered block, history exhausted).
pub(crate) async fn fetch_transfer_window(
    state: &AppState,
    addr: &str,
    min_block: u64,
) -> (HashMap<String, Vec<RawTransfer>>, u64, bool) {
    let mut by_tx: HashMap<String, Vec<RawTransfer>> = HashMap::new();
    let mut covered = u64::MAX;
    let mut cursor: Option<String> = None;
    if min_block == 0 {
        return (by_tx, covered, false);
    }
    for _ in 0..TX_WINDOW_MAX_PAGES {
        let mut path = format!("/addresses/{addr}/token-transfers?type=ERC-20");
        if let Some(c) = &cursor {
            let q = cursor_to_query(c);
            if !q.is_empty() {
                path.push('&');
                path.push_str(&q);
            }
        }
        let Ok(v) = blockscout_get(state, &path).await else {
            break;
        };
        let items = v
            .get("items")
            .and_then(|i| i.as_array())
            .cloned()
            .unwrap_or_default();
        for it in &items {
            if let Some(r) = parse_transfer_item(it) {
                if r.block_number > 0 {
                    covered = covered.min(r.block_number);
                }
                by_tx.entry(r.tx_hash.clone()).or_default().push(r);
            }
        }
        if items.len() < TX_PAGE_CAP {
            return (by_tx, covered, true);
        }
        if covered <= min_block {
            return (by_tx, covered, true);
        }
        cursor = v
            .get("next_page_params")
            .filter(|n| !n.is_null())
            .and_then(encode_cursor);
        if cursor.is_none() {
            return (by_tx, covered, true);
        }
    }
    (by_tx, covered, false)
}

pub(crate) fn other_side_from(
    list: &[RawTransfer],
    wallet: &str,
    hex_inflow: bool,
) -> Option<OtherSide> {
    let mut best: Option<OtherSide> = None;
    for r in list {
        if r.token_addr == HEX_CONTRACT {
            continue;
        }
        let involved = if hex_inflow {
            r.from == wallet
        } else {
            r.to == wallet
        };
        if !involved || r.amount <= 0.0 {
            continue;
        }
        if best.as_ref().map(|b| r.amount > b.amount).unwrap_or(true) {
            best = Some(OtherSide {
                token: r.token.clone(),
                amount: r.amount,
            });
        }
    }
    best
}

/// Fallback only for transactions the window didn't cover.
pub(crate) async fn fetch_tx_other_side(
    state: &AppState,
    tx_hash: &str,
    wallet: &str,
    hex_inflow: bool,
) -> Option<OtherSide> {
    let v = blockscout_get(
        state,
        &format!("/transactions/{tx_hash}/token-transfers?type=ERC-20"),
    )
    .await
    .ok()?;
    let items = v.get("items")?.as_array()?;
    let list: Vec<RawTransfer> = items.iter().filter_map(parse_transfer_item).collect();
    other_side_from(&list, wallet, hex_inflow)
}

fn parse_gas_num(v: Option<&serde_json::Value>) -> f64 {
    v.and_then(|x| x.as_f64())
        .or_else(|| {
            v.and_then(|x| x.as_str()).and_then(|s| {
                let t = strip0x(s);
                u64::from_str_radix(t, 16)
                    .ok()
                    .map(|n| n as f64)
                    .or_else(|| s.parse().ok())
            })
        })
        .unwrap_or(0.0)
}

async fn fetch_gas_blockscout(state: &AppState, hash: &str) -> Option<(u64, f64)> {
    let v = blockscout_get(state, &format!("/transactions/{hash}"))
        .await
        .ok()?;
    let gas_used = parse_gas_num(v.get("gas_used")) as u64;
    let price = parse_gas_num(v.get("gas_price").or_else(|| v.get("max_fee_per_gas")));
    if gas_used > 0 || price > 0.0 {
        Some((gas_used, price))
    } else {
        None
    }
}

pub(crate) async fn fetch_receipt_gas(
    state: &AppState,
    hashes: &[String],
) -> HashMap<String, (u64, f64)> {
    let mut out = HashMap::with_capacity(hashes.len());
    let mut missing: Vec<String> = Vec::new();
    for chunk in hashes.chunks(10) {
        let reqs: Vec<serde_json::Value> = chunk
            .iter()
            .enumerate()
            .map(|(i, h)| {
                serde_json::json!({
                    "jsonrpc": "2.0", "id": i, "method": "eth_getTransactionReceipt", "params": [h]
                })
            })
            .collect();
        let Ok(resp) = rpc_batch(state, reqs).await else {
            missing.extend(chunk.iter().cloned());
            continue;
        };
        for item in resp {
            let id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(u64::MAX) as usize;
            if id >= chunk.len() {
                continue;
            }
            let Some(res) = item.get("result") else {
                missing.push(chunk[id].clone());
                continue;
            };
            let gas_used = res
                .get("gasUsed")
                .and_then(|v| v.as_str())
                .and_then(|s| parse_hex_u64(s).ok())
                .unwrap_or(0);
            let price = res
                .get("effectiveGasPrice")
                .or_else(|| res.get("gasPrice"))
                .and_then(|v| v.as_str())
                .and_then(|s| U256::from_hex(s).ok())
                .map(|u| u.to_f64())
                .unwrap_or(0.0);
            if gas_used > 0 || price > 0.0 {
                out.insert(chunk[id].clone(), (gas_used, price));
            } else {
                missing.push(chunk[id].clone());
            }
        }
    }
    if !missing.is_empty() {
        let futs: Vec<_> = missing
            .iter()
            .map(|h| async move { (h.clone(), fetch_gas_blockscout(state, h).await) })
            .collect();
        let mut st = stream::iter(futs).buffer_unordered(TX_DETAIL_CONCURRENCY);
        while let Some((h, gas)) = st.next().await {
            if let Some(g) = gas {
                out.insert(h, g);
            }
        }
    }
    out
}

pub(crate) async fn fetch_block_prices(state: &AppState, blocks: &[u64]) -> HashMap<u64, f64> {
    let mut unique = blocks.to_vec();
    unique.sort_unstable();
    unique.dedup();
    let hex_is_token0 = state.hex_is_token0.load(Ordering::Relaxed);
    let mut out = HashMap::with_capacity(unique.len());
    for chunk in unique.chunks(MAX_CALLS_PER_REQ) {
        let reqs: Vec<serde_json::Value> = chunk
            .iter()
            .enumerate()
            .map(|(i, b)| {
                serde_json::json!({
                    "jsonrpc": "2.0", "id": i, "method": "eth_call",
                    "params": [
                        {"to": USDC_HEX_PAIR, "data": calldata(SEL_GET_RESERVES, &[])},
                        format!("0x{b:x}")
                    ]
                })
            })
            .collect();
        let Ok(resp) = rpc_batch(state, reqs).await else {
            continue;
        };
        for item in resp {
            let id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(u64::MAX) as usize;
            if id >= chunk.len() {
                continue;
            }
            if let Some(p) = item
                .get("result")
                .and_then(|v| v.as_str())
                .and_then(|s| decode_price(s, hex_is_token0).ok())
            {
                out.insert(chunk[id], p);
            }
        }
    }
    out
}

pub(crate) async fn pls_price_cached(state: &AppState) -> f64 {
    {
        let g = state.pls_price_cache.lock().await;
        if let Some((at, p)) = *g {
            if at.elapsed() < Duration::from_secs(PLS_PRICE_TTL_SECS) {
                return p;
            }
        }
    }
    let p = match fetch_dexscreener_price(state, DEXSCREENER_PLS_URL, "dexscreener pls").await {
        Ok(p) => p,
        Err(e) => {
            warn!("PLS price via dexscreener failed: {e}");
            fetch_gecko_price(state, GECKOTERMINAL_PLS_URL, "gecko pls")
                .await
                .unwrap_or(0.0)
        }
    };
    if p > 0.0 {
        *state.pls_price_cache.lock().await = Some((Instant::now(), p));
    }
    p
}

pub(crate) fn hex_price_on_day(entries: &[HexJsonEntry], ts: u64) -> f64 {
    if entries.is_empty() {
        return 0.0;
    }
    let day = ts.saturating_sub(HEX_DAY_ZERO_UNIX as u64) / SECS_PER_DAY;
    let idx = entries.partition_point(|e| e.current_day <= day);
    for e in entries[..idx].iter().rev() {
        if e.price_pulse_x > 0.0 && e.price_pulse_x.is_finite() {
            return e.price_pulse_x;
        }
    }
    entries
        .iter()
        .find(|e| e.price_pulse_x > 0.0)
        .map(|e| e.price_pulse_x)
        .unwrap_or(0.0)
}

pub(crate) async fn build_wallet_transactions(
    state: &Arc<AppState>,
    addr: &str,
    cursor: Option<&str>,
) -> Result<WalletTxResponse, String> {
    let (transfers, next_cursor) = fetch_hex_transfers(state, addr, cursor).await?;
    let pls_usd = pls_price_cached(state).await;

    #[derive(Default)]
    pub(crate) struct Agg {
        pub(crate) ts: u64,
        pub(crate) block: u64,
        pub(crate) hex_in: f64,
        pub(crate) hex_out: f64,
        pub(crate) needs_detail: bool,
    }

    let mut order: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut by_tx: HashMap<String, Agg> = HashMap::new();
    for t in &transfers {
        let e = by_tx.entry(t.tx_hash.clone()).or_default();
        if e.ts == 0 {
            e.ts = t.ts;
        }
        e.block = e.block.max(t.block_number);
        let counterparty = if t.to == addr {
            e.hex_in += t.amount;
            &t.from
        } else if t.from == addr {
            e.hex_out += t.amount;
            &t.to
        } else {
            continue;
        };
        // Tier 1: stake ends / burns / mints need no counterparty lookup at all
        if counterparty != addr && counterparty != HEX_CONTRACT && !is_burn_address(counterparty) {
            e.needs_detail = true;
        }
        if seen.insert(t.tx_hash.clone()) {
            order.push(t.tx_hash.clone());
        }
    }
    order.truncate(TX_PAGE_CAP);

    let mut resp = WalletTxResponse {
        address: addr.to_string(),
        transactions: Vec::new(),
        next_cursor,
        pls_price_usd: pls_usd,
    };
    if order.is_empty() {
        return Ok(resp);
    }

    let nets: Vec<f64> = order
        .iter()
        .map(|h| {
            let a = &by_tx[h];
            a.hex_in - a.hex_out
        })
        .collect();

    // Tier 2: one windowed scan resolves most counterparties locally
    let min_block = order
        .iter()
        .map(|h| by_tx[h].block)
        .filter(|b| *b > 0)
        .min()
        .unwrap_or(0);
    let (window, covered, exhausted) = fetch_transfer_window(state, addr, min_block).await;

    let mut others: Vec<Option<OtherSide>> = vec![None; order.len()];
    let mut fixed: Vec<Option<&'static str>> = vec![None; order.len()];
    let mut jobs: Vec<(usize, String, f64)> = Vec::new();
    for (i, h) in order.iter().enumerate() {
        let agg = &by_tx[h];
        if nets[i] == 0.0 {
            continue;
        }
        if !agg.needs_detail {
            fixed[i] = Some(if nets[i] > 0.0 { "received" } else { "sent" });
            continue;
        }
        // Trust the window only strictly above its boundary (a tx at the edge
        // may have its transfers split across pages)
        if exhausted || agg.block > covered {
            others[i] = window
                .get(h)
                .and_then(|l| other_side_from(l, addr, nets[i] >= 0.0));
        } else {
            jobs.push((i, h.clone(), nets[i])); // Tier 3: rare fallback
        }
    }

    let tx_blocks: Vec<u64> = order
        .iter()
        .map(|h| by_tx[h].block)
        .filter(|b| *b > 0)
        .collect();
    let (gas, fallback, block_prices) = tokio::join!(
        fetch_receipt_gas(state, &order),
        async {
            let mut out: Vec<(usize, Option<OtherSide>)> = Vec::new();
            let futs: Vec<_> = jobs
                .into_iter()
                .map(|(i, hash, net)| async move {
                    (i, fetch_tx_other_side(state, &hash, addr, net >= 0.0).await)
                })
                .collect();
            let mut st = stream::iter(futs).buffer_unordered(TX_DETAIL_CONCURRENCY);
            while let Some(r) = st.next().await {
                out.push(r);
            }
            out
        },
        fetch_block_prices(state, &tx_blocks)
    );
    for (i, o) in fallback {
        others[i] = o;
    }

    let entries = state.hex_json.read().await.clone();
    let fallback_price = state.live_data.read().await.price_pulsechain;

    for (i, h) in order.iter().enumerate() {
        let agg = &by_tx[h];
        let net = nets[i];
        if net == 0.0 || !net.is_finite() {
            continue;
        }
        let other = others[i].clone();
        let kind = match fixed[i] {
            Some(k) => k,
            None => match (net > 0.0, other.is_some()) {
                (true, true) => "buy",
                (true, false) => "received",
                (false, true) => "sell",
                (false, false) => "sent",
            },
        };
        let price = {
            let exact = block_prices.get(&agg.block).copied().unwrap_or(0.0);
            if exact > 0.0 {
                exact
            } else {
                let p = hex_price_on_day(&entries, agg.ts);
                if p > 0.0 { p } else { fallback_price }
            }
        };
        let (gas_used, gas_price_wei) = gas.get(h).copied().unwrap_or((0, 0.0));
        let fee_pls = gas_used as f64 * gas_price_wei / 1e18;
        resp.transactions.push(WalletTx {
            tx_hash: h.clone(),
            timestamp: agg.ts,
            kind,
            hex_amount: net.abs(),
            hex_price_usd: price,
            hex_value_usd: net.abs() * price,
            other: other.as_ref().map(|o| o.token.clone()),
            other_amount: other.map(|o| o.amount).unwrap_or(0.0),
            gas_used,
            gas_price_beats: gas_price_wei / 1e9,
            gas_fee_pls: fee_pls,
            gas_fee_usd: fee_pls * pls_usd,
        });
    }
    Ok(resp)
}

// ---------- RAM cache + background updater ----------

pub(crate) async fn tx_cache_get(
    state: &AppState,
    addr: &str,
    cursor: &Option<String>,
) -> Option<Arc<WalletTxResponse>> {
    state
        .tx_history_cache
        .read()
        .await
        .get(addr)
        .and_then(|p| p.get(cursor))
        .cloned()
}

pub(crate) async fn store_tx_page(
    state: &AppState,
    addr: &str,
    cursor: Option<String>,
    resp: Arc<WalletTxResponse>,
) {
    let mut cache = state.tx_history_cache.write().await;
    let entry = cache.entry(addr.to_string()).or_default();
    if cursor.is_none() {
        entry.clear(); // new refresh cycle: drop stale deep pages
    } else if entry.len() >= TX_MAX_DEPTH_PAGES {
        entry.retain(|k, _| k.is_none());
    }
    entry.insert(cursor, resp);
}

pub(crate) async fn prune_tx_cache(state: &AppState, keep: &[String]) {
    let keep: HashSet<&str> = keep.iter().map(|s| s.as_str()).collect();
    state
        .tx_history_cache
        .write()
        .await
        .retain(|a, _| keep.contains(a.as_str()));
}

pub(crate) async fn refresh_tx_histories(
    state: &Arc<AppState>,
    addrs: &[String],
    only_missing: bool,
) {
    let mut fetched = false;
    let mut last_error = String::new();
    for addr in addrs {
        if state.shutdown.is_cancelled() {
            return;
        }
        if only_missing && tx_cache_get(state, addr, &None).await.is_some() {
            continue;
        }
        {
            // Bug fix #6: dedupe against handler-spawned fetches
            let mut inflight = state.tx_history_inflight.lock().await;
            if !inflight.insert(addr.clone()) {
                continue;
            }
        }
        if fetched {
            tokio::select! {
                _ = state.shutdown.cancelled() => { state.tx_history_inflight.lock().await.remove(addr); return; }
                _ = tokio::time::sleep(Duration::from_secs(TX_WALLET_GAP_SECS)) => {}
            }
        }
        fetched = true;
        let res = build_wallet_transactions(state, addr, None).await;
        state.tx_history_inflight.lock().await.remove(addr);
        match res {
            Ok(resp) => {
                store_tx_page(state, addr, None, Arc::new(resp)).await;
            }
            Err(e) => {
                last_error = format!("{addr}: {e}");
                warn!("tx history for {addr}: {e}");
            }
        }
    }
    if fetched {
        let mut s = state.status.write().await;
        s.last_tx_refresh = unix_now();
        s.last_tx_error = last_error;
    }
}

pub(crate) async fn tx_history_updater(state: Arc<AppState>) {
    let mut rx = state.config_tx.subscribe();
    let mut current = parse_addresses(&state.config.read().await.wallet_addresses);
    // Bug fix #5: absolute due time — config events can't starve the hourly refresh
    let mut next_due = tokio::time::Instant::now();
    if !current.is_empty() {
        refresh_tx_histories(&state, &current, false).await;
        next_due = tokio::time::Instant::now() + Duration::from_secs(TX_REFRESH_SECS);
    }
    loop {
        tokio::select! {
            _ = state.shutdown.cancelled() => break,
            _ = tokio::time::sleep_until(next_due) => {}
            r = rx.recv() => { if r.is_err() { continue; } }
        }
        if state.shutdown.is_cancelled() {
            break;
        }
        let addrs = parse_addresses(&state.config.read().await.wallet_addresses);
        prune_tx_cache(&state, &addrs).await;
        if addrs != current {
            current = addrs.clone();
            if !addrs.is_empty() {
                refresh_tx_histories(&state, &addrs, true).await;
            }
        }
        if tokio::time::Instant::now() >= next_due {
            if !current.is_empty() {
                refresh_tx_histories(&state, &current, false).await;
            }
            next_due = tokio::time::Instant::now() + Duration::from_secs(TX_REFRESH_SECS);
        }
    }
}

// ---------- Handler: RAM-only for page 1, lazy+cached deep pages ----------

#[derive(Deserialize)]
pub(crate) struct WalletTxQuery {
    pub(crate) address: String,
    pub(crate) cursor: Option<String>,
}

pub(crate) async fn handle_wallet_transactions(
    State(state): State<Arc<AppState>>,
    Query(q): Query<WalletTxQuery>,
) -> Response {
    let Some(addr) = normalize_address(&q.address) else {
        return (StatusCode::BAD_REQUEST, "invalid wallet address").into_response();
    };
    {
        let cfg = state.config.read().await;
        if !parse_addresses(&cfg.wallet_addresses).contains(&addr) {
            return (
                StatusCode::BAD_REQUEST,
                "address is not in the configured wallet list",
            )
                .into_response();
        }
    }
    if let Some(cached) = tx_cache_get(&state, &addr, &q.cursor).await {
        return Json(cached).into_response();
    }
    if q.cursor.is_none() {
        let mut inflight = state.tx_history_inflight.lock().await;
        if inflight.insert(addr.clone()) {
            let st = state.clone();
            let a = addr.clone();
            tokio::spawn(async move {
                match build_wallet_transactions(&st, &a, None).await {
                    Ok(resp) => store_tx_page(&st, &a, None, Arc::new(resp)).await,
                    Err(e) => warn!("tx history for {a}: {e}"),
                }
                st.tx_history_inflight.lock().await.remove(&a);
            });
        }
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "transaction history is being prepared, please try again in a few seconds",
        )
            .into_response();
    }
    match build_wallet_transactions(&state, &addr, q.cursor.as_deref()).await {
        Ok(resp) => {
            let arc = Arc::new(resp);
            store_tx_page(&state, &addr, q.cursor.clone(), arc.clone()).await;
            Json(arc).into_response()
        }
        Err(e) => {
            warn!("wallet transactions for {addr}: {e}");
            (StatusCode::BAD_GATEWAY, e).into_response()
        }
    }
}
