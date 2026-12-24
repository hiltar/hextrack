/* ============================================================
   HEXTRACK — BOOT LOADER ENGINE
   ============================================================ */
(function () {
  'use strict';

  const root = document.getElementById('hextrack-loader');
  if (!root || root.dataset.armed === '1') return;
  root.dataset.armed = '1';
  root.classList.add('htl-live');

  try {
    const id = s => document.getElementById(s);
    const el = {
      bar: id('htl-bar'), fill: id('htl-fill'), head: id('htl-head'),
      pct: id('htl-pct'), phase: id('htl-phase'), count: id('htl-count'),
      rate: id('htl-rate'), eta: id('htl-eta'), log: id('htl-log'), sr: id('htl-sr'),
      skip: id('htl-skip'), retry: id('htl-retry'), hint: id('htl-hint'),
      build: id('htl-build'), days: id('htl-s-days'), miners: id('htl-s-miners'),
      wallets: id('htl-s-wallets'), rpc: id('htl-s-rpc'), canvas: id('htl-canvas')
    };

    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const NF = new Intl.NumberFormat();
    const nf = n => NF.format(Math.max(0, Math.round(Number(n) || 0)));
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const t0 = performance.now();
    const clockBase = t0 / 1000;
    const elapsed = () => (performance.now() - t0) / 1000;
    const mmss = s => {
      s = Math.max(0, Math.floor(s));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    const HINT_DEFAULT = 'Syncing continues in the background · press <kbd>Esc</kbd> to skip';

    /* ---------- isolate the dashboard behind the overlay ---------- */
    const isolated = [];
    document.documentElement.classList.add('htl-lock');
    document.body.classList.add('htl-lock');
    Array.prototype.forEach.call(document.body.children, n => {
      if (n === root) return;
      const tag = n.tagName;
      if (tag === 'SCRIPT' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' || tag === 'STYLE' || tag === 'LINK') return;
      isolated.push({ n, ah: n.getAttribute('aria-hidden'), it: n.hasAttribute('inert') });
      n.setAttribute('aria-hidden', 'true');
      n.setAttribute('inert', '');
    });

    /* ---------- boot console ---------- */
    const lines = new Map();
    const GLYPH = { ok: '✓', run: '▸', err: '✕', wait: '·' };
    function log(key, state, text) {
      if (!el.log) return;
      const nearBottom = el.log.scrollHeight - el.log.scrollTop - el.log.clientHeight < 28;
      let node = lines.get(key);
      let appended = false;
      if (!node) {
        node = document.createElement('div');
        node.className = 'htl-line';
        const g = document.createElement('span');
        const t = document.createElement('span');
        t.className = 'htl-line-text';
        node.append(g, t);
        el.log.appendChild(node);
        lines.set(key, node);
        appended = true;
        if (lines.size > 40) {
          const first = el.log.firstElementChild;
          if (first) { first.remove(); for (const [k, v] of lines) if (v === first) { lines.delete(k); break; } }
        }
      }
      node.firstChild.className = 'htl-glyph ' + state;
      node.firstChild.textContent = GLYPH[state] || '·';
      node.lastChild.textContent = text;
      if (appended || nearBottom) el.log.scrollTop = el.log.scrollHeight;
    }

    let phaseText = '';
    function setPhase(txt) {
      if (txt === phaseText) return;
      phaseText = txt;
      if (el.phase) el.phase.textContent = txt;
      if (el.sr) el.sr.textContent = txt;
    }

    let hintKey = '';
    function setHint(key, html) {
      if (key === hintKey) return;
      hintKey = key;
      if (el.hint) el.hint.innerHTML = html;
    }

    log('boot', 'ok', 'hextrack boot sequence engaged · pulsechain indexer');
    log('link', 'run', 'opening telemetry channel /api/status …');

    const W = { rpc: 8, cfg: 7, live: 10, hist: 70, render: 5 };
    let target = 0, shown = 0, textAcc = 0;
    let done = false, exiting = false, exited = false, exitReason = 'auto';
    let fails = 0, stable = 0, pollTimer = 0;
    let seenRunning = false, lastRunning = false, lastDays = 0, lastRemaining = 0, lastCovered = true;
    let startDay = 1256;
    let samples = [];
    let lastPs = '', lastHeadOp = '';

    async function loadStartDay() {
      try {
        const r = await fetch('/api/config', { cache: 'no-store' });
        if (!r.ok) return;
        const c = await r.json();
        const v = Number(c.historicalStartDay);
        if (Number.isFinite(v) && v >= 1) startDay = Math.round(v);
      } catch (e) {}
    }
    loadStartDay();

    function hostOf(u) { return String(u || '').replace(/^https?:\/\//, '').replace(/\/$/, ''); }

    function apply(s) {
      const bf = s.backfill || {};
      const running = !!bf.running;
      const total = Number(bf.total) || 0;
      const dn = Number(bf.done) || 0;
      const days = Number(s.hexjson_days) || 0;
      const cache = Array.isArray(window.HEXJSON_CACHE) ? window.HEXJSON_CACHE.length : 0;
      const liveOk = Number(s.last_live_fetch) > 0;
      const active = (s.rpc || []).find(r => r.active) || null;
      const today = Number(s.hex_day_today) || 0;
      const lastFinal = Math.max(0, today - 1);
      const expected = Math.max(0, lastFinal - startDay + 1);
      const remaining = Math.max(0, expected - days);
      // Tolerate the single-day lag before the 01:00 UTC catch-up runs.
      const covered = expected === 0 ? days > 0 : days >= expected - 1;

      if (running) seenRunning = true;
      const passFinished = seenRunning && !running;
      lastRunning = running;
      lastDays = days;
      lastRemaining = remaining;
      lastCovered = covered;
      if (done) return;

      if (root.dataset.state === 'error') {
        root.dataset.state = 'boot';
        if (el.retry) el.retry.hidden = true;
        setHint('default', HINT_DEFAULT);
        log('net', 'ok', 'telemetry channel restored');
      }

      if (el.build && s.version) el.build.textContent = 'v' + s.version;
      if (el.days) el.days.textContent = nf(days);
      if (el.miners) el.miners.textContent = nf(s.miners_active);
      if (el.wallets) el.wallets.textContent = nf(s.wallet_addresses);
      if (el.rpc) el.rpc.textContent = active ? `${nf(active.latency_ms)}ms` : '—';

      const passFilled = running && total > 0 ? (dn / total) * expected : 0;
      const frac = clamp(Math.max(days, passFilled) / Math.max(1, expected), 0, 1);
      let p = W.rpc + W.cfg;
      if (liveOk) p += W.live;
      p += W.hist * frac;
      if (cache > 0) p += W.render;
      target = Math.max(target, p);

      /* --- phase + counters --- */
      if (running) setPhase(bf.phase === 'payouts' ? 'BACKFILL · DAILY PAYOUTS' : 'BACKFILL · PRICE + T-SHARE');
      else if (!cache) setPhase('STREAMING HISTORY');
      else if (!covered) setPhase('SYNC INCOMPLETE · AWAITING RETRY');
      else if (!liveOk) setPhase('FETCHING LIVE FEED');
      else setPhase('ARMING CHARTS');

      if (el.count) {
        el.count.textContent = running && total > 0
          ? `${nf(dn)} / ${nf(total)} this pass · ${nf(remaining)} left`
          : `${nf(days)} / ${nf(expected)} days`;
      }

      /* --- throughput + ETA from real backfill deltas --- */
      if (running && total > 0) {
        const now = elapsed();
        samples.push({ t: now, d: dn });
        if (samples.length > 10) samples.shift();
        const a = samples[0], b = samples[samples.length - 1];
        const dt = b.t - a.t, dd = b.d - a.d;
        if (dt > 1.2 && dd > 0) {
          const rate = dd / dt;
          if (el.rate) el.rate.textContent = `${nf(rate)} days/s`;
          if (el.eta) el.eta.textContent = 'ETA ' + mmss((total - dn) / rate);
        } else {
          if (el.rate) el.rate.textContent = 'measuring…';
          if (el.eta) el.eta.textContent = 'ETA --:--';
        }
      } else {
        samples = [];
        if (el.rate) el.rate.textContent = covered ? 'index current' : `${nf(remaining)} missing`;
        if (el.eta) el.eta.textContent = covered ? 'ETA 0:00' : 'ETA —';
      }

      /* --- honest early-entry copy --- */
      if (running && elapsed() > 15) {
        setHint('run', `${nf(remaining)} days remaining — entering now keeps the sync running in the background · <kbd>Esc</kbd> to enter`);
      } else if (!running && !covered && days > 0) {
        setHint('stall', 'Sync paused after RPC errors · backend retries at 01:00 UTC · enter now or wait');
      } else if (hintKey !== 'default') {
        setHint('default', HINT_DEFAULT);
      }

      /* --- console lines, all from live telemetry --- */
      if (active) {
        log('link', 'ok', `rpc link · ${hostOf(active.url)} · ${nf(active.latency_ms)}ms · ${s.multicall ? 'multicall3 batched' : 'pinned-block batch'}`);
      }
      log('wallet', Number(s.wallet_addresses) > 0 ? 'ok' : 'wait',
        `wallets ${nf(s.wallet_addresses)} · stakes ${nf(s.miners_active)} active / ${nf(s.miners_completed)} ended`);

      if (liveOk) {
        const px = (document.getElementById('price') || {}).textContent || '';
        log('live', 'ok', `live feed locked${px && px !== '$0.00000' ? ' · ' + px : ''} · day ${nf(today)}`);
      } else {
        log('live', 'run', 'live feed · contacting reserves + globals …');
      }

      if (running) {
        const label = bf.phase === 'payouts' ? 'payout backfill' : 'market backfill';
        log('bf', 'run', `${label} ${nf(dn)}/${nf(total)} · ${nf(remaining)} days left overall`);
      } else if (days > 0 && covered) {
        log('bf', 'ok', `history settled · ${nf(days)} days · day ${nf(s.hexjson_first_day)} → ${nf(s.hexjson_last_day)}`);
      } else if (days > 0) {
        log('gap', 'wait', `coverage ${nf(days)}/${nf(expected)} · ${nf(remaining)} days missing`);
      }

      if (cache > 0) log('render', 'ok', `client history cached · ${nf(cache)} records · charts armed`);

      if (String(s.last_tx_error || '').length) log('tx', 'wait', 'tx history: ' + s.last_tx_error);
      else if (Number(s.tx_history_wallets) > 0) log('tx', 'ok', `tx history warm · ${nf(s.tx_history_wallets)} wallets`);

      /* --- readiness: never while running, never with missing coverage --- */
      const idle = !running && days > 0 && cache > 0;
      stable = idle ? stable + 1 : 0;
      const settled = idle && covered && (passFinished ? stable >= 2 : stable >= 6);
      if (!done && settled && elapsed() > 2.4) complete('auto');
    }

    function setError() {
      if (done || root.dataset.state === 'error') return;
      root.dataset.state = 'error';
      if (el.retry) el.retry.hidden = false;
      setPhase('BACKEND UNREACHABLE');
      log('net', 'err', 'telemetry channel lost — the indexer is not answering');
      setHint('err', 'Check the hextrack process, then retry — or enter the dashboard anyway.');
    }

    async function poll() {
      if (exited || done) return;
      try {
        const r = await fetch('/api/status', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const s = await r.json();
        fails = 0;
        apply(s);
      } catch (e) {
        fails++;
        if (fails >= 4) setError();
      }
      if (!exited && !done) pollTimer = setTimeout(poll, fails ? 1400 : 650);
    }

    /* ---------- completion ---------- */
    function complete(reason) {
      if (done) return;
      done = true;
      exitReason = reason || 'auto';
      target = 100;
      root.dataset.state = 'done';
      setPhase('READY');
      if (el.count) el.count.textContent = 'sync complete';
      if (el.eta) el.eta.textContent = 'ETA 0:00';
      if (el.rate) el.rate.textContent = 'nominal';
      log('ready', 'ok', 'all systems nominal — you may un-shaddap now');
      if (el.sr) el.sr.textContent = 'Loading complete. Entering dashboard.';
    }

    function beginExit() {
      if (exiting) return;
      exiting = true;
      root.classList.add('htl-ready');
      setTimeout(() => {
        root.classList.add('htl-out');
        setTimeout(cleanup, reduce ? 120 : 760);
      }, reduce ? 60 : 420);
    }

    function cleanup() {
      if (exited) return;
      exited = true;
      cancelAnimationFrame(raf);
      clearInterval(hiddenTimer);
      clearTimeout(pollTimer);
      clearTimeout(skipTimer);
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('keydown', onKey);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('pointerdown', onDown);

      document.documentElement.classList.remove('htl-lock');
      document.body.classList.remove('htl-lock');
      isolated.forEach(({ n, ah, it }) => {
        if (!n.isConnected) return;
        if (ah === null) n.removeAttribute('aria-hidden'); else n.setAttribute('aria-hidden', ah);
        if (!it) n.removeAttribute('inert');
      });
      root.remove();

      if (exitReason === 'skip' && typeof window.showNotification === 'function') {
        if (lastRunning) {
          window.showNotification(`History sync continues in the background — ${nf(lastRemaining)} days left`, 'info');
        } else if (!lastCovered) {
          window.showNotification(`History incomplete — ${nf(lastRemaining)} days missing`, 'info');
        }
      }
      const focusTarget = document.querySelector('.tab-btn.active') || document.querySelector('.tab-btn');
      if (focusTarget && focusTarget.focus) { try { focusTarget.focus({ preventScroll: true }); } catch (e) {} }
      try { window.dispatchEvent(new CustomEvent('hextrack:ready', { detail: { reason: exitReason } })); } catch (e) {}
    }

    /* ---------- interaction ---------- */
    function skip() { if (!done) complete('skip'); }
    const skipTimer = setTimeout(() => root.classList.add('htl-can-skip'), 2600);

    if (el.skip) el.skip.addEventListener('click', skip);
    if (el.retry) el.retry.addEventListener('click', () => {
      fails = 0;
      root.dataset.state = 'boot';
      el.retry.hidden = true;
      setHint('default', HINT_DEFAULT);
      log('net', 'run', 'retrying telemetry channel …');
      loadStartDay();
      clearTimeout(pollTimer);
      poll();
    });

    function visibleBtn(b) {
      if (!b || b.hidden || b.offsetParent === null) return false;
      return getComputedStyle(b).pointerEvents !== 'none';
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); skip(); return; }
      if (e.key !== 'Tab') return;
      const f = [el.skip, el.retry].filter(visibleBtn);
      if (!f.length) { e.preventDefault(); root.focus(); return; }
      const i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
    document.addEventListener('keydown', onKey);
    try { root.focus({ preventScroll: true }); } catch (e) {}

    window.hextrackLoader = { dismiss: skip, complete: () => complete('api') };

    /* ---------- hex-lattice canvas ---------- */
    const cv = el.canvas;
    const ctx = cv && cv.getContext ? cv.getContext('2d') : null;
    let W2 = 0, H2 = 0, DPR = 1, hexes = [], base = null, parts = [], ripples = [];
    let mx = -9999, my = -9999, px = 0, py = 0, tpx = 0, tpy = 0;
    let canvasDead = false;
    const TAU = Math.PI * 2;
    const PCOL = ['0,183,235', '255,45,155', '255,176,32'];

    function hexPath(c, x, y, r) {
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 180) * (60 * i - 90);
        const X = x + r * Math.cos(a), Y = y + r * Math.sin(a);
        if (i) c.lineTo(X, Y); else c.moveTo(X, Y);
      }
      c.closePath();
    }

    function buildScene() {
      if (!ctx || canvasDead) return;
      const r = root.getBoundingClientRect();
      W2 = Math.max(1, Math.round(r.width));
      H2 = Math.max(1, Math.round(r.height));
      DPR = Math.min(window.devicePixelRatio || 1, 1.75);
      cv.width = Math.round(W2 * DPR);
      cv.height = Math.round(H2 * DPR);
      cv.style.width = W2 + 'px';
      cv.style.height = H2 + 'px';
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

      const R = W2 < 640 ? 30 : 44;
      const w = Math.sqrt(3) * R, vs = R * 1.5;
      hexes = [];
      let row = 0;
      for (let y = -R; y < H2 + R * 2; y += vs, row++) {
        const off = (row & 1) ? w / 2 : 0;
        for (let x = -w; x < W2 + w * 2; x += w) {
          hexes.push({ x: x + off, y, r: R - 4, ph: Math.random() * TAU });
        }
      }

      base = document.createElement('canvas');
      base.width = cv.width; base.height = cv.height;
      const b = base.getContext('2d');
      b.setTransform(DPR, 0, 0, DPR, 0, 0);
      b.strokeStyle = 'rgba(125,165,215,0.062)';
      b.lineWidth = 1;
      b.beginPath();
      for (const h of hexes) hexPath(b, h.x, h.y, h.r);
      b.stroke();

      parts = [];
      const n = reduce ? 0 : Math.round(clamp((W2 * H2) / 26000, 12, 46));
      for (let i = 0; i < n; i++) {
        parts.push({
          x: Math.random() * W2, y: Math.random() * H2,
          r: Math.random() * 1.7 + 0.6, s: Math.random() * 15 + 6,
          a: Math.random() * 0.4 + 0.18, ph: Math.random() * TAU, c: i % 3
        });
      }
      if (reduce) draw(0, 0);
    }

    function draw(t, dt) {
      if (!ctx || !base || canvasDead) return;
      px += (tpx - px) * 0.06;
      py += (tpy - py) * 0.06;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.clearRect(0, 0, W2, H2);
      ctx.save();
      ctx.translate(px * 12, py * 12);
      ctx.drawImage(base, 0, 0, W2, H2);

      const front = ((t * 130) % (W2 + H2 + 600)) - 300;
      const b0 = [], b1 = [], b2 = [];
      for (const h of hexes) {
        const d = (h.x + h.y) * 0.7071 - front;
        let i = Math.exp(-(d * d) / 28800);
        if (mx > -9000) {
          const dx = h.x - mx, dy = h.y - my;
          i += Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 210) * 0.85;
        }
        for (const rp of ripples) {
          const age = t - rp.t;
          if (age > 1.7) continue;
          const dx = h.x - rp.x, dy = h.y - rp.y;
          const dd = Math.sqrt(dx * dx + dy * dy) - age * 430;
          i += Math.exp(-(dd * dd) / 3200) * (1 - age / 1.7) * 1.1;
        }
        i += 0.1 * (0.5 + 0.5 * Math.sin(t * 1.3 + h.ph));
        if (i < 0.1) continue;
        (i > 0.72 ? b2 : i > 0.38 ? b1 : b0).push(h);
      }

      const buckets = [
        [b0, 'rgba(0,183,235,0.17)', 1],
        [b1, 'rgba(124,58,237,0.36)', 1.2],
        [b2, 'rgba(255,45,155,0.62)', 1.5]
      ];
      for (const [arr, col, lw] of buckets) {
        if (!arr.length) continue;
        ctx.beginPath();
        for (const h of arr) hexPath(ctx, h.x, h.y, h.r);
        ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
        if (arr === b2) { ctx.strokeStyle = 'rgba(220,250,255,0.5)'; ctx.lineWidth = 0.7; ctx.stroke(); }
      }

      for (const p of parts) {
        p.y -= p.s * dt;
        if (p.y < -6) { p.y = H2 + 6; p.x = Math.random() * W2; }
        ctx.beginPath();
        ctx.arc(p.x + Math.sin(t * 0.6 + p.ph) * 10, p.y, p.r, 0, TAU);
        ctx.fillStyle = `rgba(${PCOL[p.c]},${p.a})`;
        ctx.fill();
      }
      ctx.restore();
      if (ripples.length) ripples = ripples.filter(r => t - r.t < 1.8);
    }

    let resizeTimer = 0;
    function onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(buildScene, 140); }
    function onMove(e) {
      const r = root.getBoundingClientRect();
      mx = e.clientX - r.left; my = e.clientY - r.top;
      tpx = (mx / Math.max(1, r.width) - 0.5) * 2;
      tpy = (my / Math.max(1, r.height) - 0.5) * 2;
    }
    function onLeave() { mx = -9999; my = -9999; tpx = 0; tpy = 0; }
    function onDown(e) {
      if (e.target.closest && e.target.closest('button')) return;
      const r = root.getBoundingClientRect();
      ripples.push({ x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() / 1000 - clockBase });
      if (ripples.length > 6) ripples.shift();
    }

    if (ctx) {
      buildScene();
      window.addEventListener('resize', onResize);
      if (!reduce) {
        root.addEventListener('pointermove', onMove);
        root.addEventListener('pointerleave', onLeave);
        root.addEventListener('pointerdown', onDown);
      }
    }

    /* ---------- single loop ---------- */
    let raf = 0, last = performance.now();
    function step(dt) {
      if (exited) return;
      const cap = done ? 100 : 99.4;
      const goal = Math.min(target, cap);
      shown += (goal - shown) * (1 - Math.exp(-dt * (done ? 7 : 3.4)));
      if (done && goal - shown < 0.35) shown = 100;
      const pct = clamp(shown, 0, 100);
      const ps = pct.toFixed(2) + '%';
      if (ps !== lastPs) {
        lastPs = ps;
        if (el.fill) el.fill.style.setProperty('--p', ps);
        if (el.head) el.head.style.setProperty('--p', ps);
      }
      const op = pct > 1.5 && pct < 99.9 ? '1' : '0';
      if (el.head && op !== lastHeadOp) { lastHeadOp = op; el.head.style.opacity = op; }
      textAcc += dt;
      if (textAcc > 0.07) {
        textAcc = 0;
        if (el.pct) el.pct.textContent = pct.toFixed(1);
        if (el.bar) el.bar.setAttribute('aria-valuenow', String(Math.round(pct)));
        if (!lastRunning && lastDays === 0 && el.rate) el.rate.textContent = 'elapsed ' + mmss(elapsed());
      }
      if (done && shown >= 99.6) beginExit();
    }

    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      step(dt);
      if (!document.hidden && !reduce && !canvasDead) {
        try { draw(now / 1000 - clockBase, dt); }
        catch (e) { canvasDead = true; }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    const hiddenTimer = setInterval(() => { if (document.hidden) step(0.4); }, 400);
    function onVis() { last = performance.now(); }
    document.addEventListener('visibilitychange', onVis);

    poll();

  } catch (err) {
    try {
      root.remove();
      document.documentElement.classList.remove('htl-lock');
      document.body.classList.remove('htl-lock');
    } catch (e) {}
    if (window.console) console.warn('HEXTRACK loader disabled:', err);
  }
})();
