'use strict';

/* ============================================================
   HEXTRACK — Web Components
   Reusable custom elements for the dashboard UI
   ============================================================ */

// ---------------------------------------------------------------------------
// Base helpers
// ---------------------------------------------------------------------------
// Shared CSS custom properties are inherited through shadow DOM boundaries.
const BASE_STYLES = `
  :host {
    --bg: #080b12;
    --surface: #111824;
    --surface-hover: #172131;
    --surface-strong: #202c3f;
    --text: #e7edf7;
    --text-muted: #929fb3;
    --text-strong: #f8fafc;
    --primary: #22d3ee;
    --primary-hover: #67e8f9;
    --primary-contrast: #06202a;
    --secondary: #a78bfa;
    --success: #34d399;
    --success-text: #6ee7b7;
    --warning: #fbbf24;
    --warning-text: #fcd34d;
    --danger: #fb7185;
    --danger-text: #fda4af;
    --border: rgba(148, 163, 184, 0.16);
    --border-strong: rgba(148, 163, 184, 0.32);
    --radius-sm: 10px;
    --radius: 16px;
    --radius-lg: 24px;
    --radius-pill: 999px;
    --font: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    --display-font: "Chakra Petch", Inter, ui-sans-serif, system-ui, sans-serif;
    --mono-font: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    display: block;
    color: var(--text);
    font-family: var(--font);
    box-sizing: border-box;
  }
  *, *::before, *::after { box-sizing: border-box; }
  button, input, select, textarea { font: inherit; }
  button { cursor: pointer; }
  [hidden] { display: none !important; }
`;

const COMPONENT_STYLES = `
  .card, .panel, .chart-card {
    position: relative;
    background: linear-gradient(145deg, rgba(23, 33, 49, 0.78), rgba(17, 24, 36, 0.96));
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  }
  .card { overflow: hidden; }
  .card:hover { border-color: var(--card-accent, var(--border-strong)); }
  .card::before {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    height: 1px;
    background: linear-gradient(90deg, transparent, var(--card-accent, var(--primary)), transparent);
    content: "";
    opacity: 0.7;
  }
  .card.cyan { --card-accent: #22d3ee; }
  .card.violet { --card-accent: #a78bfa; }
  .card.blue { --card-accent: #60a5fa; }
  .card.green { --card-accent: #34d399; }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
  .stat-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    flex: none;
    color: var(--card-accent, var(--primary));
    background: rgba(148, 163, 184, 0.08);
    border: 1px solid var(--border);
    border-radius: 11px;
  }
  .stat-icon svg { width: 18px; height: 18px; }
  .label, .tshares-label, .date-label {
    color: var(--text-muted);
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .value, .tshares-value {
    color: var(--text-strong);
    font-family: var(--display-font);
    font-variant-numeric: tabular-nums;
  }
  .value { font-size: 1.55rem; font-weight: 600; line-height: 1.15; }
  .subvalue { color: var(--text-muted); font-size: 0.78rem; }
  .title {
    margin-bottom: 0.35rem;
    padding-bottom: 0;
    color: var(--text-strong);
    font-family: var(--display-font);
    font-size: 1.15rem;
    font-weight: 600;
    border-bottom: 0;
  }
  .description { margin-top: 0.35rem; margin-bottom: 1rem; color: var(--text-muted); font-size: 0.82rem; }
  .item {
    background: transparent;
    border: 0;
    border-radius: 10px;
    transition: background-color 0.2s ease;
  }
  .item:hover { background: rgba(148, 163, 184, 0.07); }
  .item .label { font-size: 0.65rem; letter-spacing: 0.06em; }
  .item .value { font-size: 0.88rem; font-weight: 600; }
  .toast {
    border-radius: 14px;
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.24);
  }
  .toast.success { color: #d1fae5; background: #103c31; border-color: rgba(52, 211, 153, 0.4); }
  .toast.danger { color: #ffe4e6; background: #4c1d2a; border-color: rgba(251, 113, 133, 0.4); }
  .toast.info { color: #cffafe; background: #123b4a; border-color: rgba(34, 211, 238, 0.4); }
  .close, .close-btn {
    color: currentColor;
    background: transparent;
    border: 0;
    border-radius: 9px;
  }
  .close:hover, .close-btn:hover { background: rgba(255, 255, 255, 0.1); }
  .status-badge { letter-spacing: 0.06em; }
  .status-badge.active { color: var(--primary); background: rgba(34, 211, 238, 0.1); border-color: rgba(34, 211, 238, 0.25); }
  .status-badge.matured { color: var(--success-text); background: rgba(52, 211, 153, 0.1); border-color: rgba(52, 211, 153, 0.25); }
  .status-badge.completed { color: var(--text-muted); background: rgba(148, 163, 184, 0.1); border-color: var(--border); }
  .source-tag { color: var(--text-muted); border-color: var(--border-strong); }
  .btn {
    min-height: 38px;
    padding: 0.45rem 0.75rem;
    border-radius: 10px;
    font-size: 0.75rem;
  }
  .btn-danger { color: #fff1f2; background: #e11d48; }
  .btn-danger:hover { background: #be123c; }
  .skeleton { background: linear-gradient(90deg, var(--surface-hover) 25%, var(--surface-strong) 50%, var(--surface-hover) 75%); background-size: 200% 100%; }
  .container { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; margin-bottom: 1rem; }
  .tabs { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0; }
  .tab {
    min-height: 36px;
    padding: 0.4rem 0.75rem;
    color: var(--text-muted);
    background: rgba(8, 11, 18, 0.28);
    border: 1px solid var(--border);
    border-radius: 10px;
    font-size: 0.75rem;
    font-weight: 700;
  }
  .tab:hover { color: var(--text-strong); border-color: var(--border-strong); }
  .tab.active { color: var(--primary-contrast); background: var(--primary); border-color: var(--primary); }
  .sort-row { justify-content: flex-start; margin-left: auto; }
  .sort-label { color: var(--text-muted); font-size: 0.75rem; }
  .sort-select {
    min-height: 36px;
    padding: 0.35rem 0.6rem;
    color: var(--text);
    background: rgba(8, 11, 18, 0.42);
    border: 1px solid var(--border);
    border-radius: 10px;
    font-size: 0.75rem;
  }
  .sort-select:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(34, 211, 238, 0.16); }
  .backdrop { background: rgba(3, 6, 12, 0.76); backdrop-filter: blur(8px); }
  .modal {
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.42);
  }
  .header { border-bottom: 1px solid var(--border); }
  .body { color: var(--text); }
  .footer { background: rgba(8, 11, 18, 0.28); border-top: 1px solid var(--border); }
  ::slotted(*) { box-sizing: border-box; }
  @media (max-width: 640px) {
    .container { align-items: flex-start; flex-direction: column; }
    .sort-row { margin-left: 0; }
  }
`;

// ---------------------------------------------------------------------------
// <stat-card> — Profile statistic card
// Usage: <stat-card label="T-Shares Value" value="$1,234.56"></stat-card>
// ---------------------------------------------------------------------------
const STAT_ICONS = {
  coins: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"></circle><path d="M12 7v10M15 9.5c-.7-1-1.8-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 2 3 2 3 .8 3 2-1.3 2-3 2c-1.2 0-2.3-.5-3-1.5"></path></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6.5h14a2 2 0 0 1 2 2v10H4a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2h12"></path><path d="M15 11h5v4h-5a2 2 0 0 1 0-4Z"></path></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5 9-5Z"></path><path d="m3 12 9 5 9-5M3 16l9 5 9-5"></path></svg>',
  trend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 6-6 4 4 8-8"></path><path d="M15 7h6v6"></path></svg>'
};

class StatCard extends HTMLElement {
  static get observedAttributes() { return ['label', 'value', 'subvalue', 'icon', 'tone']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const label = this.getAttribute('label') || '';
    const value = this.getAttribute('value') || '';
    const subvalue = this.getAttribute('subvalue') || '';
    const requestedTone = this.getAttribute('tone');
    const tone = ['cyan', 'violet', 'blue', 'green'].includes(requestedTone) ? requestedTone : 'cyan';
    const icon = STAT_ICONS[this.getAttribute('icon')] || STAT_ICONS.coins;

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .card {
          background: var(--surface-hover);
          padding: 1rem 1.1rem;
          border-radius: var(--radius);
          border: 1px solid var(--border);
          border-top: 3px solid var(--primary);
          display: flex;
          flex-direction: column;
          gap: 0.3rem;
          min-width: 0;
          min-height: 96px;
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .card:hover { border-color: var(--primary); box-shadow: 0 2px 8px rgba(0,0,0,0.28); }
        .label {
          font-size: 0.7rem;
          color: var(--text-muted);
          text-transform: uppercase;
          letter-spacing: 0.5px;
          font-weight: 600;
          overflow-wrap: anywhere;
        }
        .value {
          font-size: 1.35rem;
          font-weight: 700;
          line-height: 1.2;
          font-variant-numeric: tabular-nums;
          overflow-wrap: anywhere;
          color: var(--text-strong);
        }
        .subvalue {
          font-size: 0.85rem;
          color: var(--text-muted);
          min-height: 1.2em;
        }
      `}${COMPONENT_STYLES}</style>
      <div class="card ${tone}" part="card">
        <div class="card-head">
          <span class="label">${label}</span>
          <span class="stat-icon" aria-hidden="true">${icon}</span>
        </div>
        <span class="value">${value}</span>
        <span class="subvalue">${subvalue || '&nbsp;'}</span>
      </div>
    `;
  }
}
customElements.define('stat-card', StatCard);

// ---------------------------------------------------------------------------
// <ticker-item> — Live data ticker item
// Usage: <ticker-item label="HEX Price" value="$0.00116"></ticker-item>
// ---------------------------------------------------------------------------
class TickerItem extends HTMLElement {
  static get observedAttributes() { return ['label', 'value', 'id']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const label = this.getAttribute('label') || '';
    const value = this.getAttribute('value') || '';

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .item {
          background: var(--surface-hover);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 0.35rem 0.65rem;
          display: flex;
          flex-direction: column;
          gap: 0.15rem;
          flex: none;
          min-width: 0;
          transition: border-color 0.2s, background-color 0.2s;
        }
        .item:hover { border-color: var(--primary); }
        .label {
          font-size: 0.75rem;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.4px;
          color: var(--text-muted);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .value {
          font-size: 0.9rem;
          font-weight: 700;
          color: var(--text);
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: 100%;
        }
      `}${COMPONENT_STYLES}</style>
      <div class="item" part="item">
        <span class="label">${label}</span>
        <span class="value" id="ticker-value">${value}</span>
      </div>
    `;
  }

  setValue(v) {
    this.setAttribute('value', v);
  }
}
customElements.define('ticker-item', TickerItem);

// ---------------------------------------------------------------------------
// <toast-message> — Toast notification
// Usage: <toast-message type="success">Settings saved</toast-message>
// ---------------------------------------------------------------------------
class ToastMessage extends HTMLElement {
  static get observedAttributes() { return ['type']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._removeTimer = null;
  }

  connectedCallback() {
    this.render();
    this._removeTimer = setTimeout(() => this.dismiss(), 4000);
  }

  disconnectedCallback() {
    if (this._removeTimer) clearTimeout(this._removeTimer);
  }

  attributeChangedCallback() { if (this.isConnected) this.render(); }

  render() {
    const type = this.getAttribute('type') || 'success';
    const message = this.textContent || '';

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .toast {
          pointer-events: auto;
          padding: 0.75rem 1rem;
          border-radius: var(--radius);
          font-size: 0.9rem;
          box-shadow: 0 6px 16px rgba(0,0,0,0.4);
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 0.75rem;
          border: 1px solid transparent;
          animation: slideIn 0.3s ease;
          max-width: 360px;
        }
        .toast.success { background: #14532d; color: #dcfce7; border-color: rgba(34,197,94,0.45); }
        .toast.danger { background: #450a0a; color: #fecaca; border-color: rgba(239,68,68,0.45); }
        .toast.info { background: #082f49; color: #bae6fd; border-color: rgba(0,183,235,0.4); }
        .close {
          background: none;
          border: none;
          color: currentColor;
          opacity: 0.8;
          cursor: pointer;
          font-size: 1rem;
          padding: 0.25rem;
          border-radius: 4px;
          min-width: 32px;
          min-height: 32px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .close:hover { opacity: 1; background: rgba(255,255,255,0.08); }
        @keyframes slideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
      `}${COMPONENT_STYLES}</style>
      <div class="toast ${type}" part="toast" role="${type === 'danger' ? 'alert' : 'status'}">
        <span>${message}</span>
        <button class="close" aria-label="Close notification">&times;</button>
      </div>
    `;

    this.shadowRoot.querySelector('.close').addEventListener('click', () => this.dismiss());
  }

  dismiss() {
    if (this._removeTimer) clearTimeout(this._removeTimer);
    this.style.opacity = '0';
    this.style.transform = 'translateX(100%)';
    this.style.transition = 'opacity 0.26s, transform 0.26s';
    setTimeout(() => this.remove(), 260);
  }
}
customElements.define('toast-message', ToastMessage);

// ---------------------------------------------------------------------------
// <miner-card> — Compact single-row miner with maturity progress
// Usage: <miner-card></miner-card> then set .miner = {...} and .progress = {...}
// ---------------------------------------------------------------------------
class MinerCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._miner = null;
    this._progress = null;
  }

  set miner(m) {
    this._miner = m;
    this.render();
  }
  get miner() { return this._miner; }

  set progress(p) {
    this._progress = p;
    this.render();
  }

  connectedCallback() {
    if (this._miner) this.render();
  }

  render() {
    const m = this._miner;
    const p = this._progress;
    if (!m || !p) return;

    const matured = p.matured;
    const completed = m.status === 'completed';
    const rowClass = `miner-row${matured ? ' matured' : ''}${completed ? ' completed' : ''}`;

    const statusLabel = completed ? 'Completed' : matured ? 'Matured' : 'Active';
    const statusClass = completed ? 'completed' : matured ? 'matured' : 'active';

    const formatDate = d => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

    const addressTag = m.address
      ? `<span class="source-tag">${m.address.slice(0, 6)}…${m.address.slice(-4)}</span>`
      : '';

    const actionButton = (!m.address && matured && !completed)
      ? `<button class="btn btn-danger btn-sm" id="end-btn" aria-label="End miner starting on ${m.startDate}">End Miner</button>`
      : '';

    const tShares = Number(m.tShares || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .miner-row {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 0.5rem 1.25rem;
          padding: 0.65rem 1rem;
          margin-bottom: 0.5rem;
          background: var(--surface-hover);
          border: 1px solid var(--border);
          border-radius: var(--radius-sm);
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .miner-row:hover { border-color: var(--primary); box-shadow: 0 2px 8px rgba(0,0,0,0.28); }
        .miner-row.matured { border-color: rgba(34,197,94,0.3); }
        .miner-row.completed { opacity: 0.75; }
        .status-badge {
          display: inline-flex;
          align-items: center;
          gap: 0.4rem;
          padding: 0.25rem 0.6rem;
          border-radius: var(--radius-pill);
          font-size: 0.7rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          white-space: nowrap;
        }
        .status-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
        .status-badge.active { background: rgba(0,183,235,0.14); color: var(--primary); border: 1px solid rgba(0,183,235,0.25); }
        .status-badge.matured { background: rgba(34,197,94,0.14); color: var(--success-text); border: 1px solid rgba(34,197,94,0.25); }
        .status-badge.completed { background: rgba(156,163,175,0.14); color: var(--text-muted); border: 1px solid rgba(156,163,175,0.25); }
        .period { display: inline-flex; align-items: center; gap: 0.45rem; white-space: nowrap; }
        .date { font-size: 0.85rem; font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
        .arrow { color: var(--text-muted); font-size: 0.85rem; }
        .tshares { display: inline-flex; align-items: baseline; gap: 0.35rem; white-space: nowrap; }
        .tshares-value {
          font-family: var(--display-font);
          font-size: 1.05rem;
          font-weight: 700;
          color: var(--primary);
          font-variant-numeric: tabular-nums;
        }
        .tshares-unit { font-size: 0.75rem; color: var(--text-muted); }
        .progress { display: inline-flex; align-items: center; gap: 0.75rem; flex: 1 1 220px; min-width: 180px; }
        .progress-bar {
          flex: 1;
          height: 6px;
          background: rgba(8, 11, 18, 0.6);
          border-radius: var(--radius-pill);
          overflow: hidden;
        }
        .progress-fill {
          display: block;
          height: 100%;
          background: linear-gradient(90deg, rgba(0,183,235,0.55), var(--primary));
          border-radius: var(--radius-pill);
          transition: width 0.5s ease;
        }
        .progress-fill.matured { background: linear-gradient(90deg, #22c55e, #16a34a); }
        .progress-meta { display: inline-flex; align-items: baseline; gap: 0.5rem; white-space: nowrap; }
        .percentage { font-size: 0.85rem; font-weight: 700; color: var(--primary); font-variant-numeric: tabular-nums; }
        .days-left { font-size: 0.75rem; color: var(--text-muted); }
        .miner-row.matured .percentage, .miner-row.matured .days-left { color: var(--success-text); }
        .wallet { display: inline-flex; }
        .wallet:empty { display: none; }
        .source-tag {
          font-family: var(--mono-font);
          font-size: 0.75rem;
          color: var(--text-muted);
          padding: 0.25rem 0.55rem;
          border: 1px dashed var(--border);
          border-radius: var(--radius-pill);
          white-space: nowrap;
        }
        .actions { display: inline-flex; margin-left: auto; }
        .actions:empty { display: none; }
        .btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0.35rem 0.7rem;
          min-height: 32px;
          border: 1px solid transparent;
          border-radius: var(--radius-sm);
          font-weight: 600;
          font-size: 0.8rem;
          cursor: pointer;
        }
        .btn-danger { background: #b91c1c; color: #fff; }
        .btn-danger:hover { background: #991b1b; }
      `}${COMPONENT_STYLES}</style>
      <div class="${rowClass}" part="card">
        <span class="status-badge ${statusClass}"><span class="status-dot"></span>${statusLabel}</span>
        <span class="period">
          <span class="date">${formatDate(p.startDate)}</span>
          <span class="arrow" aria-hidden="true">→</span>
          <span class="date">${formatDate(p.endDate)}</span>
        </span>
        <span class="tshares">
          <span class="tshares-value">${tShares}</span>
          <span class="tshares-unit">T-Shares</span>
        </span>
        <span class="progress">
          <span class="progress-bar" role="progressbar" aria-valuenow="${p.pct.toFixed(0)}" aria-valuemin="0" aria-valuemax="100" aria-label="Mining progress: ${p.pct.toFixed(1)}% complete">
            <span class="progress-fill${matured ? ' matured' : ''}" style="width: ${p.pct}%"></span>
          </span>
          <span class="progress-meta">
            <span class="percentage">${p.pct.toFixed(1)}%</span>
            <span class="days-left">${completed ? 'Completed' : matured ? 'Matured' : `${p.left}d left`}</span>
          </span>
        </span>
        <span class="wallet">${addressTag}</span>
        <span class="actions">${actionButton}</span>
      </div>
    `;

    const endBtn = this.shadowRoot.getElementById('end-btn');
    if (endBtn) {
      endBtn.addEventListener('click', () => {
        this.dispatchEvent(new CustomEvent('end-miner', { detail: { id: m.id }, bubbles: true }));
      });
    }
  }
}
customElements.define('miner-card', MinerCard);

// ---------------------------------------------------------------------------
// <skeleton-card> — Loading placeholder matching the compact miner row
// ---------------------------------------------------------------------------
class SkeletonCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }

  render() {
    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .miner-row {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 0.5rem 1.25rem;
          padding: 0.65rem 1rem;
          margin-bottom: 0.5rem;
          background: var(--surface-hover);
          border: 1px solid var(--border);
          border-radius: var(--radius-sm);
          pointer-events: none;
        }
        .skeleton {
          background: linear-gradient(90deg, var(--surface-hover) 25%, var(--surface-strong) 50%, var(--surface-hover) 75%);
          background-size: 200% 100%;
          animation: shimmer 1.2s infinite;
          border-radius: var(--radius-sm);
        }
        @keyframes shimmer { to { background-position: -200% 0; } }
        .sk-badge { width: 72px; height: 22px; border-radius: var(--radius-pill); }
        .sk-date { width: 84px; height: 12px; }
        .sk-arrow { width: 12px; height: 12px; }
        .sk-bar { flex: 1 1 220px; min-width: 180px; height: 6px; border-radius: var(--radius-pill); }
        .sk-pct { width: 44px; height: 12px; }
        .sk-tag { width: 104px; height: 22px; border-radius: var(--radius-pill); }
      `}${COMPONENT_STYLES}</style>
      <div class="miner-row">
        <span class="skeleton sk-badge"></span>
        <span class="skeleton sk-date"></span>
        <span class="skeleton sk-arrow"></span>
        <span class="skeleton sk-date"></span>
        <span class="skeleton sk-bar"></span>
        <span class="skeleton sk-pct"></span>
        <span class="skeleton sk-tag"></span>
      </div>
    `;
  }
}
customElements.define('skeleton-card', SkeletonCard);

// ---------------------------------------------------------------------------
// <settings-card> — Settings section card with slotted form content
// Usage: <settings-card title="Live Data Settings"> ...form content... </settings-card>
// Slotted content stays in light DOM so getElementById() continues to work.
// ---------------------------------------------------------------------------
class SettingsCard extends HTMLElement {
  static get observedAttributes() { return ['heading', 'description']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('heading') || '';
    const description = this.getAttribute('description') || '';

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        :host {
          display: block;
        }
        .card {
          height: 100%;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          box-shadow: 0 6px 16px rgba(0,0,0,0.4);
        }
        .title {
          margin-bottom: 1rem;
          font-size: 1.15rem;
          line-height: 1.3;
          border-bottom: 1px solid var(--border);
          padding-bottom: 0.5rem;
          overflow-wrap: anywhere;
          color: var(--text);
          font-weight: inherit;
        }
        ::slotted(*) { box-sizing: border-box; }
      `}${COMPONENT_STYLES}</style>
      <div class="card" part="card">
        <h3 class="title">${title}</h3>
        ${description ? '<p class="description">' + description + '</p>' : ''}
        <slot></slot>
      </div>
    `;
  }
}
customElements.define('settings-card', SettingsCard);

// ---------------------------------------------------------------------------
// <chart-card> — Chart card with title and slotted content
// Usage: <chart-card title="HEX Price"> ...metric + canvas... </chart-card>
// Slotted content stays in light DOM so canvas/IDs remain accessible.
// ---------------------------------------------------------------------------
class ChartCard extends HTMLElement {
  static get observedAttributes() { return ['heading', 'description']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('heading') || '';
    const description = this.getAttribute('description') || '';

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        :host {
          display: block;
        }
        .chart-card {
          background: var(--surface);
          padding: 1rem;
          border-radius: var(--radius);
          border: 1px solid var(--border);
          width: 100%;
          box-shadow: 0 2px 8px rgba(0,0,0,0.28);
        }
        .title {
          margin-bottom: 0.5rem;
          font-size: 1.1rem;
          line-height: 1.3;
          color: var(--text);
        }
      `}${COMPONENT_STYLES}</style>
      <div class="chart-card" part="card">
        <h4 class="title">${title}</h4>
        ${description ? '<p class="description">' + description + '</p>' : ''}
        <slot></slot>
      </div>
    `;
  }
}
customElements.define('chart-card', ChartCard);

// ---------------------------------------------------------------------------
// <app-modal> — Modal dialog component
// Usage: <app-modal title="Confirm"> ...body... <button slot="footer">OK</button> </app-modal>
// ---------------------------------------------------------------------------
class AppModal extends HTMLElement {
  static get observedAttributes() { return ['heading', 'open']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  get open() { return this.hasAttribute('open'); }
  set open(v) { this.toggleAttribute('open', v); }

  showModal() { this.open = true; }
  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new CustomEvent('close'));
  }

  render() {
    const title = this.getAttribute('heading') || '';
    const description = this.getAttribute('description') || '';
    const isOpen = this.hasAttribute('open');

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0,0,0,0.7);
          backdrop-filter: blur(3px);
          z-index: 2000;
          display: ${isOpen ? 'flex' : 'none'};
          align-items: center;
          justify-content: center;
        }
        .modal {
          background: var(--surface);
          color: var(--text);
          border-radius: var(--radius-lg);
          width: min(500px, calc(100vw - 2rem));
          max-width: 95vw;
          max-height: min(90dvh, 680px);
          box-shadow: 0 12px 32px rgba(0,0,0,0.45);
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 1rem;
          padding: 1rem 1.25rem;
          border-bottom: 1px solid var(--border);
        }
        .title { font-size: 1.15rem; margin: 0; }
        .close-btn {
          background: none;
          border: none;
          font-size: 1.3rem;
          cursor: pointer;
          color: var(--text-muted);
          padding: 0.25rem;
          min-width: 40px;
          min-height: 40px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-radius: var(--radius-sm);
        }
        .close-btn:hover { color: var(--danger-text); background: rgba(239,68,68,0.08); }
        .body { flex: 1; padding: 1rem 1.25rem; overflow: auto; }
        .footer {
          display: flex;
          justify-content: flex-end;
          gap: 0.5rem;
          padding: 1rem 1.25rem;
          border-top: 1px solid var(--border);
          background: var(--surface-hover);
        }
        ::slotted([slot="footer"]) { pointer-events: auto; }
      `}${COMPONENT_STYLES}</style>
      <div class="backdrop" part="backdrop">
        <div class="modal" part="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <div class="header">
            <h3 class="title" id="modal-title">${title}</h3>
            <button class="close-btn" aria-label="Close">&times;</button>
          </div>
          <div class="body"><slot></slot></div>
          <div class="footer"><slot name="footer"></slot></div>
        </div>
      </div>
    `;

    this.shadowRoot.querySelector('.close-btn').addEventListener('click', () => this.close());
    this.shadowRoot.querySelector('.backdrop').addEventListener('click', (e) => {
      if (e.target.classList.contains('backdrop')) this.close();
    });
  }
}
customElements.define('app-modal', AppModal);

// ---------------------------------------------------------------------------
// <filter-tabs> — Filter tabs and sort control for miners
// Emits 'filter-change' and 'sort-change' events
// ---------------------------------------------------------------------------
class FilterTabs extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._filters = [];
    this._activeFilter = 'active';
    this._sortOptions = [];
    this._activeSort = 'endDate';
    this._renderQueued = false;
  }

  set filters(f) { this._filters = f; this._scheduleRender(); }
  set activeFilter(v) { this._activeFilter = v; this._scheduleRender(); }
  set sortOptions(o) { this._sortOptions = o; this._scheduleRender(); }
  set activeSort(v) { this._activeSort = v; this._scheduleRender(); }

  connectedCallback() { this.render(); }
  disconnectedCallback() { this._renderQueued = false; }

  _scheduleRender() {
    if (this._renderQueued) return;
    this._renderQueued = true;
    requestAnimationFrame(() => {
      this._renderQueued = false;
      if (this.isConnected) this.render();
    });
  }

  render() {
    const filtersHtml = this._filters.map(f => `
      <button class="tab${f.id === this._activeFilter ? ' active' : ''}" data-filter="${f.id}">
        ${f.label}
      </button>
    `).join('');

    const sortOptionsHtml = this._sortOptions.map(o => `
      <option value="${o.value}" ${o.value === this._activeSort ? 'selected' : ''}>${o.label}</option>
    `).join('');

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        .container { margin-bottom: 1rem; }
        .tabs { display: flex; gap: 0.5rem; margin-bottom: 1rem; flex-wrap: wrap; }
        .tab {
          padding: 0.4rem 0.9rem;
          border: 1px solid var(--border);
          border-radius: var(--radius-pill);
          background: var(--surface);
          color: var(--text-muted);
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.2s;
          font-family: var(--font);
        }
        .tab:hover { border-color: var(--primary); color: var(--text); }
        .tab.active { background: var(--primary); border-color: var(--primary); color: var(--primary-contrast); }
        .sort-row { display: flex; align-items: center; gap: 0.5rem; }
        .sort-label { font-size: 0.85rem; color: var(--text-muted); font-weight: 600; }
        .sort-select {
          padding: 0.35rem 0.65rem;
          border: 1px solid var(--border);
          border-radius: var(--radius-sm);
          background: var(--surface);
          color: var(--text);
          font-size: 0.85rem;
          cursor: pointer;
          font-family: var(--font);
        }
        .sort-select:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(0,183,235,0.22); }
      `}${COMPONENT_STYLES}</style>
      <div class="container">
        <div class="tabs">${filtersHtml}</div>
        <div class="sort-row">
          <label class="sort-label">Sort by:</label>
          <select class="sort-select">${sortOptionsHtml}</select>
        </div>
      </div>
    `;

    this.shadowRoot.querySelectorAll('.tab').forEach(btn => {
      btn.addEventListener('click', () => {
        this._activeFilter = btn.dataset.filter;
        this.render();
        this.dispatchEvent(new CustomEvent('filter-change', { detail: { filter: this._activeFilter }, bubbles: true }));
      });
    });

    this.shadowRoot.querySelector('.sort-select').addEventListener('change', (e) => {
      this._activeSort = e.target.value;
      this.dispatchEvent(new CustomEvent('sort-change', { detail: { sort: this._activeSort }, bubbles: true }));
    });
  }
}
customElements.define('filter-tabs', FilterTabs);

// ---------------------------------------------------------------------------
// <live-chart-panel> — Live chart panel container
// Usage: <live-chart-panel title="Live Chart"> ...controls, stats, canvas, legend... </live-chart-panel>
// ---------------------------------------------------------------------------
class LiveChartPanel extends HTMLElement {
  static get observedAttributes() { return ['heading', 'description']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('heading') || '';
    const description = this.getAttribute('description') || '';

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        :host { display: block; }
        .panel {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          box-shadow: 0 6px 16px rgba(0,0,0,0.4);
        }
        .title {
          margin-bottom: 1rem;
          font-size: 1.15rem;
          border-bottom: 1px solid var(--border);
          padding-bottom: 0.5rem;
          color: var(--text);
        }
      `}${COMPONENT_STYLES}</style>
      <div class="panel" part="panel">
        <h3 class="title">${title}</h3>
        ${description ? '<p class="description">' + description + '</p>' : ''}
        <slot></slot>
      </div>
    `;
  }
}
customElements.define('live-chart-panel', LiveChartPanel);

// ---------------------------------------------------------------------------
// <portfolio-panel> — Portfolio chart panel container
// Usage: <portfolio-panel title="Historical Portfolio Value"> ...controls, stats, canvas... </portfolio-panel>
// ---------------------------------------------------------------------------
class PortfolioPanel extends HTMLElement {
  static get observedAttributes() { return ['heading', 'description']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('heading') || '';
    const description = this.getAttribute('description') || '';

    this.shadowRoot.innerHTML = `
      <style>${BASE_STYLES + `
        :host { display: block; }
        .panel {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          box-shadow: 0 6px 16px rgba(0,0,0,0.4);
        }
        .title {
          margin-bottom: 1rem;
          font-size: 1.15rem;
          border-bottom: 1px solid var(--border);
          padding-bottom: 0.5rem;
          color: var(--text);
        }
      `}${COMPONENT_STYLES}</style>
      <div class="panel" part="panel">
        <h3 class="title">${title}</h3>
        ${description ? '<p class="description">' + description + '</p>' : ''}
        <slot></slot>
      </div>
    `;
  }
}
customElements.define('portfolio-panel', PortfolioPanel);
