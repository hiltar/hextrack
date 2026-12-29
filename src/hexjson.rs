use crate::app::*;
use crate::rpc::*;
use crate::tasks::status_snapshot;
use crate::types::*;
use futures_util::stream::{self, StreamExt};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tracing::{error, info, warn};
pub(crate) fn repair_historical_values(entries: &mut [HexJsonEntry]) {
    entries.sort_by_key(|e| e.current_day);
    let (mut lt, mut lp) = (0.0, 0.0);
    for e in entries.iter_mut() {
        if e.tshare_rate_hex > 0.0 && e.tshare_rate_hex.is_finite() {
            lt = e.tshare_rate_hex;
        } else {
            e.tshare_rate_hex = lt;
        }
        if e.price_pulse_x > 0.0 && e.price_pulse_x.is_finite() {
            lp = e.price_pulse_x;
        } else {
            e.price_pulse_x = lp;
        }
    }
    let (mut nt, mut np) = (0.0, 0.0);
    for e in entries.iter_mut().rev() {
        if e.tshare_rate_hex > 0.0 {
            nt = e.tshare_rate_hex;
        } else if nt > 0.0 {
            e.tshare_rate_hex = nt;
        }
        if e.price_pulse_x > 0.0 {
            np = e.price_pulse_x;
        } else if np > 0.0 {
            e.price_pulse_x = np;
        }
    }
}
pub(crate) async fn publish_hexjson(state: &Arc<AppState>, mut data: Vec<HexJsonEntry>) {
    repair_historical_values(&mut data);
    let arc: Arc<[HexJsonEntry]> = Arc::from(data);
    let v = state.hex_json_version.fetch_add(1, Ordering::Relaxed) + 1;
    let len = arc.len();
    persist_hexjson(&state.persister, v, &arc);
    *state.hex_json.write().await = arc;
    state.emit(AppEvent::HexJson { version: v, len });
}

pub(crate) async fn catch_up_hexjson(state: &Arc<AppState>) -> bool {
    let g = match globals_cached(state).await {
        Ok(g) => g,
        Err(e) => {
            warn!("catch-up: globals() failed: {e}");
            return false;
        }
    };
    let last_final = last_finalized_day(&g);
    let start = state.config.read().await.historical_start_day;
    if last_final < start {
        return true;
    }

    let existing: Vec<HexJsonEntry> = state.hex_json.read().await.to_vec();
    let mut by_day: HashMap<u64, HexJsonEntry> =
        existing.into_iter().map(|e| (e.current_day, e)).collect();
    let all: Vec<u64> = (start..=last_final).collect();
    let need_payout: Vec<u64> = all
        .iter()
        .copied()
        .filter(|d| by_day.get(d).map(|e| !e.has_payout()).unwrap_or(true))
        .collect();
    let need_market: Vec<u64> = all
        .iter()
        .copied()
        .filter(|d| by_day.get(d).map(|e| !e.has_market()).unwrap_or(true))
        .collect();
    if need_payout.is_empty() && need_market.is_empty() {
        return true;
    }

    let total = need_payout.len() + need_market.len();
    {
        let mut s = state.status.write().await;
        s.backfill = BackfillStatus {
            running: true,
            phase: "payouts".into(),
            total,
            done: 0,
        };
    }
    state.emit(AppEvent::Status {
        status: status_snapshot(state).await,
    });
    info!(
        "Catch-up: {} payout days, {} market days (start {start}, last finalized {last_final})",
        need_payout.len(),
        need_market.len()
    );

    let mut done = 0usize;
    let mut errors = 0u32;
    for chunk in need_payout.chunks(MAX_CALLS_PER_REQ) {
        if state.shutdown.is_cancelled() {
            break;
        }
        let calls: Vec<Call> = chunk.iter().map(|d| daily_call(*d)).collect();
        match eth_calls(state, None, &calls).await {
            Ok(res) => {
                for (day, r) in chunk.iter().zip(res) {
                    let Some(hexs) = r else { continue };
                    let Ok((payout, shares)) = decode_daily(&hexs) else {
                        continue;
                    };
                    if payout <= 0.0 || shares <= 0.0 {
                        continue;
                    }
                    let e = by_day.entry(*day).or_insert(HexJsonEntry {
                        current_day: *day,
                        ..Default::default()
                    });
                    e.daily_payout_hex = payout / HEARTS_PER_HEX;
                    e.payout_per_tshare_hex = calc_payout_per_tshare(payout, shares);
                }
                errors = 0;
            }
            Err(e) => {
                errors += 1;
                warn!("payout chunk failed: {e}");
                if errors >= 5 {
                    break;
                }
            }
        }
        let prev_done = done;
        done += chunk.len();
        update_backfill(state, "payouts", total, done).await;
        if done / BACKFILL_PUBLISH_INTERVAL > prev_done / BACKFILL_PUBLISH_INTERVAL {
            publish_hexjson(state, by_day.values().cloned().collect()).await;
        }
    }
    publish_hexjson(state, by_day.values().cloned().collect()).await;

    if !need_market.is_empty() && !state.shutdown.is_cancelled() {
        match BlockFinder::new(state).await {
            Err(e) => warn!("catch-up: BlockFinder init failed: {e}"),
            Ok(finder) => {
                let hint_b = Arc::new(AtomicU64::new(finder.latest_block));
                let hint_t = Arc::new(AtomicU64::new(finder.latest_ts));
                let live_price = state.live_data.read().await.price_pulsechain;
                let mut results = stream::iter(need_market.clone())
                    .map(|day| {
                        let (hb, ht) = (hint_b.clone(), hint_t.clone());
                        async move {
                            let mut target = BlockFinder::target_ts(day);
                            for attempt in 0..2 {
                                let hint = (hb.load(Ordering::Relaxed), ht.load(Ordering::Relaxed));
                                let block = match finder.find(state, target, hint).await {
                                    Ok(b) => b,
                                    Err(e) => {
                                        if attempt == 1 {
                                            return (day, Err(e));
                                        }
                                        target += 3600;
                                        continue;
                                    }
                                };
                                let r = match eth_calls(
                                    state,
                                    Some(block),
                                    &[globals_call(), reserves_call()],
                                )
                                .await
                                {
                                    Ok(r) => r,
                                    Err(e) => {
                                        if attempt == 1 {
                                            return (day, Err(e));
                                        }
                                        target += 3600;
                                        continue;
                                    }
                                };
                                let gg = r[0].as_deref().and_then(|s| decode_globals(s).ok());
                                if gg.map(|x| x.day_count > day).unwrap_or(false) || attempt == 1 {
                                    let rate = gg.map(|x| x.tshare_rate).unwrap_or(0.0);
                                    let price = r[1]
                                        .as_deref()
                                        .and_then(|s| {
                                            decode_price(
                                                s,
                                                state.hex_is_token0.load(Ordering::Relaxed),
                                            )
                                            .ok()
                                        })
                                        .unwrap_or(0.0);
                                    hb.fetch_max(block, Ordering::Relaxed);
                                    if let Ok(ts) = block_ts(state, block).await {
                                        ht.fetch_max(ts, Ordering::Relaxed);
                                    }
                                    return (day, Ok((rate, price)));
                                }
                                target += 3600;
                            }
                            (day, Err("unsettled".to_string()))
                        }
                    })
                    .buffer_unordered(BACKFILL_CONCURRENCY);
                let mut consec = 0u32;
                while let Some((day, outcome)) = results.next().await {
                    done += 1;
                    match outcome {
                        Ok((rate, mut price)) => {
                            consec = 0;
                            if price <= 0.0 && day == last_final && live_price > 0.0 {
                                price = live_price;
                            }
                            let e = by_day.entry(day).or_insert(HexJsonEntry {
                                current_day: day,
                                ..Default::default()
                            });
                            if rate > 0.0 {
                                e.tshare_rate_hex = rate;
                            }
                            if price > 0.0 {
                                e.price_pulse_x = price;
                            }
                        }
                        Err(e) => {
                            consec += 1;
                            if consec <= 3 || consec % 20 == 0 {
                                warn!("market day {day}: {e}");
                            }
                            if consec >= 50 {
                                error!("catch-up aborted: 50 consecutive errors");
                                break;
                            }
                        }
                    }
                    update_backfill(state, "market", total, done).await;
                    if done % BACKFILL_PUBLISH_INTERVAL == 0 {
                        publish_hexjson(state, by_day.values().cloned().collect()).await;
                    }
                }
            }
        }
    }
    publish_hexjson(state, by_day.values().cloned().collect()).await;
    {
        let mut s = state.status.write().await;
        s.backfill = BackfillStatus::default();
        s.last_daily_record = unix_now();
    }
    state.emit(AppEvent::Status {
        status: status_snapshot(state).await,
    });
    info!("Catch-up complete: {} entries", by_day.len());
    errors == 0
}
pub(crate) async fn update_backfill(state: &Arc<AppState>, phase: &str, total: usize, done: usize) {
    {
        let mut s = state.status.write().await;
        s.backfill = BackfillStatus {
            running: true,
            phase: phase.into(),
            total,
            done,
        };
    }
    if done % 100 == 0 {
        info!("catch-up [{phase}] {done}/{total}");
    }
}
