'use strict';

/* ============================================================
   HEXTRACK — Web Components
   Reusable custom elements for the dashboard UI
   ============================================================ */

// ---------------------------------------------------------------------------
// Base helpers
// ---------------------------------------------------------------------------
const html = (strings, ...values) => strings.reduce((acc, str, i) => acc + str + (values[i] ?? ''), '');

function createStyle(content) {
  const style = document.createElement('style');
  style.textContent = content;
  return style;
}

// Shared CSS custom properties are inherited through shadow DOM boundaries.
const BASE_STYLES = `
  :host {
    --bg: #0f1115;
    --surface: #1a1d23;
    --surface-hover: #242830;
    --surface-strong: #2b3039;
    --text: #e4e6eb;
    --text-muted: #9ca3af;
    --text-strong: #f9fafb;
    --primary: #00b7eb;
    --primary-hover: #0095c4;
    --primary-contrast: #04202a;
    --success: #22c55e;
    --success-text: #4ade80;
    --warning: #f59e0b;
    --warning-text: #fbbf24;
    --danger: #ef4444;
    --danger-text: #f87171;
    --border: #374151;
    --border-strong: #4b5563;
    --radius-sm: 6px;
    --radius: 8px;
    --radius-lg: 12px;
    --radius-pill: 999px;
    --font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --mono-font: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    display: block;
    font-family: var(--font);
    color: var(--text);
    box-sizing: border-box;
  }
  *, *::before, *::after { box-sizing: border-box; }
`;

// ---------------------------------------------------------------------------
// <stat-card> — Profile statistic card
// Usage: <stat-card label="T-Shares Value" value="$1,234.56"></stat-card>
// ---------------------------------------------------------------------------
class StatCard extends HTMLElement {
  static get observedAttributes() { return ['label', 'value', 'subvalue']; }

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

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
        .card {
          background: var(--surface-hover);
          padding: 1.25rem 1rem;
          border-radius: var(--radius);
          border: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          gap: 0.4rem;
          min-width: 0;
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .card:hover { border-color: var(--primary); box-shadow: 0 2px 8px rgba(0,0,0,0.28); }
        .label {
          font-size: 0.75rem;
          color: var(--text-muted);
          text-transform: uppercase;
          letter-spacing: 0.7px;
          font-weight: 700;
          overflow-wrap: anywhere;
        }
        .value {
          font-size: 1.5rem;
          font-weight: 700;
          line-height: 1.2;
          font-variant-numeric: tabular-nums;
          overflow-wrap: anywhere;
        }
        .subvalue {
          font-size: 1rem;
          color: var(--text-muted);
        }
      `)}
      <div class="card" part="card">
        <span class="label">${label}</span>
        <span class="value">${value}</span>
        ${subvalue ? `<span class="subvalue">${subvalue}</span>` : ''}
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
      ${createStyle(BASE_STYLES + `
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
      `)}
      <div class="item" part="item">
        <span class="label">${label}</span>
        <span class="value" id="ticker-value">${value}</span>
      </div>
    `;
  }

  setValue(v) {
    this.setAttribute('value', v);
    const el = this.shadowRoot.getElementById('ticker-value');
    if (el) el.textContent = v;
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
      ${createStyle(BASE_STYLES + `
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
      `)}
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
// <miner-card> — Miner card with progress bar
// Usage: <miner-card></miner-card> then set .miner = {...}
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
    const cardClass = `miner-card${matured ? ' matured' : ''}${completed ? ' completed' : ''}`;

    const maturityText = matured
      ? `Matured on ${p.maturityDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : `${p.left} days remaining · ${p.maturityDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

    const statusLabel = completed ? 'Completed' : matured ? 'Matured' : 'Active';
    const statusClass = completed ? 'completed' : matured ? 'matured' : 'active';

    const addressTag = m.address
      ? `<span class="source-tag">${m.address.slice(0, 6)}…${m.address.slice(-4)}</span>`
      : '';

    const actionButton = (!m.address && matured && !completed)
      ? `<button class="btn btn-danger btn-sm" id="end-btn" aria-label="End miner starting on ${m.startDate}">End Miner</button>`
      : '';

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
        .miner-card {
          background: var(--surface-hover);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          margin-bottom: 1rem;
          min-width: 0;
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .miner-card:hover { border-color: var(--primary); box-shadow: 0 2px 8px rgba(0,0,0,0.28); }
        .miner-card.matured { border-color: rgba(34,197,94,0.3); }
        .miner-card.completed { opacity: 0.75; }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          margin-bottom: 1rem;
          flex-wrap: wrap;
          gap: 0.75rem;
        }
        .dates { display: flex; flex-direction: column; gap: 0.3rem; min-width: 0; }
        .date-item { display: flex; flex-direction: column; gap: 0.15rem; }
        .date-label {
          font-size: 0.75rem;
          color: var(--text-muted);
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .date-value {
          font-size: 0.95rem;
          font-weight: 700;
          color: var(--text);
          font-variant-numeric: tabular-nums;
        }
        .tshares { text-align: right; }
        .tshares-label {
          font-size: 0.75rem;
          color: var(--text-muted);
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .tshares-value {
          font-size: 1.25rem;
          font-weight: 800;
          color: var(--primary);
          font-variant-numeric: tabular-nums;
        }
        .progress-container { margin: 1rem 0; }
        .progress-info {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 1rem;
          flex-wrap: wrap;
          margin-bottom: 0.5rem;
          font-size: 0.85rem;
        }
        .days-left { color: var(--text-muted); }
        .days-left strong { color: var(--text); font-weight: 700; }
        .maturity-date { color: var(--text-muted); font-size: 0.8rem; font-weight: 400; }
        .percentage { font-weight: 700; color: var(--primary); font-variant-numeric: tabular-nums; }
        .progress-bar {
          width: 100%;
          height: 12px;
          background: var(--surface);
          border-radius: var(--radius-pill);
          overflow: hidden;
          position: relative;
          border: 1px solid var(--border);
        }
        .progress-fill {
          height: 100%;
          background: linear-gradient(90deg, rgba(0,183,235,0.55), var(--primary));
          border-radius: var(--radius-pill);
          transition: width 0.5s ease;
          position: relative;
        }
        .progress-fill.matured { background: linear-gradient(90deg, #22c55e 0%, #16a34a 100%); }
        .footer {
          display: flex;
          justify-content: flex-end;
          gap: 0.5rem;
          flex-wrap: wrap;
          margin-top: 1rem;
          padding-top: 1rem;
          border-top: 1px solid var(--border);
        }
        .status-badge {
          display: inline-flex;
          align-items: center;
          padding: 0.35rem 0.75rem;
          border-radius: var(--radius-pill);
          font-size: 0.75rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .status-badge.active { background: rgba(0,183,235,0.14); color: var(--primary); border: 1px solid rgba(0,183,235,0.25); }
        .status-badge.matured { background: rgba(34,197,94,0.14); color: var(--success-text); border: 1px solid rgba(34,197,94,0.25); }
        .status-badge.completed { background: rgba(156,163,175,0.14); color: var(--text-muted); border: 1px solid rgba(156,163,175,0.25); }
        .source-tag {
          font-family: var(--mono-font);
          font-size: 0.75rem;
          color: var(--text-muted);
          padding: 0.3rem 0.55rem;
          border: 1px dashed var(--border);
          border-radius: var(--radius-pill);
        }
        .btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0.35rem 0.7rem;
          min-height: 36px;
          border: 1px solid transparent;
          border-radius: var(--radius);
          font-weight: 600;
          font-size: 0.85rem;
          cursor: pointer;
        }
        .btn-danger { background: #b91c1c; color: #fff; }
        .btn-danger:hover { background: #991b1b; }
      `)}
      <div class="${cardClass}" part="card">
        <div class="header">
          <div class="dates">
            <div class="date-item">
              <span class="date-label">Start</span>
              <div class="date-value">${m.startDate}</div>
            </div>
            <div class="date-item">
              <span class="date-label">End</span>
              <div class="date-value">${m.endDate}</div>
            </div>
          </div>
          <div class="tshares">
            <div class="tshares-label">T-Shares</div>
            <div class="tshares-value">${Number(m.tShares || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
        </div>
        <div class="progress-container">
          <div class="progress-info">
            <span class="days-left">${matured
              ? `<strong>Matured</strong><span class="maturity-date"> on ${p.maturityDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>`
              : `<strong>${p.left}</strong> days remaining<span class="maturity-date"> · ${p.maturityDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>`
            }</span>
            <span class="percentage">${p.pct.toFixed(1)}%</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill${matured ? ' matured' : ''}" style="width: ${p.pct}%"
                 role="progressbar" aria-valuenow="${p.pct.toFixed(0)}" aria-valuemin="0" aria-valuemax="100"
                 aria-label="Mining progress: ${p.pct.toFixed(1)}% complete"></div>
          </div>
        </div>
        <div class="footer">
          <span class="status-badge ${statusClass}">${statusLabel}</span>
          ${addressTag}
          ${actionButton}
        </div>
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
// <skeleton-card> — Loading placeholder for miner cards
// ---------------------------------------------------------------------------
class SkeletonCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }

  render() {
    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
        .card {
          background: var(--surface-hover);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          margin-bottom: 1rem;
          pointer-events: none;
        }
        .skeleton {
          background: linear-gradient(90deg, var(--surface-hover) 25%, var(--surface-strong) 50%, var(--surface-hover) 75%);
          background-size: 200% 100%;
          animation: shimmer 1.2s infinite;
          border-radius: var(--radius);
        }
        @keyframes shimmer { to { background-position: -200% 0; } }
        .header { display: flex; justify-content: space-between; margin-bottom: 1rem; }
        .dates { display: flex; flex-direction: column; gap: 0.4rem; }
        .line { height: 12px; }
        .line-sm { width: 60px; }
        .line-md { width: 80px; height: 16px; }
        .tshares { display: flex; flex-direction: column; gap: 0.4rem; align-items: flex-end; }
        .progress { margin: 1rem 0; }
        .bar { height: 12px; border-radius: var(--radius-pill); width: 100%; }
        .footer { display: flex; justify-content: flex-end; margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border); }
        .badge { width: 60px; height: 24px; border-radius: var(--radius-pill); }
      `)}
      <div class="card" part="card">
        <div class="header">
          <div class="dates">
            <div class="skeleton line line-sm"></div>
            <div class="skeleton line line-md"></div>
            <div class="skeleton line line-sm" style="margin-top:8px"></div>
            <div class="skeleton line line-md"></div>
          </div>
          <div class="tshares">
            <div class="skeleton line line-sm"></div>
            <div class="skeleton line" style="width:70px;height:20px"></div>
          </div>
        </div>
        <div class="progress">
          <div class="skeleton line" style="width:100%;margin-bottom:8px"></div>
          <div class="skeleton bar"></div>
        </div>
        <div class="footer">
          <div class="skeleton badge"></div>
        </div>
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
  static get observedAttributes() { return ['title']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('title') || '';

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
        :host {
          display: block;
          margin-bottom: 1.25rem;
        }
        :host(:last-child) { margin-bottom: 0; }
        .card {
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
      `)}
      <div class="card" part="card">
        <h3 class="title">${title}</h3>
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
  static get observedAttributes() { return ['title']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('title') || '';

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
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
      `)}
      <div class="chart-card" part="card">
        <h4 class="title">${title}</h4>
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
  static get observedAttributes() { return ['title', 'open']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  get open() { return this.hasAttribute('open'); }
  set open(v) { this.toggleAttribute('open', v); }

  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new CustomEvent('close')); }

  render() {
    const title = this.getAttribute('title') || '';
    const isOpen = this.hasAttribute('open');

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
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
      `)}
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
  }

  set filters(f) { this._filters = f; this.render(); }
  set activeFilter(v) { this._activeFilter = v; this.render(); }
  set sortOptions(o) { this._sortOptions = o; this.render(); }
  set activeSort(v) { this._activeSort = v; this.render(); }

  connectedCallback() { this.render(); }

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
      ${createStyle(BASE_STYLES + `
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
      `)}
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
  static get observedAttributes() { return ['title']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('title') || '';

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
        :host { display: block; }
        .panel {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          margin-bottom: 1.25rem;
          box-shadow: 0 6px 16px rgba(0,0,0,0.4);
        }
        .title {
          margin-bottom: 1rem;
          font-size: 1.15rem;
          border-bottom: 1px solid var(--border);
          padding-bottom: 0.5rem;
          color: var(--text);
        }
      `)}
      <div class="panel" part="panel">
        <h3 class="title">${title}</h3>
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
  static get observedAttributes() { return ['title']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }

  render() {
    const title = this.getAttribute('title') || '';

    this.shadowRoot.innerHTML = `
      ${createStyle(BASE_STYLES + `
        :host { display: block; }
        .panel {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 1.25rem;
          margin-bottom: 1.25rem;
          box-shadow: 0 6px 16px rgba(0,0,0,0.4);
        }
        .title {
          margin-bottom: 1rem;
          font-size: 1.15rem;
          border-bottom: 1px solid var(--border);
          padding-bottom: 0.5rem;
          color: var(--text);
        }
      `)}
      <div class="panel" part="panel">
        <h3 class="title">${title}</h3>
        <slot></slot>
      </div>
    `;
  }
}
customElements.define('portfolio-panel', PortfolioPanel);
