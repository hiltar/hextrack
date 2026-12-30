'use strict';

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};

// ---------------------------------------------------------------------------
// DOM + formatting helpers
// ---------------------------------------------------------------------------
const $ = id => document.getElementById(id);
const setText = (id, txt) => { const e = $(id); if (e) e.textContent = txt; };

const NF = new Map();
function fmt(n, d = 2) {
  const v = Number(n);
  if (!Number.isFinite(v)) return '0';
  if (!NF.has(d)) {
    NF.set(d, new Intl.NumberFormat(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));
  }
  return NF.get(d).format(v);
}
const usd = (n, d = 2) => `$${fmt(n, d)}`;

function priceFmt(price) {
  const p = Number(price);
  if (!Number.isFinite(p) || p === 0) return '0.00';
  const abs = Math.abs(p);
  if (abs >= 1) return p.toFixed(2);
  if (abs >= 0.01) return p.toFixed(4);
  if (abs >= 0.0001) return p.toFixed(6);
  return p.toFixed(8);
}

function parseDateDDMMYYYY(str) {
  if (typeof str !== 'string') return undefined;
  const t = str.trim();
  if (!/^\d{2}-\d{2}-\d{4}$/.test(t)) return undefined;
  const [d, m, y] = t.split('-').map(Number);
  if (d < 1 || d > 31 || m < 1 || m > 12 || y < 2000 || y > 2100) return undefined;
  const dt = new Date(y, m - 1, d);
  if (isNaN(dt.getTime()) || dt.getDate() !== d || dt.getMonth() !== m - 1) return undefined;
  return dt;
}
const DAY_MS = 86400000;
const utcDay = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;

// ---------------------------------------------------------------------------
// Application state
// ---------------------------------------------------------------------------
const S = {
  cfg: null,
  miners: [],
  hexjson: [],
  live: null,
  status: null,
  totalTShares: 0,
  liquidHEX: 0,
  historicalStartDay: 1256,
  frequency: 1,
  nextRefreshAt: 0,
  loadGen: 0,
  es: null,
  esFails: 0,
  esEverOpen: false,
  pollTimer: null,
  countdownTimer: null,
  saveQueue: null,
  saving: false,
  charts: {},
  txMarkers: [],
  txMarkersFor: '',
  txMarkersLoading: false,
  txMarkersRetryAt: 0,
  portfolioFullRange: null,
  portfolioView: null,
  hexETag: LS.get('hexjson-etag') || '',
  minerSort: LS.get('miner-sort') || 'endDate',
  minerFilter: LS.get('miner-filter') || 'active',
  minersLoading: true,
  historyLoading: true
};
window.HEXJSON_CACHE = S.hexjson;
const RING_C = 2 * Math.PI * 16;

// Live chart state (original model)
let liveChart = null;
let liveCandleSeries = null;
let liveChartType = 'candles';
let liveTimeframeMinutes = 1440;
let liveCandlesAll = [];
let liveLastRendered = [];
let liveChartHasRendered = false;
let liveServerNow = 0;

// ---------------------------------------------------------------------------
// Notifications, dialogs, clipboard
// ---------------------------------------------------------------------------
function showNotification(message, type = 'success') {
  const c = $('notification-container');
  if (!c) return;
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.setAttribute('role', type === 'danger' ? 'alert' : 'status');
  t.setAttribute('aria-live', type === 'danger' ? 'assertive' : 'polite');

  const span = document.createElement('span');
  span.textContent = message;
  const btn = document.createElement('button');
  btn.className = 'toast-close';
  btn.innerHTML = '&times;';
  btn.setAttribute('aria-label', 'Close notification');
  t.append(span, btn);
  c.appendChild(t);

  const remove = () => {
    clearTimeout(t._tid);
    t.style.opacity = '0';
    t.style.transform = 'translateX(100%)';
    setTimeout(() => t.remove(), 260);
  };
  btn.addEventListener('click', remove);
  t.addEventListener('mouseenter', () => clearTimeout(t._tid));
  t.addEventListener('mouseleave', () => { t._tid = setTimeout(remove, 1500); });
  t._tid = setTimeout(remove, 4000);
}

function showConfirmModal(title, message) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'modal';
    const titleId = `dlg-title-${Date.now()}`;
    d.setAttribute('aria-labelledby', titleId);

    const header = document.createElement('header');
    header.className = 'modal-header';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    h3.id = titleId;
    const x = document.createElement('button');
    x.className = 'btn-close';
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', 'Close');
    header.append(h3, x);

    const body = document.createElement('p');
    body.className = 'modal-body';
    body.textContent = message;

    const footer = document.createElement('footer');
    footer.className = 'modal-footer';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-secondary';
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'btn btn-danger';
    ok.textContent = 'Confirm';
    footer.append(cancel, ok);

    d.append(header, body, footer);
    document.body.appendChild(d);

    let done = false;
    const cleanup = result => {
      if (done) return;
      done = true;
      if (d.open) d.close();
      d.remove();
      resolve(result);
    };
    x.addEventListener('click', () => cleanup(false));
    cancel.addEventListener('click', () => cleanup(false));
    ok.addEventListener('click', () => cleanup(true));
    d.addEventListener('cancel', e => { e.preventDefault(); cleanup(false); });

    d.showModal();
    cancel.focus();
  });
}

function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.contentEditable = 'true';
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch {}
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    ok ? resolve() : reject(new Error('Copy failed'));
  });
}

// ---------------------------------------------------------------------------
// History payload (ETag + local cache, surfaces real errors)
// ---------------------------------------------------------------------------
async function fetchHexJson() {
  const headers = {};
  if (S.hexETag) headers['If-None-Match'] = S.hexETag;

  let res = await fetch('/api/hexjson', { headers, cache: 'no-cache' });

  if (res.status === 304) {
    const cached = LS.get('hexjson-cache');
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      } catch {}
      LS.del('hexjson-cache');
      LS.del('hexjson-etag');
      S.hexETag = '';
    }
    res = await fetch('/api/hexjson', { cache: 'no-store' });
  }

  if (!res.ok) throw new Error(`hexjson HTTP ${res.status}`);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Server returned malformed history JSON'); }
  if (!Array.isArray(data)) throw new Error('Unexpected history payload');

  const etag = res.headers.get('ETag') || '';
  if (LS.set('hexjson-cache', text)) {
    etag ? LS.set('hexjson-etag', etag) : LS.del('hexjson-etag');
  }
  S.hexETag = etag;
  return data;
}

// ---------------------------------------------------------------------------
// Connection pill + countdown ring
// ---------------------------------------------------------------------------
function setConnectionStatus(status) {
  const pill = $('connection-status');
  if (pill && pill.dataset.status !== status) pill.dataset.status = status;
  setText('connection-label', status === 'online' ? 'Live' : status === 'offline' ? 'Off' : 'Conn');
  const title = document.querySelector('.ticker-title');
  if (title && title.dataset.status !== status) title.dataset.status = status;
}

function updateCountdown() {
  const total = Math.max(1, S.frequency) * 60000;
  const ms = Math.max(0, S.nextRefreshAt - Date.now());
  const s = Math.floor(ms / 1000);
  setText('countdown', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
  const ring = $('ring-progress');
  if (ring) {
    ring.style.strokeDashoffset = (RING_C * (1 - Math.min(1, ms / total))).toFixed(2);
    ring.classList.toggle('urgent', ms > 0 && ms <= 10000);
  }
}

function startCountdown() {
  if (S.countdownTimer) return;
  S.countdownTimer = setInterval(updateCountdown, 1000);
}

function scheduleFromLive(d) {
  const stamp = Number(d?.updatedAt);
  const base = Number.isFinite(stamp) && stamp > 0 ? stamp * 1000 : Date.now();
  S.nextRefreshAt = base + Math.max(1, S.frequency) * 60000;
  updateCountdown();
}

// ---------------------------------------------------------------------------
// Live data
// ---------------------------------------------------------------------------
function isValidLive(d) {
  return !!d && Number.isFinite(Number(d.price_Pulsechain)) && Number(d.price_Pulsechain) > 0;
}

function applyLive(d) {
  if (!isValidLive(d)) return;
  S.live = d;

  const price = Number(d.price_Pulsechain) || 0;
  setText('price', usd(price, 5));
  setText('tshare-price', usd(Number(d.tsharePrice_Pulsechain) || 0, 2));
  setText('tshare-rate', `${fmt(Math.floor(Number(d.tshareRateHEX_Pulsechain) || 0), 0)} HEX`);
  setText('payout', `${fmt(Number(d.payoutPerTshare_Pulsechain) || 0, 2)} HEX`);
  setText('penalties', `${fmt(Math.floor(Number(d.penaltiesHEX_Pulsechain) || 0), 0)} HEX`);
  setText('beat', fmt(Math.floor(Number(d.beat) || 0), 0));

  const updated = Number(d.updatedAt) || 0;
  if (updated > 0) {
    const age = Math.max(0, Math.floor(Date.now() / 1000) - updated);
    const when = new Date(updated * 1000).toLocaleTimeString();
    const ageTxt = age > 90 ? ` (${Math.round(age / 60)}m ago)` : '';
    setText('last-updated', `Updated ${when}${ageTxt}${d.stale ? ' • stale' : ''}`);
  } else {
    setText('last-updated', `Updated ${new Date().toLocaleTimeString()}`);
  }

  document.title = `HEXTRACK - $${price.toFixed(5)}`;
  scheduleFromLive(d);
  setConnectionStatus(d.stale ? 'connecting' : 'online');
  updateProfileStats();
}

function updateProfileStats() {
  const d = S.live;
  if (!d) return;
  const price = Number(d.price_Pulsechain) || 0;
  const tsharePrice = Number(d.tsharePrice_Pulsechain) || 0;
  const payout = Number(d.payoutPerTshare_Pulsechain) || 0;

  if (d.liquidHEX !== undefined && Number.isFinite(Number(d.liquidHEX))) {
    S.liquidHEX = Number(d.liquidHEX);
    const inp = $('liquid-hex');
    if (inp && document.activeElement !== inp) inp.value = S.liquidHEX;
  }

  setText('total-value', usd(S.totalTShares * tsharePrice, 2));
  setText('total-tshares', fmt(S.totalTShares, 2));
  setText('wallet-hex-value', `${fmt(S.liquidHEX, 0)} HEX`);
  setText('wallet-usd-value', usd(S.liquidHEX * price, 2));

  const iHex = S.totalTShares * payout;
  setText('interest-hex', `${fmt(iHex, 2)} HEX`);
  setText('interest-usd', usd(iHex * price, 2));
}

async function pollLiveOnce() {
  try {
    const r = await fetch('/api/live-data', { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (!isValidLive(data)) throw new Error('invalid live payload');
    applyLive(data);
  } catch (e) {
    console.error('Live data fetch failed', e);
    setConnectionStatus('offline');
  }
}

async function manualRefresh() {
  showNotification('Refreshing live data…', 'info');
  try {
    const r = await fetch('/api/refresh', { method: 'POST' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const data = await r.json();
    if (isValidLive(data)) applyLive(data);
    else await pollLiveOnce();
    if (chartsVisible()) loadLiveChart();
  } catch {
    await pollLiveOnce();
    if (chartsVisible()) loadLiveChart();
  }
}

// ---------------------------------------------------------------------------
// Server-sent events with polling fallback
// ---------------------------------------------------------------------------
function connectEvents() {
  if (!('EventSource' in window)) { startPolling(); return; }
  if (S.es) { try { S.es.close(); } catch {} S.es = null; }
  stopPolling();

  const es = new EventSource('/api/events');
  S.es = es;

  es.onopen = () => {
    const reconnect = S.esEverOpen;
    S.esEverOpen = true;
    S.esFails = 0;
    setConnectionStatus('online');
    if (reconnect) { pollLiveOnce(); refreshMiners(); refreshHistory(); }
  };
  es.onmessage = ev => handleEvent(ev.data);
  ['live', 'chart', 'miners', 'config', 'hexJson', 'status'].forEach(name => {
    es.addEventListener(name, ev => handleEvent(ev.data));
  });
  es.onerror = () => {
    setConnectionStatus('connecting');
    S.esFails += 1;
    if (S.esFails >= 3) {
      try { es.close(); } catch {}
      S.es = null;
      startPolling();
      setTimeout(connectEvents, 60000);
    }
  };
}

function handleEvent(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'live':
      applyLive(msg.data);
      if (chartsVisible()) loadLiveChart();
      break;
    case 'chart':
      if (chartsVisible()) loadLiveChart();
      break;
    case 'miners':
      refreshMiners();
      break;
    case 'config':
      applyConfigToForm(msg.config);
      break;
    case 'hexJson':
      refreshHistory();
      break;
    case 'status':
      S.status = msg.status;
      renderStatus(msg.status);
      break;
  }
}

function startPolling() {
  if (S.pollTimer) return;
  pollLiveOnce();
  S.pollTimer = setInterval(() => {
    pollLiveOnce();
    if (chartsVisible()) loadLiveChart();
  }, Math.max(1, S.frequency) * 60000);
}
function stopPolling() {
  if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
}
function restartPolling() {
  if (S.pollTimer) { stopPolling(); startPolling(); }
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
function applyConfigToForm(cfg) {
  if (!cfg) return;
  const prevWallets = S.cfg?.walletAddresses || '';
  S.cfg = cfg;
  S.frequency = Number(cfg.liveDataFrequency) || 1;
  S.historicalStartDay = Number(cfg.historicalStartDay) || 1256;
  S.liquidHEX = Number(cfg.liquidHEX) || 0;

  const setVal = (id, v) => { const e = $(id); if (e && document.activeElement !== e) e.value = v; };
  setVal('frequency', cfg.liveDataFrequency);
  setVal('liquid-hex', cfg.liquidHEX || '');
  setVal('hist-start-day', cfg.historicalStartDay);
  setVal('wallet-addresses', cfg.walletAddresses || '');

  const range = Number(cfg.liveChartRangeMinutes ?? 10080);
  const candle = Number(cfg.liveChartCandleMinutes ?? 15);
  setVal('live-chart-range-hours', Math.round((range / 60) * 100) / 100);
  setVal('live-chart-candle-minutes', candle);
  const ci = $('live-chart-candle-minutes');
  if (ci) ci.min = String(S.frequency);

  updateWalletAddressesUI(cfg.walletAddresses || '');
  if ((cfg.walletAddresses || '') !== prevWallets) {
    S.txMarkers = [];
    S.txMarkersFor = '';
    S.txMarkersRetryAt = 0;
    if (profileVisible()) renderPortfolioChart();
    loadTxMarkers();
  }
  restartPolling();
  scheduleFromLive(S.live);
}

function readSection(section) {
  const num = (id, fb) => {
    const v = parseFloat($(id)?.value);
    return Number.isFinite(v) ? v : fb;
  };
  switch (section) {
    case 'frequency':
      return { liveDataFrequency: Math.round(num('frequency', 1)) };
    case 'liquid':
      return { liquidHEX: num('liquid-hex', 0) };
    case 'historical':
      return { historicalStartDay: Math.round(num('hist-start-day', 1256)) };
    case 'wallet':
      return { walletAddresses: $('wallet-addresses')?.value || '' };
    case 'chart': {
      const hours = num('live-chart-range-hours', 168);
      const minutes = Math.max(5, Math.round(hours * 60));
      return {
        liveChartRangeMinutes: minutes,
        liveChartCandleMinutes: Math.max(S.frequency, Math.round(num('live-chart-candle-minutes', 15)))
      };
    }
    default:
      return {};
  }
}

function saveConfigSection(section, btn) {
  const patch = readSection(section);
  S.saveQueue = { ...(S.cfg || {}), ...(S.saveQueue || {}), ...patch };
  if (S.saving) return;
  S.saving = true;
  if (btn) btn.disabled = true;

  (async () => {
    let touchedHistory = false;
    try {
      while (S.saveQueue) {
        const payload = S.saveQueue;
        S.saveQueue = null;
        if (payload.historicalStartDay !== undefined) touchedHistory = true;
        const r = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const cfgRes = await fetch('/api/config', { cache: 'no-store' });
        if (cfgRes.ok) applyConfigToForm(await cfgRes.json());
        showNotification('Settings saved', 'success');
      }
      if (touchedHistory) refreshHistory();
      if (chartsVisible()) loadLiveChart();
    } catch (e) {
      console.error('Save failed', e);
      showNotification('Error saving settings', 'danger');
    } finally {
      S.saving = false;
      if (btn) btn.disabled = false;
    }
  })();
}

// ---------------------------------------------------------------------------
// Form validation helpers
// ---------------------------------------------------------------------------
function setFieldError(inputId, message) {
  const input = $(inputId);
  if (!input) return;
  input.classList.toggle('is-invalid', !!message);
  input.classList.toggle('is-valid', !message && input.value !== '');
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  
  let errorEl = input.parentElement?.querySelector('.form-error');
  if (message) {
    if (!errorEl) {
      errorEl = document.createElement('p');
      errorEl.className = 'form-error';
      input.parentElement?.appendChild(errorEl);
    }
    errorEl.textContent = message;
    errorEl.hidden = false;
  } else if (errorEl) {
    errorEl.hidden = true;
  }
}

function clearFieldError(inputId) {
  setFieldError(inputId, '');
}

function validateFrequency() {
  const v = parseInt($('frequency')?.value, 10);
  if (!(v >= 1 && v <= 1440)) {
    setFieldError('frequency', 'Must be between 1 and 1440 minutes');
    return false;
  }
  clearFieldError('frequency');
  return true;
}

function validateLiquidHEX() {
  const v = parseFloat($('liquid-hex')?.value);
  if (isNaN(v) || v < 0) {
    setFieldError('liquid-hex', 'Must be a non-negative number');
    return false;
  }
  clearFieldError('liquid-hex');
  return true;
}

function validateHistoricalStartDay() {
  const v = parseInt($('hist-start-day')?.value, 10);
  if (!(v >= 1)) {
    setFieldError('hist-start-day', 'Must be ≥ 1');
    return false;
  }
  clearFieldError('hist-start-day');
  return true;
}

function validateWalletAddresses() {
  const raw = $('wallet-addresses')?.value || '';
  const list = raw.split(',').map(s => s.trim()).filter(Boolean);
  const bad = list.filter(a => !ADDR_RE.test(a));
  if (bad.length) {
    setFieldError('wallet-addresses', `Invalid address: ${bad[0]}`);
    return false;
  }
  clearFieldError('wallet-addresses');
  return true;
}

function validateLiveChartSettings() {
  const hours = parseFloat($('live-chart-range-hours')?.value);
  if (!(hours > 0)) {
    setFieldError('live-chart-range-hours', 'Must be greater than 0');
    return false;
  }
  clearFieldError('live-chart-range-hours');
  const candle = parseInt($('live-chart-candle-minutes')?.value, 10);
  if (!(candle >= 1)) {
    setFieldError('live-chart-candle-minutes', 'Must be ≥ 1 minute');
    return false;
  }
  clearFieldError('live-chart-candle-minutes');
  return true;
}

function saveFrequency() {
  if (!validateFrequency()) return;
  saveConfigSection('frequency', $('save-frequency-btn'));
}
function saveLiquidHEX() {
  if (!validateLiquidHEX()) return;
  saveConfigSection('liquid', $('save-liquid-btn'));
}
function saveHistoricalStartDay() {
  if (!validateHistoricalStartDay()) return;
  saveConfigSection('historical', $('save-hist-btn'));
}
function saveWalletSettings() {
  if (!validateWalletAddresses()) return;
  saveConfigSection('wallet', $('save-wallet-btn'));
}
function saveLiveChartSettings() {
  if (!validateLiveChartSettings()) return;
  saveConfigSection('chart', $('save-live-chart-settings-btn'));
}
Object.assign(window, {
  saveFrequency, saveLiquidHEX, saveHistoricalStartDay, saveWalletSettings, saveLiveChartSettings
});

// Real-time validation on input
['frequency', 'liquid-hex', 'hist-start-day', 'wallet-addresses', 'live-chart-range-hours', 'live-chart-candle-minutes'].forEach(id => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('input', () => {
    const validators = {
      'frequency': validateFrequency,
      'liquid-hex': validateLiquidHEX,
      'hist-start-day': validateHistoricalStartDay,
      'wallet-addresses': validateWalletAddresses,
      'live-chart-range-hours': validateLiveChartSettings,
      'live-chart-candle-minutes': validateLiveChartSettings
    };
    validators[id]?.();
  });
  el.addEventListener('blur', () => {
    const validators = {
      'frequency': validateFrequency,
      'liquid-hex': validateLiquidHEX,
      'hist-start-day': validateHistoricalStartDay,
      'wallet-addresses': validateWalletAddresses,
      'live-chart-range-hours': validateLiveChartSettings,
      'live-chart-candle-minutes': validateLiveChartSettings
    };
    validators[id]?.();
  });
});

function updateWalletAddressesUI(addressesStr) {
  const c = $('saved-wallet-addresses');
  if (!c) return;
  c.innerHTML = '';
  const seen = new Set();
  String(addressesStr || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(a => ADDR_RE.test(a) && !seen.has(a) && seen.add(a))
    .forEach(addr => {
      const masked = `${addr.slice(0, 6)}…${addr.slice(-4)}`;
      const item = document.createElement('div');
      item.className = 'wallet-address-item';

      const span = document.createElement('span');
      span.className = 'wallet-address-masked';
      span.textContent = masked;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copy-address-btn';
      btn.textContent = 'Copy';
      btn.title = 'Copy full address';
      btn.setAttribute('aria-label', `Copy address ${masked}`);
      btn.addEventListener('click', () => {
        copyToClipboard(addr).then(() => {
          showNotification('Address copied', 'success');
          btn.textContent = 'Copied!';
          btn.classList.add('copied');
          setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
        }).catch(() => showNotification('Failed to copy', 'danger'));
      });

      item.append(span, btn);
      c.appendChild(item);
    });
}

// ---------------------------------------------------------------------------
// Miners
// ---------------------------------------------------------------------------
function minerProgress(m) {
  const s = parseDateDDMMYYYY(m.startDate);
  const e = parseDateDDMMYYYY(m.endDate);
  if (!s || !e) return null;
  const start = utcDay(s), end = utcDay(e), now = Date.now();
  const total = Math.max(1, Math.round((end - start) / DAY_MS));
  const elapsed = Math.max(0, Math.min(total, Math.floor((now - start) / DAY_MS)));
  const left = Math.max(0, Math.ceil((end - now) / DAY_MS));
  const matured = end <= now;
  const maturityDate = new Date(end);
  return { 
    total, elapsed, left, matured, 
    pct: Math.min(100, (elapsed / total) * 100),
    maturityDate,
    startDate: s,
    endDate: e
  };
}

function sortMiners(list) {
  const t = v => parseDateDDMMYYYY(v)?.getTime() ?? 0;
  const sorters = {
    endDate: (a, b) => t(a.endDate) - t(b.endDate) || t(a.startDate) - t(b.startDate),
    startDate: (a, b) => t(a.startDate) - t(b.startDate) || t(a.endDate) - t(b.endDate),
    tShares: (a, b) => (Number(b.tShares) || 0) - (Number(a.tShares) || 0),
    progress: (a, b) => {
      const pa = minerProgress(a), pb = minerProgress(b);
      if (!pa || !pb) return 0;
      return pb.pct - pa.pct;
    }
  };
  return [...list].sort(sorters[S.minerSort] || sorters.endDate);
}

function renderMinerSkeletons(count = 3) {
  const box = $('active-miners');
  if (!box) return;
  box.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const card = document.createElement('div');
    card.className = 'miner-card skeleton-card';
    card.innerHTML = `
      <div class="miner-card-header">
        <div class="miner-dates">
          <div class="skeleton skeleton-text" style="width:60px;height:12px"></div>
          <div class="skeleton skeleton-text" style="width:80px;height:16px;margin-top:4px"></div>
          <div class="skeleton skeleton-text" style="width:60px;height:12px;margin-top:8px"></div>
          <div class="skeleton skeleton-text" style="width:80px;height:16px;margin-top:4px"></div>
        </div>
        <div class="miner-tshares">
          <div class="skeleton skeleton-text" style="width:50px;height:12px"></div>
          <div class="skeleton skeleton-text" style="width:70px;height:20px;margin-top:4px"></div>
        </div>
      </div>
      <div class="miner-progress-container">
        <div class="skeleton skeleton-text" style="width:100%;height:12px;margin-bottom:8px"></div>
        <div class="skeleton skeleton-bar" style="width:100%;height:12px"></div>
      </div>
      <div class="miner-card-footer">
        <div class="skeleton skeleton-text" style="width:60px;height:24px"></div>
      </div>
    `;
    box.appendChild(card);
  }
}

function renderMiners() {
  const active = S.miners.filter(m => m.status !== 'completed');
  const completed = S.miners.filter(m => m.status === 'completed');
  S.totalTShares = active.reduce((a, m) => a + (Number(m.tShares) || 0), 0);
  setText('total-tshares', fmt(S.totalTShares, 2));
  updateProfileStats();

  const box = $('active-miners');
  if (box) {
    if (S.minersLoading) {
      renderMinerSkeletons(3);
      return;
    }
    box.innerHTML = '';
    
    // Filter tabs
    const tabs = document.createElement('div');
    tabs.className = 'miner-filter-tabs';
    const filters = [
      { id: 'active', label: `Active (${active.length})` },
      { id: 'completed', label: `Completed (${completed.length})` },
      { id: 'all', label: `All (${S.miners.length})` }
    ];
    filters.forEach(f => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `miner-filter-tab${S.minerFilter === f.id ? ' active' : ''}`;
      btn.textContent = f.label;
      btn.addEventListener('click', () => {
        S.minerFilter = f.id;
        LS.set('miner-filter', f.id);
        renderMiners();
      });
      tabs.appendChild(btn);
    });
    box.appendChild(tabs);
    
    // Sort control
    const sortRow = document.createElement('div');
    sortRow.className = 'miner-sort-row';
    const sortLabel = document.createElement('label');
    sortLabel.textContent = 'Sort by:';
    sortLabel.className = 'miner-sort-label';
    const sortSelect = document.createElement('select');
    sortSelect.className = 'miner-sort-select';
    [
      { value: 'endDate', label: 'End Date' },
      { value: 'startDate', label: 'Start Date' },
      { value: 'tShares', label: 'T-Shares' },
      { value: 'progress', label: 'Progress' }
    ].forEach(opt => {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = S.minerSort === opt.value;
      sortSelect.appendChild(o);
    });
    sortSelect.addEventListener('change', () => {
      S.minerSort = sortSelect.value;
      LS.set('miner-sort', S.minerSort);
      renderMiners();
    });
    sortRow.append(sortLabel, sortSelect);
    box.appendChild(sortRow);
    
    // Filter miners based on selected filter
    let displayMiners;
    if (S.minerFilter === 'active') displayMiners = active;
    else if (S.minerFilter === 'completed') displayMiners = completed;
    else displayMiners = S.miners;
    
    if (!displayMiners.length) {
      const p = document.createElement('p');
      p.className = 'empty-msg';
      const messages = {
        active: 'No active miners.',
        completed: 'No completed miners.',
        all: 'No miners yet.'
      };
      p.textContent = messages[S.minerFilter] || 'No miners.';
      box.appendChild(p);
    }
    
    sortMiners(displayMiners).forEach(m => {
      const p = minerProgress(m);
      if (!p) return;

      const card = document.createElement('div');
      card.className = `miner-card${p.matured ? ' matured' : ''}${m.status === 'completed' ? ' completed' : ''}`;

      const head = document.createElement('div');
      head.className = 'miner-card-header';

      const dates = document.createElement('div');
      dates.className = 'miner-dates';
      [['Start', m.startDate], ['End', m.endDate]].forEach(([label, value]) => {
        const wrap = document.createElement('div');
        wrap.className = 'miner-date-item';
        const lab = document.createElement('span');
        lab.className = 'miner-date-label';
        lab.textContent = label;
        const val = document.createElement('div');
        val.className = 'miner-date-value';
        val.textContent = value;
        wrap.append(lab, val);
        dates.appendChild(wrap);
      });

      const ts = document.createElement('div');
      ts.className = 'miner-tshares';
      const tl = document.createElement('div');
      tl.className = 'miner-tshares-label';
      tl.textContent = 'T-Shares';
      const tv = document.createElement('div');
      tv.className = 'miner-tshares-value';
      tv.textContent = fmt(Number(m.tShares) || 0, 2);
      ts.append(tl, tv);
      head.append(dates, ts);

      const pc = document.createElement('div');
      pc.className = 'miner-progress-container';
      const info = document.createElement('div');
      info.className = 'miner-progress-info';

      const dl = document.createElement('span');
      dl.className = 'miner-days-left';
      if (p.matured) {
        const strong = document.createElement('strong');
        strong.textContent = 'Matured';
        dl.appendChild(strong);
        const dateSpan = document.createElement('span');
        dateSpan.className = 'miner-maturity-date';
        dateSpan.textContent = ` on ${p.maturityDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
        dl.appendChild(dateSpan);
      } else {
        const strong = document.createElement('strong');
        strong.textContent = String(p.left);
        dl.appendChild(strong);
        dl.appendChild(document.createTextNode(' days remaining'));
        const etaSpan = document.createElement('span');
        etaSpan.className = 'miner-maturity-date';
        etaSpan.textContent = ` · ${p.maturityDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
        dl.appendChild(etaSpan);
      }

      const pct = document.createElement('span');
      pct.className = 'miner-percentage';
      pct.textContent = `${p.pct.toFixed(1)}%`;
      info.append(dl, pct);

      const bar = document.createElement('div');
      bar.className = 'miner-progress-bar';
      const fill = document.createElement('div');
      fill.className = `miner-progress-fill${p.matured ? ' matured' : ''}`;
      fill.style.width = `${p.pct}%`;
      fill.setAttribute('role', 'progressbar');
      fill.setAttribute('aria-valuenow', p.pct.toFixed(0));
      fill.setAttribute('aria-valuemin', '0');
      fill.setAttribute('aria-valuemax', '100');
      fill.setAttribute('aria-label', `Mining progress: ${p.pct.toFixed(1)}% complete`);
      bar.appendChild(fill);
      pc.append(info, bar);

      const foot = document.createElement('div');
      foot.className = 'miner-card-footer';
      const badge = document.createElement('span');
      badge.className = `miner-status-badge ${p.matured ? 'matured' : 'active'}`;
      badge.textContent = m.status === 'completed' ? 'Completed' : p.matured ? 'Matured' : 'Active';
      foot.appendChild(badge);

      if (m.address) {
        const tag = document.createElement('span');
        tag.className = 'miner-source-tag';
        tag.textContent = `${m.address.slice(0, 6)}…${m.address.slice(-4)}`;
        foot.appendChild(tag);
      } else if (p.matured && m.status !== 'completed') {
        const end = document.createElement('button');
        end.type = 'button';
        end.className = 'btn btn-sm btn-danger';
        end.textContent = 'End Miner';
        end.setAttribute('aria-label', `End miner starting on ${m.startDate}`);
        end.addEventListener('click', () => endMiner(m.id));
        foot.appendChild(end);
      }

      card.append(head, pc, foot);
      box.appendChild(card);
    });
  }

  const list = $('existing-miners');
  if (list) {
    list.innerHTML = '';
    if (!S.miners.length) {
      const p = document.createElement('p');
      p.className = 'empty-msg';
      p.textContent = 'No miners yet.';
      list.appendChild(p);
    }
    sortMiners(S.miners).forEach(m => {
      const row = document.createElement('div');
      row.className = 'list-item';
      const span = document.createElement('span');
      const done = m.status === 'completed' ? ' ✓' : '';
      span.textContent = `${m.startDate} – ${m.endDate} • ${fmt(Number(m.tShares) || 0, 2)} T-Shares${done}`;
      row.appendChild(span);
      if (!m.address) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn btn-sm btn-danger';
        del.textContent = 'Delete';
        del.setAttribute('aria-label', `Delete miner starting on ${m.startDate}`);
        del.addEventListener('click', () => deleteMiner(m.id));
        row.appendChild(del);
      }
      list.appendChild(row);
    });
  }
}

async function refreshMiners() {
  const showSkeleton = S.minersLoading && S.miners.length === 0;
  if (showSkeleton) {
    S.minersLoading = true;
    renderMiners();
  }
  try {
    const r = await fetch('/api/miners', { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    S.miners = Array.isArray(m) ? m : [];
    S.minersLoading = false;
    renderMiners();
    if (profileVisible()) renderPortfolioChart();
  } catch (e) {
    console.error('Miners fetch failed', e);
    S.minersLoading = false;
    renderMiners();
  }
}

async function endMiner(id) {
  const minerId = Number(id);
  if (!Number.isFinite(minerId)) return showNotification('Invalid miner ID', 'danger');
  if (!await showConfirmModal('End Miner', 'Have you ended the mining contract and minted HEX?')) return;
  await minerAction('/api/end-miner', minerId, 'Miner ended');
}

async function deleteMiner(id) {
  const minerId = Number(id);
  if (!Number.isFinite(minerId)) return showNotification('Invalid miner ID', 'danger');
  if (!await showConfirmModal('Delete Miner', 'Delete this HEX miner?')) return;
  await minerAction('/api/delete-miner', minerId, 'Miner deleted');
}

async function minerAction(url, id, okMsg) {
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    showNotification(r.ok ? okMsg : 'Action failed', r.ok ? 'success' : 'danger');
    if (r.ok) refreshMiners();
  } catch {
    showNotification('Network error', 'danger');
  }
}
Object.assign(window, { endMiner, deleteMiner });

function submitAddMiner() {
  const sd = $('start-date')?.value || '';
  const ed = $('end-date')?.value || '';
  const ts = parseFloat($('tshares')?.value);
  if (!sd || !ed || !Number.isFinite(ts) || ts <= 0) {
    return showNotification('Fill all fields with valid data', 'danger');
  }
  const s = parseDateDDMMYYYY(sd), e = parseDateDDMMYYYY(ed);
  if (!s || !e) return showNotification('Dates must be DD-MM-YYYY', 'danger');
  if (e < s) return showNotification('End date must be after start date', 'danger');

  const btn = $('add-miner-btn');
  if (btn) btn.disabled = true;
  fetch('/api/add-miner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ startDate: sd, endDate: ed, tShares: ts })
  }).then(r => {
    if (r.ok) {
      showNotification('Miner added', 'success');
      ['start-date', 'end-date', 'tshares'].forEach(id => { const el = $(id); if (el) el.value = ''; });
      refreshMiners();
    } else {
      showNotification(r.status === 409 ? 'That miner already exists' : 'Error adding miner', 'danger');
    }
  }).catch(() => showNotification('Network error', 'danger'))
    .finally(() => { if (btn) btn.disabled = false; });
}
window.submitAddMiner = submitAddMiner;

/* ============================================================
   Transaction History
============================================================ */
function initTransactionHistory() {
  const modal = document.getElementById("tx-history-modal");
  const openBtn = document.getElementById("tx-history-btn");
  if (!modal || !openBtn) return;
  const viewPicker = document.getElementById("tx-view-picker");
  const viewList = document.getElementById("tx-view-list");
  const addressList = document.getElementById("tx-address-list");
  const pickerHint = document.getElementById("tx-picker-hint");
  const txList = document.getElementById("tx-list");
  const loadMoreBtn = document.getElementById("tx-load-more");
  const currentAddrEl = document.getElementById("tx-current-addr");
  const plsPriceEl = document.getElementById("tx-pls-price");
  let currentAddress = null, nextCursor = null, loading = false;
  const usdFmt = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const usdFine = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const KIND_LABEL = { buy: "Buy", sell: "Sell", received: "Received", sent: "Sent" };
  let reqGen = 0, warmRetries = 0;
  const seenHashes = new Set();

  const esc = s => String(s).replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shortAddr = a => (a.length > 16 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a);
  
  const openModal = () => { if (!modal.open) (modal.showModal ? modal.showModal() : modal.setAttribute("open", "")); };
  const closeModal = () => { if (modal.open && modal.close) modal.close(); else modal.removeAttribute("open"); };
  const showView = v => { viewPicker.hidden = v !== "picker"; viewList.hidden = v !== "list"; };

  function open() {
    currentAddress = null; nextCursor = null;
    txList.innerHTML = ""; loadMoreBtn.hidden = true;
    renderAddresses(); showView("picker"); openModal();
  }

  async function renderAddresses() {
    addressList.innerHTML = `<div class="empty-msg">Loading wallet addresses…</div>`;
    let addresses = [];
    try {
      const res = await fetch("/api/config");
      if (res.ok) {
        const cfg = await res.json();
        addresses = (cfg.walletAddresses || "").split(",").map(s => s.trim()).filter(Boolean);
      }
    } catch { }

    if (!addresses.length) {
      pickerHint.hidden = true;
      addressList.innerHTML = `<div class="empty-msg">No wallet addresses configured.<br>
        Add one or more addresses in Settings → Wallet Addresses first.</div>`;
      const settingsTab = [...document.querySelectorAll(".tab-btn")]
        .find(b => b.textContent.trim().toLowerCase() === "settings");
      if (settingsTab) {
        const row = document.createElement("div");
        row.className = "tx-loadmore-row";
        const go = document.createElement("button");
        go.type = "button"; go.className = "btn btn-secondary btn-sm";
        go.textContent = "Open Settings";
        go.addEventListener("click", () => { closeModal(); settingsTab.click(); });
        row.appendChild(go); addressList.appendChild(row);
      }
      return;
    }

    pickerHint.hidden = false;
    addressList.innerHTML = "";
    for (const a of addresses) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "list-item tx-address-item";
      btn.title = a;
      btn.innerHTML = `<span class="mono">${esc(shortAddr(a))}</span>
        <span class="tx-open-hint">View transactions →</span>`;
      btn.addEventListener("click", () => selectAddress(a, null));
      addressList.appendChild(btn);
    }
  }

  async function selectAddress(addr, cursor) {
    const gen = ++reqGen;
    if (!cursor) { seenHashes.clear(); warmRetries = 0; }
    currentAddress = addr;
    showView("list");
    currentAddrEl.textContent = addr;
    if (!cursor) {
      txList.innerHTML = Array.from({ length: 4 },
        () => `<div class="tx-item skeleton tx-skeleton"></div>`).join("");
      loadMoreBtn.hidden = true;
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = "Loading…";
    }
    loading = true;
    try {
      const qs = new URLSearchParams({ address: addr });
      if (cursor) qs.set("cursor", cursor);
      const res = await fetch(`/api/wallet-transactions?${qs}`);
      if (gen !== reqGen || !modal.open) return;           // stale response / closed modal
      if (res.status === 503 && !cursor) {
        if (warmRetries >= 5) throw new Error("history is still being prepared — try again shortly");
        warmRetries++;
        txList.innerHTML = `<div class="empty-msg">History is being prepared… retrying automatically.</div>`;
        loading = false;
        setTimeout(() => { if (modal.open && gen === reqGen) selectAddress(addr, null); }, 4000);
        return;
      }
      if (!res.ok) throw new Error((await res.text()).trim() || `HTTP ${res.status}`);
      const data = await res.json();
      if (gen !== reqGen || !modal.open) return;
      warmRetries = 0;

      plsPriceEl.textContent = data.pls_price_usd > 0 ? `PLS ${usdFine.format(data.pls_price_usd)}` : "";
      nextCursor = data.next_cursor || null;
      if (!cursor) txList.innerHTML = "";
      if (!data.transactions.length && !cursor) {
        txList.innerHTML = `<div class="empty-msg">No HEX transactions found for this wallet.</div>`;
      }
      const frag = document.createDocumentFragment();
      for (const tx of data.transactions) {
        if (seenHashes.has(tx.tx_hash)) continue;
        seenHashes.add(tx.tx_hash);
        frag.appendChild(renderTx(tx));
      }
      txList.appendChild(frag);
      loadMoreBtn.hidden = !nextCursor;
    } catch (err) {
      if (gen !== reqGen) return;
      nextCursor = null; loadMoreBtn.hidden = true;
      const msg = document.createElement("div");
      msg.className = "empty-msg";
      msg.textContent = `Could not load transactions: ${err.message}`;
      if (!cursor) txList.innerHTML = ""; 
      txList.appendChild(msg);
    } finally {
      if (gen !== reqGen) return;
      loading = false; loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = "Load older transactions";
    }
  }

  function renderTx(tx) {
    const el = document.createElement("div");
    el.className = "tx-item";
    const inflow = tx.kind === "buy" || tx.kind === "received";
    const day = hexDayFromUnix(Number(tx.timestamp) || 0);
    const date = new Date(tx.timestamp * 1000)
      .toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) + ` - Day ${day}`;
    const other = tx.other
      ? `<span class="tx-other">for ${num.format(tx.other_amount)} ${esc(tx.other.symbol)}</span>` : "";
    const feePls = tx.gas_fee_pls > 0
      ? `${tx.gas_fee_pls.toLocaleString(undefined, { maximumFractionDigits: 8 })} PLS (${usdFine.format(tx.gas_fee_usd)})`
      : "";
    const gasBits = [
      tx.gas_used > 0 ? `${tx.gas_used.toLocaleString()} gas` : "",
      feePls ? `fee ${feePls}` : "",
    ].filter(Boolean).join(" · ");

    el.innerHTML = `
      <div class="tx-row-main">
        <span class="tx-kind ${tx.kind}">${KIND_LABEL[tx.kind] || tx.kind}</span>
        <span class="tx-date">${esc(date)}</span>
        <span class="tx-usd">${tx.hex_value_usd > 0
          ? `${inflow ? "+" : "−"}${usdFmt.format(tx.hex_value_usd)}` : "—"}</span>
      </div>
      <div class="tx-row-amounts">
        <span class="tx-hex-amount">${inflow ? "+" : "−"} ${num.format(tx.hex_amount)} HEX</span>
        ${other}
      </div>
      <div class="tx-row-meta">
        ${gasBits ? `<span>${gasBits}</span>` : ""}
        <a href="https://scan.pulsechain.com/tx/${esc(tx.tx_hash)}" target="_blank" 
           rel="noopener noreferrer">${esc(tx.tx_hash.slice(0, 10))}…${esc(tx.tx_hash.slice(-6))}</a>
      </div>`;
    return el;
  }

  openBtn.addEventListener("click", open);
  document.getElementById("tx-history-close")?.addEventListener("click", closeModal);
  document.getElementById("tx-history-close-footer")?.addEventListener("click", closeModal);
  document.getElementById("tx-back-btn")?.addEventListener("click", () => showView("picker"));
  loadMoreBtn.addEventListener("click", () => {
    if (nextCursor && currentAddress) selectAddress(currentAddress, nextCursor);
  });
  modal.addEventListener("click", e => { if (e.target === modal) closeModal(); });
}

// ---------------------------------------------------------------------------
// History charts
// ---------------------------------------------------------------------------
const chartsVisible = () => !!$('charts')?.classList.contains('active');
const profileVisible = () => !!$('profile')?.classList.contains('active');

async function refreshHistory() {
  try {
    S.hexjson = await fetchHexJson();
    window.HEXJSON_CACHE = S.hexjson;
    renderVisibleCharts();
  } catch (e) {
    console.error('History load failed', e);
    showNotification('Could not load price history', 'danger');
  }
}

function baseChartOptions() {
  return {
    animation: { duration: 300 },
    responsive: true,
    maintainAspectRatio: false,
    interaction: { intersect: false, mode: 'index' },
    scales: {
      x: {
        ticks: { color: '#9ca3af', maxTicksLimit: 12, font: { size: 11 } },
        grid: { color: 'rgba(55, 65, 81, 0.3)' }
      },
      y: {
        ticks: { color: '#9ca3af', font: { size: 11 } },
        grid: { color: 'rgba(55, 65, 81, 0.3)' }
      }
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: 'rgba(26, 29, 35, 0.95)',
        titleColor: '#e4e6eb',
        bodyColor: '#9ca3af',
        borderColor: '#374151',
        borderWidth: 1,
        padding: 12,
        cornerRadius: 8,
        displayColors: true,
        boxPadding: 4,
        titleFont: { size: 13, weight: '600' },
        bodyFont: { size: 12 }
      }
    }
  };
}

function createGradient(ctx, color, height) {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, color + '40');
  gradient.addColorStop(1, color + '05');
  return gradient;
}

function renderHistoryCharts() {
  if (!window.Chart || !S.hexjson.length) return;
  const sorted = [...S.hexjson].sort((a, b) => a.currentDay - b.currentDay);
  const last = sorted[sorted.length - 1] || {};

  setText('price-value', last.pricePulseX ? usd(last.pricePulseX, 5) : '$0.00000');
  setText('tshare-rate-value', `${fmt(last.tshareRateHEX || 0, 0)} HEX`);
  setText('payout-per-tshare-value', `${fmt(last.payoutPerTshareHEX || 0, 4)} HEX`);
  setText('daily-payout-value', `${fmt(last.dailyPayoutHEX || 0, 0)} HEX`);

  const defs = [
    ['priceChart', 'HEX Price', 'pricePulseX', '#00b7eb'],
    ['tshareRateChart', 'T-Share Rate', 'tshareRateHEX', '#00cc99'],
    ['payoutPerTshareChart', 'Payout Per T-Share', 'payoutPerTshareHEX', '#9966ff'],
    ['dailyPayoutChart', 'Daily Payout', 'dailyPayoutHEX', '#ff6f61']
  ];
  const labels = sorted.map(e => e.currentDay);

  defs.forEach(([id, label, field, color]) => {
    const canvas = $(id);
    if (!canvas) return;
    const values = sorted.map(e => Number(e[field]) || 0);
    const ctx = canvas.getContext('2d');
    const gradient = createGradient(ctx, color, canvas.clientHeight || 300);
    if (S.charts[id]) {
      S.charts[id].data.labels = labels;
      S.charts[id].data.datasets[0].data = values;
      S.charts[id].data.datasets[0].backgroundColor = gradient;
      S.charts[id].update();
    } else {
      S.charts[id] = new Chart(ctx, {
        type: 'line',
        data: {
          labels,
          datasets: [{
            label, data: values,
            borderColor: color,
            backgroundColor: gradient,
            fill: true,
            pointRadius: 0,
            pointHoverRadius: 6,
            pointHoverBackgroundColor: color,
            pointHoverBorderColor: '#fff',
            pointHoverBorderWidth: 2,
            tension: 0.3,
            spanGaps: true,
            borderWidth: 2
          }]
        },
        options: baseChartOptions()
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Portfolio chart transaction markers
// ---------------------------------------------------------------------------
const HEX_DAY_ZERO_UNIX = 1575331200;
const HEX_SECS_PER_DAY = 86400;
const TX_MARKER_MAX_PAGES = 10;
const TX_MARKER_RETRY_MS = 30000;
const TX_MARKER_KINDS = ['received', 'sent', 'buy', 'sell'];
const TX_MARKER_STYLE = {
  received: { label: 'Received', color: '#00b7eb', pointStyle: 'triangle' },
  buy: { label: 'Buy', color: '#22c55e', pointStyle: 'triangle' },
  sent: { label: 'Sent', color: '#f59e0b', pointStyle: 'circle' },
  sell: { label: 'Sell', color: '#ef4444', pointStyle: 'circle' }
};

const hexDayFromUnix = ts => Math.max(0, Math.floor((ts - HEX_DAY_ZERO_UNIX) / HEX_SECS_PER_DAY));
const hexDayDate = day => new Date((HEX_DAY_ZERO_UNIX + day * HEX_SECS_PER_DAY) * 1000);

function configuredWalletAddresses() {
  return String(S.cfg?.walletAddresses || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(a => ADDR_RE.test(a));
}

async function loadTxMarkers() {
  const addresses = configuredWalletAddresses();
  const sig = addresses.join(',');
  if (S.txMarkersLoading || sig === S.txMarkersFor || Date.now() < S.txMarkersRetryAt) return;
  if (!addresses.length) {
    S.txMarkers = [];
    S.txMarkersFor = sig;
    if (profileVisible()) renderPortfolioChart();
    return;
  }
  S.txMarkersLoading = true;
  const seen = new Set();
  const markers = [];
  const render = () => { if (profileVisible()) renderPortfolioChart(); };
  try {
    for (const addr of addresses) {
      let cursor = null;
      for (let page = 0; page < TX_MARKER_MAX_PAGES; page++) {
        const qs = new URLSearchParams({ address: addr });
        if (cursor) qs.set('cursor', cursor);
        let res;
        try {
          res = await fetch(`/api/wallet-transactions?${qs}`);
        } catch {
          break;
        }
        if (res.status === 503) {
          S.txMarkersRetryAt = Date.now() + TX_MARKER_RETRY_MS;
          S.txMarkersFor = '';
          S.txMarkers = markers;
          setTimeout(() => { if (profileVisible()) loadTxMarkers(); }, TX_MARKER_RETRY_MS + 500);
          return;
        }
        if (!res.ok) break;
        const data = await res.json();
        for (const tx of data.transactions || []) {
          if (!tx || seen.has(tx.tx_hash)) continue;
          seen.add(tx.tx_hash);
          if (!TX_MARKER_KINDS.includes(tx.kind) || !(Number(tx.hex_amount) > 0)) continue;
          markers.push({
            day: hexDayFromUnix(Number(tx.timestamp) || 0),
            kind: tx.kind,
            hexAmount: Number(tx.hex_amount) || 0,
            hexValueUsd: Number(tx.hex_value_usd) || 0,
            timestamp: Number(tx.timestamp) || 0
          });
        }
        render();
        cursor = data.next_cursor || null;
        if (!cursor) break;
      }
    }
    markers.sort((a, b) => a.timestamp - b.timestamp);
    S.txMarkers = markers;
    S.txMarkersFor = sig;
  } finally {
    S.txMarkersLoading = false;
    render();
  }
}

const PORTFOLIO_MIN_VISIBLE_DAYS = 1;

function clampPortfolioView(view, full) {
  const fullSpan = full.max - full.min;
  const span = Math.min(fullSpan, Math.max(PORTFOLIO_MIN_VISIBLE_DAYS, view.max - view.min));
  const min = Math.min(Math.max(view.min, full.min), full.max - span);
  return { min, max: min + span };
}

function updatePortfolioZoomControls(view, full) {
  const isFull = view.min === full.min && view.max === full.max;
  const status = $('portfolio-zoom-status');
  if (status) status.textContent = isFull ? 'Full history' : `Days ${Math.round(view.min)}–${Math.round(view.max)}`;

  const zoomIn = $('portfolio-zoom-in');
  const zoomOut = $('portfolio-zoom-out');
  const reset = $('portfolio-zoom-reset');
  if (zoomIn) zoomIn.disabled = full.max - full.min <= PORTFOLIO_MIN_VISIBLE_DAYS
    || view.max - view.min <= PORTFOLIO_MIN_VISIBLE_DAYS;
  if (zoomOut) zoomOut.disabled = isFull;
  if (reset) reset.disabled = isFull;
}

function applyPortfolioView(view) {
  const chart = S.charts.historicalValueChart;
  const full = S.portfolioFullRange;
  if (!chart || !full) return;
  const clamped = clampPortfolioView(view, full);
  S.portfolioView = clamped;
  chart.options.scales.x.min = clamped.min;
  chart.options.scales.x.max = clamped.max;
  chart.update('none');
  updatePortfolioZoomControls(clamped, full);
}

function resetPortfolioZoom() {
  if (S.portfolioFullRange) applyPortfolioView(S.portfolioFullRange);
}

function zoomPortfolioChart(factor, anchorDay) {
  const full = S.portfolioFullRange;
  const current = S.portfolioView;
  if (!full || !current || !Number.isFinite(factor) || factor <= 0) return;
  const fullSpan = full.max - full.min;
  if (fullSpan <= PORTFOLIO_MIN_VISIBLE_DAYS) return;

  const currentSpan = current.max - current.min;
  const targetSpan = Math.min(fullSpan, Math.max(PORTFOLIO_MIN_VISIBLE_DAYS, currentSpan * factor));
  const anchor = Number.isFinite(anchorDay)
    ? Math.min(Math.max(anchorDay, current.min), current.max)
    : (current.min + current.max) / 2;
  const anchorRatio = (anchor - current.min) / currentSpan;
  let min = anchor - targetSpan * anchorRatio;
  let max = min + targetSpan;
  if (min < full.min) { min = full.min; max = min + targetSpan; }
  if (max > full.max) { max = full.max; min = max - targetSpan; }
  applyPortfolioView({ min, max });
}

function initPortfolioChartControls() {
  const canvas = $('historicalValueChart');
  if (!canvas || canvas.dataset.portfolioZoomBound) return;
  canvas.dataset.portfolioZoomBound = 'true';
  let drag = null;

  canvas.addEventListener('wheel', event => {
    const chart = S.charts.historicalValueChart;
    const full = S.portfolioFullRange;
    const current = S.portfolioView;
    if (!chart || !full || !current || !event.deltaY) return;
    const zoomingIn = event.deltaY < 0;
    const isFull = current.min === full.min && current.max === full.max;
    const isMinZoom = current.max - current.min <= PORTFOLIO_MIN_VISIBLE_DAYS;
    if ((zoomingIn && isMinZoom) || (!zoomingIn && isFull)) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const anchor = chart.scales.x.getValueForPixel(event.clientX - rect.left);
    zoomPortfolioChart(zoomingIn ? 0.5 : 2, anchor);
  }, { passive: false });

  canvas.addEventListener('pointerdown', event => {
    const chart = S.charts.historicalValueChart;
    if (event.button !== 0 || !chart || !S.portfolioView || !S.portfolioFullRange) return;
    const width = chart.chartArea?.width || canvas.clientWidth;
    if (!width) return;
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      width,
      view: { ...S.portfolioView }
    };
    canvas.classList.add('is-panning');
    try { canvas.setPointerCapture(event.pointerId); } catch {}
  });

  canvas.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId || !S.portfolioFullRange) return;
    if (event.cancelable) event.preventDefault();
    const full = S.portfolioFullRange;
    const span = drag.view.max - drag.view.min;
    const delta = -(event.clientX - drag.startX) * span / drag.width;
    let min = drag.view.min + delta;
    let max = drag.view.max + delta;
    if (min < full.min) { min = full.min; max = min + span; }
    if (max > full.max) { max = full.max; min = max - span; }
    applyPortfolioView({ min, max });
  });

  const stopDrag = event => {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const pointerId = drag.pointerId;
    drag = null;
    canvas.classList.remove('is-panning');
    if (canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
  };
  canvas.addEventListener('pointerup', stopDrag);
  canvas.addEventListener('pointercancel', stopDrag);
  canvas.addEventListener('lostpointercapture', stopDrag);
}

function buildPortfolioDatasets(rows) {
  const valueByDay = new Map(rows.map(r => [r.day, r.value]));
  const days = rows.map(r => r.day);
  const valueAtDay = day => {
    if (valueByDay.has(day)) return valueByDay.get(day);
    let lo = 0, hi = days.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (days[mid] <= day) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans >= 0 ? rows[ans].value : undefined;
  };
  const firstDay = days[0];
  const lastDay = days[days.length - 1];
  const visible = S.txMarkers.filter(m => m.day >= firstDay && m.day <= lastDay);
  const datasets = [{
    label: 'Portfolio Value',
    data: rows.map(r => ({ x: r.day, y: r.value })),
    borderColor: '#00b7eb',
    backgroundColor: 'rgba(0,183,235,0.15)',
    borderWidth: 3,
    tension: 0.25,
    fill: true,
    pointRadius: 0,
    pointHoverRadius: 5,
    pointStyle: 'line',
    spanGaps: true
  }];
  for (const kind of TX_MARKER_KINDS) {
    const style = TX_MARKER_STYLE[kind];
    const points = visible
      .filter(m => m.kind === kind)
      .map(m => ({ x: m.day, y: valueAtDay(m.day), marker: m }));
    if (!points.length) continue;
    datasets.push({
      type: 'scatter',
      label: style.label,
      data: points,
      backgroundColor: style.color,
      borderColor: '#ffffff',
      borderWidth: 2,
      pointRadius: 7,
      pointHoverRadius: 9,
      pointStyle: style.pointStyle
    });
  }
  return datasets;
}

function renderPortfolioChart() {
  if (!window.Chart || !S.hexjson.length) return;
  const rows = [...S.hexjson]
    .sort((a, b) => a.currentDay - b.currentDay)
    .filter(e => e.currentDay >= S.historicalStartDay)
    .map(e => ({
      day: e.currentDay,
      value: S.totalTShares * ((Number(e.tshareRateHEX) || 0) * (Number(e.pricePulseX) || 0))
        + S.liquidHEX * (Number(e.pricePulseX) || 0)
    }));
  if (!rows.length) return;

  const start = rows[0].value;
  const curr = rows[rows.length - 1].value;
  const ath = rows.reduce((a, r) => Math.max(a, r.value), 0);
  const growth = curr - start;
  const pct = start > 0 ? (growth / start) * 100 : 0;
  const col = growth >= 0 ? 'var(--success)' : 'var(--danger)';

  setText('hist-start-day-label', String(S.historicalStartDay));
  setText('hist-start-value', usd(start, 0));
  setText('hist-current-value', usd(curr, 0));
  setText('hist-ath', usd(ath, 0));
  const g = $('hist-growth');
  if (g) { g.textContent = `${growth >= 0 ? '+' : ''}${usd(growth, 0)}`; g.style.color = col; }
  const p = $('hist-growth-pct');
  if (p) { p.textContent = `${growth >= 0 ? '+' : ''}${fmt(pct, 2)}%`; p.style.color = col; }

  const canvas = $('historicalValueChart');
  if (!canvas) return;
  const datasets = buildPortfolioDatasets(rows);
  const fullRange = {
    min: rows[0].day,
    max: Math.max(rows[rows.length - 1].day, rows[0].day + 1)
  };
  const previousFullRange = S.portfolioFullRange;
  const previousView = S.portfolioView;
  const wasFullRange = previousView && previousFullRange
    && previousView.min === previousFullRange.min
    && previousView.max === previousFullRange.max;
  const view = previousView && !wasFullRange
    ? clampPortfolioView(previousView, fullRange)
    : fullRange;
  S.portfolioFullRange = fullRange;
  S.portfolioView = view;

  if (S.charts.historicalValueChart) {
    const c = S.charts.historicalValueChart;
    c.options.scales.x.min = view.min;
    c.options.scales.x.max = view.max;
    c.data.datasets = datasets;
    c.update('none');
  } else {
    const o = baseChartOptions();
    o.scales.x.type = 'linear';
    o.scales.x.min = view.min;
    o.scales.x.max = view.max;
    o.scales.x.ticks.precision = 0;
    o.scales.x.ticks.callback = v => String(Math.round(v));
    o.scales.x.title = { display: true, text: 'Day', color: '#9ca3af' };
    o.scales.y.title = { display: true, text: 'Portfolio Value', color: '#9ca3af' };
    o.scales.y.ticks.callback = v => usd(v, 0);
    o.interaction = { mode: 'nearest', intersect: false };
    o.plugins.legend = {
      display: true,
      labels: { color: '#9ca3af', usePointStyle: true, boxWidth: 8, boxHeight: 8 }
    };
    o.plugins.tooltip.filter = item => item.dataset.type !== 'scatter';
    o.plugins.tooltip.callbacks = {
      title: items => {
        const item = items[0];
        if (!item) return '';
        const day = Math.round(item.parsed.x);
        const date = hexDayDate(day).toLocaleDateString(undefined, { dateStyle: 'medium' });
        return `Day ${day} · ${date}`;
      },
      label: ctx => {
        const day = Math.round(ctx.parsed.x);
        const lines = [`Portfolio Value: ${usd(ctx.parsed.y, 0)}`];
        for (const m of S.txMarkers) {
          if (m.day !== day) continue;
          const style = TX_MARKER_STYLE[m.kind];
          const inflow = m.kind === 'received' || m.kind === 'buy';
          const usdPart = m.hexValueUsd > 0 ? ` (${usd(m.hexValueUsd, 2)})` : '';
          lines.push(`${style.label}: ${inflow ? '+' : '−'}${fmt(m.hexAmount, 2)} HEX${usdPart}`);
        }
        return lines;
      }
    };
    S.charts.historicalValueChart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: { datasets },
      options: o
    });
  }
  updatePortfolioZoomControls(view, fullRange);
}

function renderVisibleCharts() {
  if (chartsVisible()) renderHistoryCharts();
  if (profileVisible()) renderPortfolioChart();
  requestAnimationFrame(() => {
    Object.values(S.charts).forEach(c => { if (c && typeof c.resize === 'function') c.resize(); });
  });
}

// ---------------------------------------------------------------------------
// LIVE CHART
// ---------------------------------------------------------------------------
function initLiveChart() {
  const el = $('live-chart-container');
  if (!el || typeof LightweightCharts === 'undefined') return;
  if (liveChart) return;
  liveChart = LightweightCharts.createChart(el, {
    autoSize: true,
    layout: {
      background: { color: '#1a1d23' },
      textColor: '#e4e6eb',
      fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      fontSize: 12
    },
    grid: { 
      vertLines: { color: 'rgba(55, 65, 81, 0.3)' },
      horzLines: { color: 'rgba(55, 65, 81, 0.3)' }
    },
    timeScale: { 
      timeVisible: true, 
      secondsVisible: false,
      borderColor: '#374151'
    },
    rightPriceScale: { 
      borderColor: '#374151',
      scaleMargins: { top: 0.1, bottom: 0.1 }
    },
    crosshair: { 
      mode: LightweightCharts.CrosshairMode.Normal,
      vertLine: { color: '#00b7eb', width: 1, style: 2 },
      horzLine: { color: '#00b7eb', width: 1, style: 2 }
    }
  });
  createLiveSeries();
  subscribeLiveChartCrosshair();
}

function addLiveSeriesCompat(kind, opts) {
  if (typeof liveChart.addSeries === 'function') {
    const map = {
      candlestick: LightweightCharts.CandlestickSeries,
      line: LightweightCharts.LineSeries,
      area: LightweightCharts.AreaSeries
    };
    if (map[kind]) {
      try { return liveChart.addSeries(map[kind], opts); } catch (e) {}
    }
  }
  if (kind === 'candlestick' && typeof liveChart.addCandlestickSeries === 'function') return liveChart.addCandlestickSeries(opts);
  if (kind === 'line' && typeof liveChart.addLineSeries === 'function') return liveChart.addLineSeries(opts);
  if (kind === 'area' && typeof liveChart.addAreaSeries === 'function') return liveChart.addAreaSeries(opts);
  console.error('Unsupported Lightweight Charts series type:', kind);
  return null;
}

function createLiveSeries() {
  if (!liveChart) return;
  if (liveCandleSeries) {
    try { liveChart.removeSeries(liveCandleSeries); } catch (e) {}
    liveCandleSeries = null;
  }
  const priceFormat = { type: 'custom', minMove: 0.00000001, formatter: priceFmt };
  if (liveChartType === 'line') {
    liveCandleSeries = addLiveSeriesCompat('line', {
      color: '#00b7eb', lineWidth: 2, priceFormat, crosshairMarkerVisible: true,
      lineStyle: 0
    });
  } else if (liveChartType === 'area') {
    liveCandleSeries = addLiveSeriesCompat('area', {
      lineColor: '#00b7eb', 
      topColor: 'rgba(0, 183, 235, 0.28)',
      bottomColor: 'rgba(0, 183, 235, 0.02)',
      lineWidth: 2, 
      priceFormat,
      lineStyle: 0,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4
    });
  } else {
    liveCandleSeries = addLiveSeriesCompat('candlestick', {
      upColor: '#22c55e', downColor: '#ef4444', borderVisible: false,
      wickUpColor: '#22c55e', wickDownColor: '#ef4444', priceFormat,
      priceLineColor: '#00b7eb'
    });
  }
}

async function loadLiveChart() {
  if (!liveCandleSeries) return;
  try {
    const res = await fetch('/api/live-chart', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    liveServerNow = Number(data.now) || Math.floor(Date.now() / 1000);
    liveCandlesAll = (data.candles || []).map(c => ({
      time: c.t, open: c.o, high: c.h, low: c.l, close: c.c
    }));
    const fit = !liveChartHasRendered;
    liveChartHasRendered = true;
    renderLiveChartView({ fit });
  } catch (err) {
    console.error('Failed to load live chart', err);
  }
}

function filterCandlesByTimeframe(candles) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const ref = liveServerNow || Math.floor(Date.now() / 1000);
  const cutoff = ref - liveTimeframeMinutes * 60;
  return candles.filter(c => c.time >= cutoff);
}

function candleEquals(a, b) {
  return a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close;
}

function canIncrementalUpdate(next, prev) {
  if (!prev || prev.length === 0 || next.length === 0) return false;
  if (next.length === prev.length) {
    for (let i = 0; i < prev.length - 1; i++) if (!candleEquals(next[i], prev[i])) return false;
    return true;
  }
  if (next.length === prev.length + 1) {
    for (let i = 0; i < prev.length; i++) if (!candleEquals(next[i], prev[i])) return false;
    return true;
  }
  return false;
}

function mapCandleForType(c) {
  if (liveChartType === 'candles') {
    return { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close };
  }
  return { time: c.time, value: c.close };
}

function renderLiveChartView({ fit = false } = {}) {
  if (!liveCandleSeries || !liveChart) return;
  const visible = filterCandlesByTimeframe(liveCandlesAll);
  updateLiveStats(visible);
  setLegendToLatest(visible);

  if (!fit && visible.length && canIncrementalUpdate(visible, liveLastRendered)) {
    liveCandleSeries.update(mapCandleForType(visible[visible.length - 1]));
  } else {
    const prevRange = fit ? null : liveChart.timeScale().getVisibleLogicalRange();
    liveCandleSeries.setData(visible.map(mapCandleForType));
    if (fit) {
      liveChart.timeScale().fitContent();
    } else if (prevRange) {
      try { liveChart.timeScale().setVisibleLogicalRange(prevRange); } catch (e) {}
    }
  }
  liveLastRendered = visible;
}

function switchChartType(type) {
  if (!type || type === liveChartType) return;
  liveChartType = type;
  document.querySelectorAll('.chart-type-btn').forEach(b => b.classList.toggle('active', b.dataset.type === type));
  if (!liveChart) return;
  createLiveSeries();
  liveLastRendered = [];
  renderLiveChartView({ fit: false });
}

function setTimeframe(minutes) {
  if (!minutes || minutes === liveTimeframeMinutes) return;
  liveTimeframeMinutes = minutes;
  document.querySelectorAll('.timeframe-btn').forEach(b => {
    b.classList.toggle('active', Number(b.dataset.minutes) === minutes);
  });
  liveLastRendered = [];
  renderLiveChartView({ fit: true });
}

function updateLiveStats(visible) {
  const priceEl = $('lc-stat-price');
  if (!priceEl) return;
  const changeEl = $('lc-stat-change');
  if (!visible || visible.length === 0) {
    ['lc-stat-price', 'lc-stat-change', 'lc-stat-high', 'lc-stat-low'].forEach(id => setText(id, '–'));
    changeEl?.classList.remove('up', 'down');
    return;
  }
  const first = visible[0];
  const last = visible[visible.length - 1];
  const price = last.close;
  const chg = first.open > 0 ? ((price - first.open) / first.open) * 100 : 0;
  let high = -Infinity, low = Infinity;
  for (const c of visible) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
  }
  setText('lc-stat-price', priceFmt(price));
  setText('lc-stat-change', `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`);
  setText('lc-stat-high', priceFmt(high));
  setText('lc-stat-low', priceFmt(low));
  if (changeEl) {
    changeEl.classList.toggle('up', chg >= 0);
    changeEl.classList.toggle('down', chg < 0);
  }
}

function formatLegendTime(time) {
  const d = new Date(time * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === new Date().toDateString()) return `${hh}:${mm}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${hh}:${mm}`;
}

function renderLegend(legend, d, time) {
  let html = `<span class="lcl-time">${formatLegendTime(time)}</span>`;
  if (liveChartType === 'candles' && typeof d.open === 'number') {
    const o = d.open, h = d.high, l = d.low, c = d.close;
    const chg = o !== 0 ? ((c - o) / o) * 100 : 0;
    const cls = chg >= 0 ? 'up' : 'down';
    html += `<span class="lcl-item"><b>O</b>${priceFmt(o)}</span>`
      + `<span class="lcl-item"><b>H</b>${priceFmt(h)}</span>`
      + `<span class="lcl-item"><b>L</b>${priceFmt(l)}</span>`
      + `<span class="lcl-item"><b>C</b>${priceFmt(c)}</span>`
      + `<span class="lcl-item lcl-change ${cls}">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>`;
  } else {
    const v = typeof d.value === 'number' ? d.value : d.close;
    html += `<span class="lcl-item">${priceFmt(v)}</span>`;
  }
  legend.innerHTML = html;
}

function setLegendToLatest(visible) {
  const legend = $('live-chart-legend');
  if (!legend) return;
  if (!visible || visible.length === 0) {
    legend.innerHTML = '<span class="lcl-time">Waiting for data…</span>';
    return;
  }
  const last = visible[visible.length - 1];
  const d = liveChartType === 'candles' ? last : { value: last.close };
  renderLegend(legend, d, last.time);
}

function subscribeLiveChartCrosshair() {
  if (!liveChart) return;
  liveChart.subscribeCrosshairMove(param => {
    const legend = $('live-chart-legend');
    if (!legend) return;
    if (!param || !param.time || !param.seriesData || param.seriesData.size === 0) {
      setLegendToLatest(liveLastRendered);
      return;
    }
    const d = param.seriesData.get(liveCandleSeries);
    if (!d) { setLegendToLatest(liveLastRendered); return; }
    renderLegend(legend, d, param.time);
  });
}
Object.assign(window, { switchChartType, setTimeframe });

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------
function formatUptime(secs) {
  const s = Math.max(0, Math.floor(Number(secs) || 0));
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m ? `${h}h ${m}m` : `${h}h`;
  }
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  return h ? `${d}d ${h}h` : `${d}d`;
}

function renderStatus(s) {
  const el = $('status-panel');
  if (!el || !s) return;
  const parts = [
    `v${s.version || '—'}`,
    `uptime ${formatUptime(s.uptime_secs)}`,
    `${String(s.active_rpc || '—').replace(/^https?:\/\//, '')}`,
    `day ${Math.floor(Number(s.hex_day_today) || 0)}`,
    `tx ${s.tx_history_wallets ?? 0} wallets`,
    `miners ${s.miners_active ?? 0}/${s.miners_completed ?? 0}`
  ];
  if (s.backfill?.running) {
    parts.push(`backfill ${s.backfill.phase} ${s.backfill.done}/${s.backfill.total}`);
  }
  el.textContent = parts.join(' • ');
}

async function loadStatus() {
  try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    if (!r.ok) return;
    S.status = await r.json();
    renderStatus(S.status);
  } catch {}
}

// ---------------------------------------------------------------------------
// Datepickers
// ---------------------------------------------------------------------------
let datepickersReady = false;
function initAirDatepickers() {
  if (datepickersReady || typeof AirDatepicker === 'undefined') return;
  const sEl = $('start-date');
  const eEl = $('end-date');
  if (!sEl || !eEl) return;

  const localeEn = {
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    daysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    daysMin: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    today: 'Today', clear: 'Clear', dateFormat: 'dd-MM-yyyy', firstDay: 1
  };
  const common = {
    locale: localeEn,
    dateFormat: 'dd-MM-yyyy',
    autoClose: true,
    classes: 'air-datepicker-dark',
    onSelect: ({ datepicker }) => {
      datepicker.$el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  const endPicker = new AirDatepicker(eEl, { ...common });
  const startPicker = new AirDatepicker(sEl, {
    ...common,
    minDate: new Date(2019, 11, 2),
    maxDate: new Date(),
    onSelect: (args) => {
      common.onSelect(args);
      const date = args.date;
      if (date instanceof Date && !isNaN(date)) {
        endPicker.update({ minDate: date });
        const current = parseDateDDMMYYYY(eEl.value);
        if (current && current < date) endPicker.clear();
      }
    }
  });

  const existing = parseDateDDMMYYYY(sEl.value);
  if (existing) endPicker.update({ minDate: existing });

  datepickersReady = true;
  window._datepickers = { startPicker, endPicker };
}

// ---------------------------------------------------------------------------
// Initial load
// ---------------------------------------------------------------------------
async function initialLoad() {
  const gen = ++S.loadGen;
  const results = await Promise.allSettled([
    fetchHexJson(),
    fetch('/api/miners', { cache: 'no-store' }).then(r => r.ok ? r.json() : Promise.reject(new Error('miners'))),
    fetch('/api/config', { cache: 'no-store' }).then(r => r.ok ? r.json() : Promise.reject(new Error('config'))),
    fetch('/api/live-data', { cache: 'no-store' }).then(r => r.ok ? r.json() : Promise.reject(new Error('live')))
  ]);
  if (gen !== S.loadGen) return;

  const [hist, miners, cfg, live] = results;

  if (hist.status === 'fulfilled') {
    S.hexjson = hist.value;
    window.HEXJSON_CACHE = S.hexjson;
  } else {
    console.error(hist.reason);
    showNotification('Could not load price history', 'danger');
  }

  if (miners.status === 'fulfilled' && Array.isArray(miners.value)) {
    S.miners = miners.value;
    S.minersLoading = false;
  } else {
    S.minersLoading = false;
    showNotification('Could not load miners', 'danger');
  }

  if (cfg.status === 'fulfilled') {
    applyConfigToForm(cfg.value);
  } else {
    S.frequency = 1;
    showNotification('Could not load settings', 'danger');
  }

  renderMiners();
  if (live.status === 'fulfilled' && isValidLive(live.value)) applyLive(live.value);

  startCountdown();
  scheduleFromLive(S.live);
  connectEvents();
  renderVisibleCharts();
  if (chartsVisible()) { initLiveChart(); loadLiveChart(); }
  loadStatus();
  initAirDatepickers();
}
window.initialLoad = initialLoad;

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  const tbtn = $('ticker-toggle');
  const wrap = $('live-ticker-wrap');
  if (tbtn && wrap) {
    const collapsed = LS.get('hex-ticker-collapsed') === '1';
    wrap.classList.toggle('collapsed', collapsed);
    tbtn.setAttribute('aria-expanded', String(!collapsed));
    tbtn.addEventListener('click', () => {
      const nowCollapsed = wrap.classList.toggle('collapsed');
      tbtn.setAttribute('aria-expanded', String(!nowCollapsed));
      LS.set('hex-ticker-collapsed', nowCollapsed ? '1' : '0');
    });
  }

  // Tabs
  const tabButtons = [...document.querySelectorAll('.tab-btn')];
  const tabPanels = [...document.querySelectorAll('.tab-content')];

  function activateTab(btn) {
    tabButtons.forEach(b => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
      b.setAttribute('tabindex', '-1');
    });
    tabPanels.forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    btn.setAttribute('tabindex', '0');

    const panel = $(btn.dataset.tab);
    if (panel) panel.classList.add('active');

    if (btn.dataset.tab === 'charts') {
      renderHistoryCharts();
      initLiveChart();
      loadLiveChart();
    } else if (btn.dataset.tab === 'profile') {
      renderPortfolioChart();
      loadTxMarkers();
    } else if (btn.dataset.tab === 'settings') {
      loadStatus();
    }
    requestAnimationFrame(() => {
      Object.values(S.charts).forEach(c => { if (c && typeof c.resize === 'function') c.resize(); });
    });
  }

  tabButtons.forEach((btn, index) => {
    btn.addEventListener('click', () => activateTab(btn));
    btn.addEventListener('keydown', e => {
      let next = index;
      if (e.key === 'ArrowRight') next = (index + 1) % tabButtons.length;
      else if (e.key === 'ArrowLeft') next = (index - 1 + tabButtons.length) % tabButtons.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabButtons.length - 1;
      else return;
      e.preventDefault();
      tabButtons[next].focus();
      activateTab(tabButtons[next]);
    });
  });

  const bind = (id, fn) => {
    const b = $(id);
    if (b && !b.hasAttribute('onclick')) b.addEventListener('click', fn);
  };
  bind('add-miner-btn', submitAddMiner);
  bind('save-frequency-btn', saveFrequency);
  bind('save-liquid-btn', saveLiquidHEX);
  bind('save-hist-btn', saveHistoricalStartDay);
  bind('save-wallet-btn', saveWalletSettings);
  bind('save-live-chart-settings-btn', saveLiveChartSettings);
  bind('portfolio-zoom-in', () => zoomPortfolioChart(0.5));
  bind('portfolio-zoom-out', () => zoomPortfolioChart(2));
  bind('portfolio-zoom-reset', resetPortfolioZoom);
  initPortfolioChartControls();

  document.querySelectorAll('.modal-close-btn, .btn-close').forEach(btn => {
    btn.addEventListener('click', () => btn.closest('dialog')?.close());
  });
  document.querySelectorAll('.chart-type-btn').forEach(btn => {
    btn.addEventListener('click', () => switchChartType(btn.dataset.type));
  });
  document.querySelectorAll('.timeframe-btn').forEach(btn => {
    btn.addEventListener('click', () => setTimeframe(Number(btn.dataset.minutes)));
  });

  // Refresh ring
  const timer = document.querySelector('.refresh-timer');
  if (timer) {
    if (timer.tagName !== 'BUTTON') {
      timer.setAttribute('role', 'button');
      timer.tabIndex = 0;
    } else {
      timer.type = 'button';
    }
    timer.title = 'Refresh live data';
    timer.setAttribute('aria-label', 'Refresh live data now');
    timer.addEventListener('click', manualRefresh);
    timer.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); manualRefresh(); }
    });
  }
  const cd = $('countdown');
  if (cd) cd.setAttribute('aria-live', 'off');

  // Datepickers
  initAirDatepickers();
  if (!datepickersReady) {
    const iv = setInterval(() => {
      initAirDatepickers();
      if (datepickersReady) clearInterval(iv);
    }, 150);
    setTimeout(() => clearInterval(iv), 30000);
  }

  initTransactionHistory();

  window.addEventListener('beforeunload', () => { try { S.es?.close(); } catch {} });

  initialLoad();
});
