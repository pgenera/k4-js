'use strict';

(() => {
  const K4 = (globalThis.K4 = globalThis.K4 || {});

  const PEAK_HOLD_MS = 350;
  const PEAK_DECAY_DB_PER_SEC = 18;
  const S_TICK_LABELS = ['S1', '5', '9', '+40'];
  const POPOUT_SENSOR_META = {
    rtt: { label: 'LINK RTT', unit: 'ms', decimals: 0, color: '#38BDF8', minFloor: 0, warnMax: 120, critMax: 250, secKey: 'buf', secLabel: 'buf', secColor: '#A78BFA' },
    vs: { label: 'SUPPLY', unit: 'V', decimals: 1, color: '#38BDF8', warnMin: 11.8, critMin: 11.2 },
    is: { label: 'CURRENT', unit: 'A', decimals: 1, color: '#FB923C', minFloor: 0, warnMax: 21 },
    pt: { label: 'PA TEMP', unit: '°C', decimals: 1, color: '#F59E0B', warnMax: 60, critMax: 75, secKey: 'lt', secLabel: 'LPA', secColor: '#38BDF8' },
    sys: { label: 'SYS TEMP', unit: '°C', decimals: 1, color: '#22C55E', warnMax: 60, critMax: 75 },
  };

  const MODE_LABELS = {
    1: 'LSB',
    2: 'USB',
    3: 'CW',
    4: 'FM',
    5: 'AM',
    6: 'DATA',
    7: 'CW-R',
    9: 'DATA-R',
  };
  const DATA_SUB_LABELS = {
    0: 'DATA-A',
    1: 'AFSK-A',
    2: 'FSK-D',
    3: 'PSK-D',
  };

  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function formatFreqMHz(hz) {
    const n = Math.max(0, Math.round(Number(hz) || 0));
    const mhz = Math.floor(n / 1e6);
    const khz = Math.floor((n % 1e6) / 1e3);
    const rem = n % 1e3;
    return `${mhz}.${String(khz).padStart(3, '0')}.${String(rem).padStart(3, '0')}`;
  }

  function formatMode(rx) {
    if (!rx) return 'USB';
    const m = rx.mode;
    if (m === 6 || m === 9) {
      const base = DATA_SUB_LABELS[rx.dataSubMode] || 'DATA-A';
      return m === 9 ? `${base}-R` : base;
    }
    return MODE_LABELS[m] || 'USB';
  }

  function formatBw(bwHz) {
    const bw = Number(bwHz);
    if (!Number.isFinite(bw) || bw <= 0) return '';
    return bw >= 1000 ? `${(bw / 1000).toFixed(2).replace(/\.?0+$/, '')}k` : `${Math.round(bw)}Hz`;
  }

  function formatUtcHm() {
    const d = new Date();
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}Z`;
  }

  const POWER_PRESETS = [1, 5, 10, 25, 50, 100];

  function formatPowerVal(w, range) {
    const val = Math.max(0, Number(w) || 0);
    return (range === 'L' || val < 10) ? `${val.toFixed(1)}W` : `${Math.round(val)}W`;
  }

  function quantizePower(raw) {
    if (K4.quantizePowerWatts) return K4.quantizePowerWatts(raw);
    const c = clamp(Number(raw) || 0.1, 0.1, 110);
    return c <= 10 ? Math.round(c * 10) / 10 : Math.round(c);
  }

  function indexToPowerWatts(idx) {
    const i = clamp(Math.round(Number(idx) || 0), 0, 199);
    return i <= 99 ? (i + 1) / 10 : i - 89;
  }

  function powerWattsToIndex(watts) {
    const w = quantizePower(watts);
    return w <= 10 ? clamp(Math.round(w * 10) - 1, 0, 99) : clamp(Math.round(w) + 89, 100, 199);
  }

  function stepPowerWatts(curWatts, dir, shiftKey) {
    const cur = quantizePower(curWatts);
    if (dir >= 0) {
      if (cur < 10) {
        const step = shiftKey ? 0.1 : (cur < 1 ? 0.1 : 0.5);
        return quantizePower(Math.min(10, cur + step));
      }
      if (cur === 10) return shiftKey ? 15 : 11;
      return quantizePower(cur + (shiftKey ? 5 : 1));
    }
    if (cur > 10) {
      if (cur === 11) return 10;
      const next = cur - (shiftKey ? 5 : 1);
      return next <= 10 ? 10 : quantizePower(next);
    }
    const step = shiftKey ? 0.1 : (cur <= 1 ? 0.1 : 0.5);
    return quantizePower(Math.max(0.1, cur - step));
  }

  function formatRxChips(rx, snap) {
    const r = rx || {};
    const chips = [];
    if (Number(r.preamp) > 0) chips.push({ text: `PRE${r.preamp}`, on: true });
    if (Number(r.attenDb) > 0) chips.push({ text: `ATT${r.attenDb}`, on: true });
    if (r.nbOn) chips.push({ text: 'NB', on: true });
    if (r.nrOn) chips.push({ text: r.nrMode === 'ssnr' ? 'SSNR' : 'NR', on: true });
    if (r.notchOn) chips.push({ text: 'NTCH', on: true });
    if (r.apfOn) chips.push({ text: 'APF', on: true });
    if (snap && snap.diversityEnabled) chips.push({ text: 'DIV', on: true });

    const agcLabel = r.agc === 0 ? 'AGC-OFF' : (r.agc === 2 ? 'AGC-S' : 'AGC-F');
    if (chips.length < 4) {
      chips.push({ text: agcLabel, on: false });
    }
    return chips.slice(0, 4);
  }

  function formatSUnit(dBm) {
    if (K4.SpectrumScale && typeof K4.SpectrumScale.sUnitForDbm === 'function') {
      const res = K4.SpectrumScale.sUnitForDbm(dBm);
      if (typeof res === 'string') return res;
      if (res && typeof res.label === 'string') return res.label;
    }
    if (dBm <= -73) {
      return `S${clamp(Math.round((dBm + 127) / 6), 0, 9)}`;
    }
    return `S9+${Math.max(1, Math.round(dBm + 73))}`;
  }

  function dbmToPct(dBm) {
    return clamp(((dBm + 127) / 94) * 100, 0, 100);
  }

  function stepPeak(now, dbm, st) {
    if (dbm >= st.peakDbm) {
      st.peakDbm = dbm;
      st.peakAt = now;
      st.lastDecayAt = now;
      return st.peakDbm;
    }
    if (now - st.peakAt >= PEAK_HOLD_MS) {
      const start = Math.max(st.lastDecayAt, st.peakAt + PEAK_HOLD_MS);
      const dt = Math.max(0, (now - start) / 1000);
      if (dt > 0) {
        st.peakDbm = Math.max(dbm, st.peakDbm - dt * PEAK_DECAY_DB_PER_SEC);
      }
    }
    st.lastDecayAt = now;
    return st.peakDbm;
  }

  const POPOUT_CSS = `
    :root {
      color-scheme: dark;
      --bg: #090b10;
      --surface: #111622;
      --surface-2: #161d2d;
      --border: rgba(148, 163, 184, 0.16);
      --text: #f1f5f9;
      --muted: #94a3b8;
      --dim: #64748b;
      --cyan: #38bdf8;
      --green: #22c55e;
      --amber: #f59e0b;
      --red: #f43f5e;
      --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
      --sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    [hidden] { display: none !important; }
    html, body {
      width: 100%;
      height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      overflow: hidden;
      user-select: none;
      -webkit-user-select: none;
    }
    .pip-root {
      display: flex;
      flex-direction: column;
      gap: 4px;
      height: 100%;
      padding: 5px 7px;
    }
    .pip-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      min-height: 20px;
      flex: 0 0 auto;
    }
    .pip-status {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      font-size: 11px;
      color: var(--muted);
    }
    .pip-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--dim);
      flex-shrink: 0;
    }
    .pip-dot[data-status="connected"] { background: var(--green); box-shadow: 0 0 6px rgba(34, 197, 94, 0.55); }
    .pip-dot[data-status="connecting"],
    .pip-dot[data-status="authenticating"] { background: var(--amber); }
    .pip-dot[data-status="error"] { background: var(--red); }
    .pip-host {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 600;
      color: var(--text);
    }
    .pip-state-pill {
      font-family: var(--mono);
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.14);
      color: var(--cyan);
      border: 1px solid rgba(56, 189, 248, 0.3);
      letter-spacing: 0.04em;
      flex-shrink: 0;
    }
    .pip-state-pill[data-mode="tx"] {
      background: rgba(244, 63, 94, 0.22);
      color: #fda4af;
      border-color: rgba(244, 63, 94, 0.65);
    }
    .pip-state-pill[data-mode="tune"] {
      background: rgba(245, 158, 11, 0.22);
      color: #fcd34d;
      border-color: rgba(245, 158, 11, 0.65);
    }
    .pip-utc {
      font-family: var(--mono);
      font-size: 10px;
      font-weight: 600;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .pip-actions {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
    }
    .pip-btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-family: var(--mono);
      font-size: 10px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 5px;
      cursor: pointer;
      line-height: 1.2;
    }
    .pip-btn:hover:not(:disabled) { border-color: rgba(56, 189, 248, 0.55); background: var(--surface-2); }
    .pip-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .pip-btn[data-active="true"] {
      background: rgba(56, 189, 248, 0.18);
      border-color: rgba(56, 189, 248, 0.55);
      color: var(--cyan);
    }
    .pip-btn--atu[data-active="true"] {
      background: rgba(245, 158, 11, 0.28);
      border-color: rgba(245, 158, 11, 0.85);
      color: #fef3c7;
    }
    .pip-btn--ptt[data-active="true"] {
      background: rgba(244, 63, 94, 0.35);
      border-color: rgba(244, 63, 94, 0.85);
      color: #fff;
    }

    .pip-vfo-card {
      flex: 0 0 auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 4px 7px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .pip-vfo-a-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }
    .pip-vfo-a {
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--cyan);
      line-height: 1.05;
      cursor: ns-resize;
    }
    .pip-vfo-meta {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .pip-badge {
      font-family: var(--mono);
      font-size: 10px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(148, 163, 184, 0.14);
      color: var(--text);
    }
    .pip-badge--bw { color: var(--muted); font-weight: 600; }
    .pip-badge--split { background: rgba(245, 158, 11, 0.2); color: #fcd34d; }
    .pip-badge--rit { background: rgba(56, 189, 248, 0.16); color: var(--cyan); }
    .pip-badge--xit { background: rgba(245, 158, 11, 0.2); color: #fcd34d; }
    .pip-vfo-b-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 10px;
      color: var(--muted);
    }
    .pip-vfo-b-left {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pip-vfo-b-freq { color: var(--green); font-weight: 600; }
    .pip-vfo-b-row[data-dim="true"] .pip-vfo-b-freq { color: var(--dim); }
    .pip-rx-chips {
      display: flex;
      align-items: center;
      gap: 3px;
      flex-shrink: 0;
    }
    .pip-chip {
      font-family: var(--mono);
      font-size: 8.5px;
      font-weight: 700;
      padding: 1px 4px;
      border-radius: 3px;
      background: rgba(148, 163, 184, 0.12);
      color: var(--muted);
      line-height: 1.2;
      white-space: nowrap;
    }
    .pip-chip--on {
      background: rgba(56, 189, 248, 0.16);
      color: var(--cyan);
    }

    .pip-meter-card {
      flex: 0 0 auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 4px 7px;
      display: flex;
      flex-direction: column;
      gap: 0;
    }
    .pip-meter-card[data-mode="tx"] { border-color: rgba(234, 88, 12, 0.55); }
    .pip-meter-card[data-mode="tune"] { border-color: rgba(245, 158, 11, 0.55); }

    /* Consistent S-Meter presentation (matches SMeterWidget in top bar) */
    .pip-s-section { display: block; }
    .pip-s-section[hidden] { display: none; }
    .pip-s-blocks {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
      width: 100%;
    }
    .pip-s-blocks[data-dual="true"] {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .pip-s-block {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .pip-s-block[hidden] { display: none; }
    .pip-s-blocks[data-dual="true"] .pip-s-block--b {
      border-left: 1px solid var(--border);
      padding-left: 8px;
    }
    .pip-s-head {
      display: flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
      min-width: 0;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 10.5px;
      line-height: 1;
    }
    .pip-s-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      border-radius: 3px;
      font-family: var(--mono);
      font-size: 9px;
      font-weight: 800;
      line-height: 1;
      flex: 0 0 auto;
    }
    .pip-s-badge--a {
      color: #38bdf8;
      background: rgba(56, 189, 248, 0.14);
      border: 1px solid rgba(56, 189, 248, 0.42);
    }
    .pip-s-badge--b {
      color: #22c55e;
      background: rgba(34, 197, 94, 0.14);
      border: 1px solid rgba(34, 197, 94, 0.42);
    }
    .pip-s-ovf {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 14px;
      padding: 0 4px;
      border-radius: 3px;
      border: 1px solid rgba(244, 63, 94, 0.65);
      background: rgba(244, 63, 94, 0.22);
      color: #ffe4e6;
      font-size: 8.5px;
      font-weight: 800;
      letter-spacing: 0.04em;
      line-height: 1;
      flex: 0 0 auto;
    }
    .pip-s-ovf[hidden] { display: none; }
    .pip-s-val {
      margin-left: auto;
      font-weight: 700;
      color: var(--text);
    }
    .pip-s-dbm { color: var(--muted); font-weight: 500; }
    .pip-smeter-track {
      position: relative;
      width: 100%;
      height: 6px;
      border-radius: 3px;
      background: rgba(148, 163, 184, 0.14);
      overflow: hidden;
    }
    .pip-smeter-track::after {
      content: '';
      position: absolute;
      inset: 0;
      z-index: 2;
      background: repeating-linear-gradient(90deg, transparent 0 5px, rgba(9, 11, 16, 0.58) 5px 6.5px);
      pointer-events: none;
    }
    .pip-smeter-fill {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 0%;
      border-radius: 3px;
      background: linear-gradient(90deg, #14B8A6 0%, #38BDF8 55%, #FACC15 72%, #F97316 100%);
      transition: width 60ms linear;
    }
    .pip-smeter-fill--b {
      background: linear-gradient(90deg, #16A34A 0%, #22C55E 58%, #EAB308 76%, #F97316 100%);
    }
    .pip-smeter-s9 {
      position: absolute;
      left: 57.45%;
      top: 0;
      bottom: 0;
      width: 1px;
      background: rgba(248, 250, 252, 0.45);
      pointer-events: none;
      z-index: 3;
    }
    .pip-smeter-peak {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: #F8FAFC;
      border-radius: 1px;
      transform: translateX(-1px);
      pointer-events: none;
      z-index: 3;
    }
    .pip-smeter-ticks {
      display: flex;
      justify-content: space-between;
      font-family: var(--mono);
      font-size: 9px;
      color: #CBD5E1;
      line-height: 1;
    }
    .pip-smeter-tick-hi {
      color: #FACC15;
      font-weight: 700;
    }

    /* Consistent TX Meter Cluster (matches SMeterWidget TX cluster) */
    .pip-tx-section {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .pip-tx-section[hidden] { display: none; }
    .pip-tx-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 3px 10px;
    }
    .pip-tx-row {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .pip-tx-head {
      display: flex;
      justify-content: space-between;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 9.5px;
      line-height: 1;
    }
    .pip-tx-k { color: var(--muted); font-weight: 700; }
    .pip-tx-v { color: var(--text); font-weight: 700; }
    .pip-tx-track {
      position: relative;
      height: 4px;
      border-radius: 2px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }
    .pip-tx-sweet {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 57.1%;
      width: 14.3%;
      background: rgba(249, 115, 22, 0.24);
      border-left: 1px solid rgba(251, 146, 60, 0.72);
      border-right: 1px solid rgba(251, 146, 60, 0.72);
      pointer-events: none;
      z-index: 1;
    }
    .pip-tx-fill {
      position: absolute;
      inset: 0 auto 0 0;
      height: 100%;
      width: 0%;
      border-radius: 2px;
      transition: width 55ms linear, background-color 100ms ease;
    }
    .pip-tx-fill--pwr { background: linear-gradient(90deg, #EA580C 0%, #FB923C 100%); }
    .pip-tx-fill--swr { background: #22C55E; }
    .pip-tx-fill--swr[data-lvl="ok"] { background: #22C55E; }
    .pip-tx-fill--swr[data-lvl="warn"] { background: #F59E0B; }
    .pip-tx-fill--swr[data-lvl="crit"] { background: #F43F5E; }
    .pip-tx-fill--alc { background: #FB923C; }
    .pip-tx-fill--alc[data-lvl="hot"] { background: #F43F5E; }
    .pip-tx-fill--cmp { background: #F59E0B; }

    /* Last TX Cycle Sparkline / Rolling Sensor Graph Card */
    .pip-spark-card {
      flex: 1;
      min-height: 46px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 7px;
      padding: 2px 6px 3px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .pip-spark-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 9px;
      line-height: 1.1;
      min-height: 12px;
      flex: 0 0 auto;
      white-space: nowrap;
    }
    .pip-spark-left {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }
    .pip-spark-title {
      color: var(--muted);
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .pip-spark-back {
      appearance: none;
      border: 1px solid rgba(56, 189, 248, 0.35);
      background: rgba(56, 189, 248, 0.12);
      color: var(--cyan);
      font-family: var(--mono);
      font-size: 8px;
      font-weight: 700;
      padding: 0 3px;
      border-radius: 3px;
      cursor: pointer;
      line-height: 1.1;
    }
    .pip-spark-back:hover {
      background: rgba(56, 189, 248, 0.22);
      border-color: rgba(56, 189, 248, 0.65);
    }
    .pip-spark-legend {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .pip-spark-pwr { color: #FB923C; font-weight: 700; }
    .pip-spark-swr { color: var(--green); font-weight: 700; }
    .pip-spark-swr[data-lvl="warn"] { color: var(--amber); }
    .pip-spark-swr[data-lvl="crit"] { color: var(--red); }
    .pip-spark-swr[data-lvl="muted"] { color: var(--muted); }
    .pip-spark-canvas-wrap {
      position: relative;
      flex: 1;
      min-height: 26px;
      width: 100%;
    }
    .pip-spark-canvas {
      display: block;
      width: 100%;
      height: 100%;
      cursor: crosshair;
    }

    /* Dense 4x2 Interactive Metrics Grid */
    .pip-metrics-grid {
      flex: 0 0 auto;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      grid-template-rows: repeat(2, minmax(0, 1fr));
      gap: 3px;
    }
    .pip-tile {
      appearance: none;
      text-align: left;
      font: inherit;
      color: inherit;
      cursor: pointer;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 2px 5px;
      min-height: 25px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 0;
      min-width: 0;
      transition: border-color 110ms ease, background-color 110ms ease;
    }
    .pip-tile:hover:not(:disabled) {
      border-color: rgba(56, 189, 248, 0.5);
      background: var(--surface-2);
    }
    .pip-tile:disabled {
      opacity: 0.65;
      cursor: not-allowed;
    }
    .pip-tile[data-selected="true"] {
      border-color: rgba(56, 189, 248, 0.78);
      background: rgba(56, 189, 248, 0.1);
    }
    .pip-tile[data-lvl="warn"] { border-color: rgba(245, 158, 11, 0.45); }
    .pip-tile[data-lvl="crit"] { border-color: rgba(244, 63, 94, 0.55); }
    .pip-tile-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 3px;
      font-family: var(--mono);
      font-size: 8px;
      line-height: 1.1;
      white-space: nowrap;
    }
    .pip-tile-k {
      color: var(--dim);
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .pip-tile-sub {
      color: var(--muted);
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pip-tile-sub[data-tone="ok"] { color: var(--green); }
    .pip-tile-sub[data-tone="warn"] { color: var(--amber); }
    .pip-tile-sub[data-tone="accent"] { color: var(--cyan); }
    .pip-tile-v {
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 11px;
      font-weight: 700;
      color: var(--text);
      line-height: 1.1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pip-tile[data-lvl="warn"] .pip-tile-v { color: var(--amber); }
    .pip-tile[data-lvl="crit"] .pip-tile-v { color: var(--red); }
    .pip-tile[data-testid="pip-tile-pwr"][data-selected="true"] {
      border-color: rgba(251, 146, 60, 0.85);
      background: rgba(251, 146, 60, 0.12);
    }

    /* Inline TX Power Control Deck */
    .pip-spark-card[data-mode="pwr"] { border-color: rgba(251, 146, 60, 0.45); }
    .pip-spark-back[hidden] { display: none; }
    .pip-spark-swr[data-lvl="accent"] { color: var(--cyan); }
    .pip-spark-canvas-wrap[hidden] { display: none; }
    .pip-pwr-deck {
      flex: 1;
      min-height: 26px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 3px;
    }
    .pip-pwr-deck[hidden] { display: none; }
    .pip-pwr-presets {
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: 3px;
    }
    .pip-pwr-preset {
      appearance: none;
      height: 16px;
      padding: 0;
      border-radius: 3px;
      border: 1px solid rgba(148, 163, 184, 0.2);
      background: rgba(148, 163, 184, 0.08);
      color: var(--muted);
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      font-size: 9px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      transition: background-color 100ms ease, border-color 100ms ease, color 100ms ease;
    }
    .pip-pwr-preset:hover:not(:disabled) {
      color: var(--text);
      border-color: rgba(251, 146, 60, 0.55);
      background: rgba(251, 146, 60, 0.12);
    }
    .pip-pwr-preset[data-active="true"] {
      color: #FFF7ED;
      border-color: rgba(251, 146, 60, 0.9);
      background: rgba(234, 88, 12, 0.72);
    }
    .pip-pwr-preset[data-range="L"]:hover:not(:disabled) {
      border-color: rgba(56, 189, 248, 0.55);
      background: rgba(56, 189, 248, 0.12);
    }
    .pip-pwr-preset[data-range="L"][data-active="true"] {
      color: #E0F2FE;
      border-color: rgba(56, 189, 248, 0.9);
      background: rgba(2, 132, 199, 0.72);
    }
    .pip-pwr-preset:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .pip-pwr-slider-row {
      display: flex;
      align-items: center;
      gap: 5px;
      height: 18px;
    }
    .pip-pwr-step {
      appearance: none;
      width: 20px;
      height: 16px;
      padding: 0;
      border-radius: 3px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: rgba(148, 163, 184, 0.1);
      color: var(--text);
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      cursor: pointer;
      flex: 0 0 auto;
    }
    .pip-pwr-step:hover:not(:disabled) {
      border-color: rgba(251, 146, 60, 0.6);
      background: rgba(251, 146, 60, 0.15);
    }
    .pip-pwr-step:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .pip-pwr-slider-wrap {
      position: relative;
      flex: 1;
      height: 18px;
      display: flex;
      align-items: center;
      min-width: 0;
    }
    .pip-pwr-rail {
      position: absolute;
      left: 0;
      right: 0;
      height: 5px;
      border-radius: 3px;
      background: rgba(148, 163, 184, 0.18);
      overflow: hidden;
      pointer-events: none;
    }
    .pip-pwr-fill {
      height: 100%;
      width: 0%;
      border-radius: 3px;
      background: linear-gradient(90deg, #F59E0B 0%, #FB923C 100%);
    }
    .pip-pwr-fill[data-range="L"] {
      background: linear-gradient(90deg, #0284C7 0%, #38BDF8 100%);
    }
    .pip-pwr-midtick {
      position: absolute;
      left: 50%;
      top: 2px;
      bottom: 2px;
      width: 1px;
      background: rgba(241, 245, 249, 0.42);
      pointer-events: none;
    }
    .pip-pwr-range {
      position: relative;
      width: 100%;
      height: 18px;
      margin: 0;
      background: transparent;
      appearance: none;
      -webkit-appearance: none;
      cursor: pointer;
      z-index: 1;
    }
    .pip-pwr-range:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .pip-pwr-range::-webkit-slider-runnable-track {
      height: 5px;
      background: transparent;
      border-radius: 3px;
    }
    .pip-pwr-range::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 12px;
      height: 12px;
      margin-top: -3.5px;
      border-radius: 50%;
      background: #F8FAFC;
      border: 2px solid #FB923C;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    }
    .pip-pwr-range[data-range="L"]::-webkit-slider-thumb {
      border-color: #38BDF8;
    }
    .pip-pwr-range::-moz-range-track {
      height: 5px;
      background: transparent;
      border-radius: 3px;
    }
    .pip-pwr-range::-moz-range-thumb {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: #F8FAFC;
      border: 2px solid #FB923C;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
    }
    .pip-pwr-range[data-range="L"]::-moz-range-thumb {
      border-color: #38BDF8;
    }
  `;

  /**
   * Always-on-top Document Picture-in-Picture (with popup fallback) mini-rig readout
   * displaying VFO A/B, S-meter, 4-bar TX meters (PWR/SWR/ALC/CMP), key DC/PA metrics,
   * and quick Audio Mute + Hold-PTT controls.
   */
  class PopoutView {
    constructor(opts = {}) {
      this._getSnapshot = typeof opts.getSnapshot === 'function' ? opts.getSnapshot : () => ({});
      this._getAudioDiag = typeof opts.getAudioDiag === 'function' ? opts.getAudioDiag : () => ({});
      this._onToggleMute = typeof opts.onToggleMute === 'function' ? opts.onToggleMute : null;
      this._onPttStart = typeof opts.onPttStart === 'function' ? opts.onPttStart : null;
      this._onPttEnd = typeof opts.onPttEnd === 'function' ? opts.onPttEnd : null;
      this._onAtuTune = typeof opts.onAtuTune === 'function' ? opts.onAtuTune : null;
      this._onCycleAntenna = typeof opts.onCycleAntenna === 'function' ? opts.onCycleAntenna : null;
      this._onSetPower = typeof opts.onSetPower === 'function' ? opts.onSetPower : null;
      this._getSensorHistory = typeof opts.getSensorHistory === 'function' ? opts.getSensorHistory : null;
      this._onStepVfo = typeof opts.onStepVfo === 'function' ? opts.onStepVfo : null;
      this._onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;

      this._win = null;
      this._refs = null;
      this._peakA = { peakDbm: -127, peakAt: 0, lastDecayAt: 0 };
      this._peakB = { peakDbm: -127, peakAt: 0, lastDecayAt: 0 };
      this._pttHeld = false;
      this._rafId = 0;
      this._pendingRender = false;
      this._lastSnapshot = null;
      this._lastAudioDiag = null;
      this._lastChipKey = '';
      this._lastSparkKey = '';
      this._selectedGraph = 'tx';
      this._graphHover = null;
      this._graphHoverReadout = null;
      this._lastLiveSparkAt = 0;
      this._pwrDragging = false;
      this._pwrDraftWatts = null;
      this._pwrLastSentAt = 0;
      this._pwrLastSentWatts = null;
      this._pwrPendingWatts = null;
      this._pwrSendTimer = 0;
      this._pwrHoldUntil = 0;
      this._liveSparkTimer = 0;
      this._lastTxSwrScale = null;
      this._lastTxSwrSegments = null;
    }

    static isDocumentPipSupported() {
      return Boolean(
        globalThis.documentPictureInPicture &&
        typeof globalThis.documentPictureInPicture.requestWindow === 'function'
      );
    }

    isOpen() {
      return Boolean(this._win && !this._win.closed);
    }

    async toggle() {
      if (this.isOpen()) {
        this.close();
        return false;
      }
      return this.open();
    }

    async open() {
      if (this.isOpen()) {
        try {
          this._win.focus();
        } catch (_) {}
        return true;
      }

      let win = null;
      if (PopoutView.isDocumentPipSupported()) {
        win = await globalThis.documentPictureInPicture.requestWindow({
          width: 404,
          height: 252,
        });
      } else if (typeof globalThis.open === 'function') {
        win = globalThis.open('', 'k4-mini-rig', 'popup=yes,width=404,height=252');
      }
      if (!win) {
        return false;
      }

      this._mountInto(win);
      if (this._onStateChange) this._onStateChange(true);
      this.update(this._getSnapshot(), this._getAudioDiag(), true);
      return true;
    }

    close() {
      const win = this._win;
      this._teardownRefs();
      if (win && !win.closed) {
        try {
          win.close();
        } catch (_) {}
      }
    }

    _clearPowerTimer() {
      if (this._pwrSendTimer) {
        clearTimeout(this._pwrSendTimer);
        this._pwrSendTimer = 0;
      }
    }

    _currentPowerWatts() {
      if (this._pwrDraftWatts !== null && (this._pwrDragging || Date.now() < this._pwrHoldUntil)) {
        return this._pwrDraftWatts;
      }
      const snap = this._lastSnapshot || this._getSnapshot() || {};
      return quantizePower(snap.powerWatts !== undefined ? snap.powerWatts : snap.txPowerWatts);
    }

    _emitPower(rawWatts, immediate = false) {
      if (!this._onSetPower) return;
      const w = quantizePower(rawWatts);
      const now = Date.now();
      this._pwrDraftWatts = w;
      this._pwrHoldUntil = now + 350;

      const sendNow = (val) => {
        const ts = Date.now();
        if (this._pwrLastSentWatts === val && (ts - this._pwrLastSentAt < 150)) return;
        this._pwrLastSentWatts = val;
        this._pwrLastSentAt = ts;
        this._pwrPendingWatts = null;
        this._onSetPower(val);
      };

      if (immediate) {
        this._clearPowerTimer();
        sendNow(w);
        return;
      }

      if (now - this._pwrLastSentAt >= 80) {
        this._clearPowerTimer();
        sendNow(w);
        return;
      }

      this._pwrPendingWatts = w;
      if (!this._pwrSendTimer) {
        const wait = Math.max(10, 80 - (now - this._pwrLastSentAt));
        this._pwrSendTimer = setTimeout(() => {
          this._pwrSendTimer = 0;
          if (!this.isOpen() || this._pwrPendingWatts === null) return;
          sendNow(this._pwrPendingWatts);
        }, wait);
      }
    }

    _clearLiveSparkTimer() {
      if (this._liveSparkTimer) {
        clearTimeout(this._liveSparkTimer);
        this._liveSparkTimer = 0;
      }
    }

    _teardownRefs() {
      if (this._pttHeld) {
        this._pttHeld = false;
        if (this._onPttEnd) this._onPttEnd();
      }
      this._clearPowerTimer();
      this._clearLiveSparkTimer();
      this._pwrDragging = false;
      this._pwrDraftWatts = null;
      this._pwrPendingWatts = null;
      this._pwrLastSentWatts = null;
      this._pwrHoldUntil = 0;
      if (this._rafId && this._win && typeof this._win.cancelAnimationFrame === 'function') {
        try {
          this._win.cancelAnimationFrame(this._rafId);
        } catch (_) {}
      }
      this._rafId = 0;
      this._pendingRender = false;
      this._lastChipKey = '';
      this._lastSparkKey = '';
      this._graphHover = null;
      this._graphHoverReadout = null;
      this._lastLiveSparkAt = 0;
      this._lastTxSwrScale = null;
      this._lastTxSwrSegments = null;
      const wasOpen = Boolean(this._win);
      this._win = null;
      this._refs = null;
      if (wasOpen && this._onStateChange) {
        this._onStateChange(false);
      }
    }

    _mountInto(win) {
      this._win = win;
      this._lastChipKey = '';
      const doc = win.document;
      doc.title = 'K4 Mini-Rig';
      if (doc.head) {
        doc.head.innerHTML = '';
        const style = doc.createElement('style');
        style.textContent = POPOUT_CSS;
        doc.head.appendChild(style);
      }
      doc.body.innerHTML = '';

      const el = (tag, cls, text) => {
        const n = doc.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
      };

      const root = el('div', 'pip-root');

      // 1. Header
      const head = el('div', 'pip-head');
      const statusWrap = el('div', 'pip-status');
      const dot = el('span', 'pip-dot');
      const host = el('span', 'pip-host', 'Disconnected');
      const statePill = el('span', 'pip-state-pill', 'RX');
      statePill.dataset.testid = 'pip-state-pill';
      const utcEl = el('span', 'pip-utc', '--:--Z');
      utcEl.dataset.testid = 'pip-utc';
      statusWrap.append(dot, host, statePill, utcEl);

      const actions = el('div', 'pip-actions');
      const muteBtn = el('button', 'pip-btn', 'MUTE');
      muteBtn.type = 'button';
      muteBtn.dataset.testid = 'pip-mute-btn';
      muteBtn.addEventListener('click', () => {
        if (this._onToggleMute) this._onToggleMute();
      });

      const pttBtn = el('button', 'pip-btn pip-btn--ptt', 'PTT');
      pttBtn.type = 'button';
      pttBtn.dataset.testid = 'pip-ptt-btn';
      pttBtn.disabled = true;
      const releasePtt = () => {
        if (!this._pttHeld) return;
        this._pttHeld = false;
        pttBtn.dataset.active = 'false';
        if (this._onPttEnd) this._onPttEnd();
      };
      pttBtn.addEventListener('pointerdown', (e) => {
        if (pttBtn.disabled || e.button !== 0) return;
        e.preventDefault();
        this._pttHeld = true;
        pttBtn.dataset.active = 'true';
        try { pttBtn.setPointerCapture(e.pointerId); } catch (_) {}
        if (this._onPttStart) this._onPttStart();
      });
      pttBtn.addEventListener('pointerup', releasePtt);
      pttBtn.addEventListener('pointercancel', releasePtt);
      pttBtn.addEventListener('lostpointercapture', releasePtt);

      const atuBtn = el('button', 'pip-btn pip-btn--atu', 'ATU');
      atuBtn.type = 'button';
      atuBtn.dataset.testid = 'pip-atu-btn';
      atuBtn.disabled = true;
      atuBtn.addEventListener('click', () => {
        if (!atuBtn.disabled && this._onAtuTune) this._onAtuTune();
      });

      actions.append(muteBtn, atuBtn, pttBtn);
      head.append(statusWrap, actions);

      // 2. VFO Card
      const vfoCard = el('div', 'pip-vfo-card');
      const vfoARow = el('div', 'pip-vfo-a-row');
      const vfoAFreq = el('div', 'pip-vfo-a', '14.074.000');
      vfoAFreq.dataset.testid = 'pip-vfo-a';
      vfoAFreq.title = 'Scroll to tune VFO A';
      vfoAFreq.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (!this._onStepVfo) return;
        const dir = e.deltaY < 0 ? 1 : -1;
        this._onStepVfo('A', dir, Boolean(e.shiftKey));
      }, { passive: false });

      const vfoMeta = el('div', 'pip-vfo-meta');
      const modeBadge = el('span', 'pip-badge', 'USB');
      const bwBadge = el('span', 'pip-badge pip-badge--bw', '2.4k');
      const splitBadge = el('span', 'pip-badge pip-badge--split', 'SPLIT');
      splitBadge.hidden = true;
      const ritBadge = el('span', 'pip-badge pip-badge--rit', 'RIT');
      ritBadge.hidden = true;
      const xitBadge = el('span', 'pip-badge pip-badge--xit', 'XIT');
      xitBadge.hidden = true;
      vfoMeta.append(modeBadge, bwBadge, splitBadge, ritBadge, xitBadge);
      vfoARow.append(vfoAFreq, vfoMeta);

      const vfoBRow = el('div', 'pip-vfo-b-row');
      const vfoBLeft = el('div', 'pip-vfo-b-left');
      const vfoBFreq = el('span', 'pip-vfo-b-freq', 'B 14.074.000');
      vfoBFreq.dataset.testid = 'pip-vfo-b';
      const vfoBMeta = el('span', '', 'SUB OFF');
      vfoBLeft.append(vfoBFreq, vfoBMeta);
      const rxChips = el('div', 'pip-rx-chips');
      rxChips.dataset.testid = 'pip-rx-chips';
      vfoBRow.append(vfoBLeft, rxChips);
      vfoCard.append(vfoARow, vfoBRow);

      // 3. S-Meter / TX-Meter Swappable Card (consistent with SMeterWidget)
      const meterCard = el('div', 'pip-meter-card');

      const makeRxMeterBlock = (rx) => {
        const isB = rx === 'B';
        const suffix = isB ? 'b' : 'a';
        const block = el('div', `pip-s-block pip-s-block--${suffix}`);
        block.dataset.testid = isB ? 'pip-smeter-b' : 'pip-smeter-a';
        if (isB) block.hidden = true;

        const mHead = el('div', 'pip-s-head');
        const badge = el('span', `pip-s-badge pip-s-badge--${suffix}`, rx);
        const ovf = el('span', 'pip-s-ovf', 'OVF');
        ovf.dataset.testid = isB ? 'pip-smeter-b-ovf' : 'pip-smeter-ovf';
        ovf.hidden = true;
        const val = el('span', 'pip-s-val');
        val.dataset.testid = isB ? 'pip-smeter-b-val' : 'pip-smeter-val';
        const unit = el('span', '', 'S0');
        const dbm = el('span', 'pip-s-dbm', ' · -127 dBm');
        val.append(unit, dbm);
        mHead.append(badge, ovf, val);

        const track = el('div', 'pip-smeter-track');
        const s9 = el('div', 'pip-smeter-s9');
        const fill = el('div', isB ? 'pip-smeter-fill pip-smeter-fill--b' : 'pip-smeter-fill');
        const peak = el('div', 'pip-smeter-peak');
        peak.style.left = '0%';
        track.append(s9, fill, peak);

        const ticks = el('div', 'pip-smeter-ticks');
        for (let i = 0; i < S_TICK_LABELS.length; i++) {
          const t = S_TICK_LABELS[i];
          ticks.appendChild(el('span', i >= 2 ? 'pip-smeter-tick-hi' : '', t));
        }

        block.append(mHead, track, ticks);
        return { root: block, ovf, unit, dbm, fill, peak };
      };

      const sSection = el('div', 'pip-s-section');
      sSection.dataset.testid = 'pip-smeter-section';
      const sBlocks = el('div', 'pip-s-blocks');
      sBlocks.dataset.testid = 'pip-smeter-blocks';
      sBlocks.dataset.dual = 'false';
      const sBlockA = makeRxMeterBlock('A');
      const sBlockB = makeRxMeterBlock('B');
      sBlocks.append(sBlockA.root, sBlockB.root);
      sSection.appendChild(sBlocks);

      const txSection = el('div', 'pip-tx-section');
      txSection.dataset.testid = 'pip-tx-section';
      txSection.hidden = true;

      const txGrid = el('div', 'pip-tx-grid');
      txGrid.dataset.testid = 'pip-tx-meters';
      const makeTxBar = (key, label, fillCls, withSweetSpot) => {
        const row = el('div', 'pip-tx-row');
        const h = el('div', 'pip-tx-head');
        const k = el('span', 'pip-tx-k', label);
        const v = el('span', 'pip-tx-v', '—');
        v.dataset.testid = `pip-tx-${key}`;
        h.append(k, v);
        const tr = el('div', 'pip-tx-track');
        if (withSweetSpot) {
          tr.appendChild(el('div', 'pip-tx-sweet'));
        }
        const fl = el('div', `pip-tx-fill ${fillCls}`);
        tr.appendChild(fl);
        row.append(h, tr);
        txGrid.appendChild(row);
        return { v, fl };
      };
      const txBars = {
        pwr: makeTxBar('pwr', 'PWR', 'pip-tx-fill--pwr', false),
        swr: makeTxBar('swr', 'SWR', 'pip-tx-fill--swr', false),
        alc: makeTxBar('alc', 'ALC', 'pip-tx-fill--alc', true),
        cmp: makeTxBar('cmp', 'CMP', 'pip-tx-fill--cmp', false),
      };
      txSection.appendChild(txGrid);

      meterCard.append(sSection, txSection);

      // 4. Dense 8-Tile Interactive Metrics Grid
      const metricsGrid = el('div', 'pip-metrics-grid');
      metricsGrid.dataset.testid = 'pip-metrics-grid';
      const makeTile = (key, label, opts = {}) => {
        const tile = doc.createElement('button');
        tile.type = 'button';
        tile.className = 'pip-tile';
        tile.dataset.testid = `pip-tile-${key}`;
        if (opts.title) tile.title = opts.title;
        const top = el('div', 'pip-tile-top');
        const k = el('span', 'pip-tile-k', label);
        const sub = el('span', 'pip-tile-sub', '');
        top.append(k, sub);
        const v = el('div', 'pip-tile-v', '—');
        tile.append(top, v);
        if (typeof opts.onClick === 'function') {
          tile.addEventListener('click', () => {
            if (!tile.disabled) opts.onClick();
          });
        }
        metricsGrid.appendChild(tile);
        return { tile, sub, v };
      };
      const selectGraph = (graphKey, toggleBackToTx = true) => {
        this._selectedGraph = (toggleBackToTx && this._selectedGraph === graphKey) ? 'tx' : graphKey;
        this._graphHover = null;
        this._graphHoverReadout = null;
        this._lastSparkKey = '';
        this._renderNow();
      };
      const tiles = {
        ant: makeTile('ant', 'ANT', {
          title: 'Click to cycle TX antenna (ANT 1 → 2 → 3)',
          onClick: () => {
            if (this._onCycleAntenna) this._onCycleAntenna();
          },
        }),
        pwr: makeTile('pwr', 'TX SET', {
          title: 'Click to adjust TX power (0.1–110 W)',
          onClick: () => selectGraph('pwr', true),
        }),
        swr: makeTile('swr', 'SWR', {
          title: 'Click to view TX Power & SWR graph',
          onClick: () => selectGraph('tx', false),
        }),
        rtt: makeTile('rtt', 'LINK', {
          title: 'Click to view 3-min Network RTT & Audio Buffer graph',
          onClick: () => selectGraph('rtt', true),
        }),
        volts: makeTile('volts', 'SUPPLY', {
          title: 'Click to view 3-min Supply Voltage graph',
          onClick: () => selectGraph('vs', true),
        }),
        amps: makeTile('amps', 'CURRENT', {
          title: 'Click to view 3-min Supply Current graph',
          onClick: () => selectGraph('is', true),
        }),
        pa: makeTile('pa', 'PA TEMP', {
          title: 'Click to view 3-min PA / LPA Temp graph',
          onClick: () => selectGraph('pt', true),
        }),
        sys: makeTile('sys', 'SYS TEMP', {
          title: 'Click to view 3-min System Temp graph',
          onClick: () => selectGraph('sys', true),
        }),
      };

      // 4. Interactive Sparkline / Rolling Sensor Graph Card
      const sparkCard = el('div', 'pip-spark-card');
      sparkCard.dataset.testid = 'pip-tx-spark-card';
      const sparkHead = el('div', 'pip-spark-head');
      const sparkLeft = el('div', 'pip-spark-left');
      const sparkTitle = el('span', 'pip-spark-title', 'LAST TX');
      sparkTitle.dataset.testid = 'pip-spark-title';
      const sparkBackBtn = el('button', 'pip-spark-back', 'TX');
      sparkBackBtn.type = 'button';
      sparkBackBtn.dataset.testid = 'pip-spark-back';
      sparkBackBtn.title = 'Return to TX Power / SWR graph';
      sparkBackBtn.hidden = true;
      sparkBackBtn.addEventListener('click', () => selectGraph('tx', false));
      sparkLeft.append(sparkTitle, sparkBackBtn);

      const sparkLegend = el('div', 'pip-spark-legend');
      const sparkPwr = el('span', 'pip-spark-pwr', 'PWR —');
      sparkPwr.dataset.testid = 'pip-spark-pwr';
      const sparkSwr = el('span', 'pip-spark-swr', 'AVG SWR —');
      sparkSwr.dataset.testid = 'pip-spark-swr';
      sparkSwr.dataset.lvl = 'muted';
      sparkLegend.append(sparkPwr, sparkSwr);
      sparkHead.append(sparkLeft, sparkLegend);

      const sparkCanvasWrap = el('div', 'pip-spark-canvas-wrap');
      const sparkCanvas = doc.createElement('canvas');
      sparkCanvas.className = 'pip-spark-canvas';
      sparkCanvas.dataset.testid = 'pip-tx-sparkline';
      const updateHoverFromEvent = (e) => {
        const rect = typeof sparkCanvas.getBoundingClientRect === 'function'
          ? sparkCanvas.getBoundingClientRect()
          : { left: 0, top: 0, width: 0, height: 0 };
        const x = rect.width > 0 && Number.isFinite(e.clientX)
          ? (e.clientX - rect.left)
          : (Number.isFinite(e.offsetX) ? e.offsetX : 0);
        const y = rect.height > 0 && Number.isFinite(e.clientY)
          ? (e.clientY - rect.top)
          : (Number.isFinite(e.offsetY) ? e.offsetY : 0);
        this._graphHover = { x, y };
        this._lastSparkKey = '';
        this._renderNow();
      };
      sparkCanvas.addEventListener('pointermove', updateHoverFromEvent);
      sparkCanvas.addEventListener('pointerdown', updateHoverFromEvent);
      sparkCanvas.addEventListener('pointerleave', () => {
        this._graphHover = null;
        this._graphHoverReadout = null;
        this._lastSparkKey = '';
        this._renderNow();
      });
      sparkCanvasWrap.appendChild(sparkCanvas);

      // Inline TX Power Control Deck (occupies sparkCard slot when TX SET is selected)
      const pwrDeck = el('div', 'pip-pwr-deck');
      pwrDeck.dataset.testid = 'pip-pwr-deck';
      pwrDeck.hidden = true;

      const pwrPresetsWrap = el('div', 'pip-pwr-presets');
      const pwrPresets = POWER_PRESETS.map((w) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'pip-pwr-preset';
        b.textContent = `${w}W`;
        b.dataset.watts = String(w);
        b.dataset.range = w <= 10 ? 'L' : 'H';
        b.dataset.testid = `pip-pwr-preset-${w}`;
        b.addEventListener('click', () => {
          if (b.disabled) return;
          this._emitPower(w, true);
          this._renderNow();
        });
        pwrPresetsWrap.appendChild(b);
        return { watts: w, btn: b };
      });

      const pwrSliderRow = el('div', 'pip-pwr-slider-row');
      const makeStepBtn = (label, dir, testid, title) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'pip-pwr-step';
        b.textContent = label;
        b.dataset.testid = testid;
        b.title = title;
        b.addEventListener('click', (e) => {
          if (b.disabled) return;
          const next = stepPowerWatts(this._currentPowerWatts(), dir, Boolean(e.shiftKey));
          this._emitPower(next, true);
          this._renderNow();
        });
        return b;
      };
      const pwrDecBtn = makeStepBtn('−', -1, 'pip-pwr-dec', 'Decrease TX power (Shift: fine)');
      const pwrIncBtn = makeStepBtn('+', 1, 'pip-pwr-inc', 'Increase TX power (Shift: fine)');

      const pwrSliderWrap = el('div', 'pip-pwr-slider-wrap');
      const pwrRail = el('div', 'pip-pwr-rail');
      const pwrFill = el('div', 'pip-pwr-fill');
      pwrRail.appendChild(pwrFill);
      const pwrMidtick = el('div', 'pip-pwr-midtick');
      const pwrRange = doc.createElement('input');
      pwrRange.type = 'range';
      pwrRange.className = 'pip-pwr-range';
      pwrRange.min = '0';
      pwrRange.max = '199';
      pwrRange.step = '1';
      pwrRange.setAttribute('aria-label', 'TX Power');
      pwrRange.dataset.testid = 'pip-pwr-slider';
      pwrRange.addEventListener('pointerdown', () => {
        this._pwrDragging = true;
      });
      pwrRange.addEventListener('input', () => {
        if (pwrRange.disabled) return;
        this._emitPower(indexToPowerWatts(pwrRange.value), false);
        this._renderNow();
      });
      pwrRange.addEventListener('change', () => {
        this._pwrDragging = false;
        if (pwrRange.disabled) return;
        this._emitPower(indexToPowerWatts(pwrRange.value), true);
        this._renderNow();
      });
      const finishPwrDrag = () => {
        if (!this._pwrDragging) return;
        this._pwrDragging = false;
        if (!pwrRange.disabled) {
          this._emitPower(indexToPowerWatts(pwrRange.value), true);
          this._renderNow();
        }
      };
      pwrRange.addEventListener('pointerup', finishPwrDrag);
      pwrRange.addEventListener('pointercancel', finishPwrDrag);

      pwrSliderWrap.append(pwrRail, pwrMidtick, pwrRange);
      pwrSliderRow.append(pwrDecBtn, pwrSliderWrap, pwrIncBtn);

      pwrDeck.addEventListener('wheel', (e) => {
        if (pwrRange.disabled) return;
        e.preventDefault();
        const next = stepPowerWatts(this._currentPowerWatts(), e.deltaY < 0 ? 1 : -1, Boolean(e.shiftKey));
        this._emitPower(next, true);
        this._renderNow();
      }, { passive: false });

      pwrDeck.append(pwrPresetsWrap, pwrSliderRow);
      sparkCard.append(sparkHead, sparkCanvasWrap, pwrDeck);

      root.append(head, vfoCard, meterCard, sparkCard, metricsGrid);
      doc.body.appendChild(root);

      this._refs = {
        doc,
        root,
        meterCard,
        sSection, sBlocks, sBlockA, sBlockB,
        txSection,
        sparkCard, sparkTitle, sparkBackBtn, sparkPwr, sparkSwr, sparkCanvasWrap, sparkCanvas,
        pwrDeck, pwrPresets, pwrDecBtn, pwrIncBtn, pwrRange, pwrFill,
        dot, host, statePill, utcEl, muteBtn, atuBtn, pttBtn,
        vfoAFreq, modeBadge, bwBadge, splitBadge, ritBadge, xitBadge,
        vfoBRow, vfoBFreq, vfoBMeta, rxChips,
        txGrid, txBars,
        tiles,
      };

      const onClose = () => this._teardownRefs();
      win.addEventListener('pagehide', onClose, { once: true });
      win.addEventListener('beforeunload', onClose, { once: true });
      win.addEventListener('blur', releasePtt);
      win.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this._selectedGraph === 'pwr') {
          selectGraph('tx', false);
        }
      });
      win.addEventListener('resize', () => {
        this._lastSparkKey = '';
        if (this.isOpen()) this._renderNow();
      });
    }

    update(snapshot, audioDiag, immediate = false) {
      if (!this.isOpen() || !this._refs) return;
      this._lastSnapshot = snapshot || this._getSnapshot();
      this._lastAudioDiag = audioDiag || this._getAudioDiag();
      if (immediate) {
        this._renderNow();
        return;
      }
      if (this._pendingRender) return;
      this._pendingRender = true;
      const win = this._win;
      if (win && typeof win.requestAnimationFrame === 'function') {
        this._rafId = win.requestAnimationFrame(() => {
          this._rafId = 0;
          this._pendingRender = false;
          this._renderNow();
        });
      } else {
        this._pendingRender = false;
        this._renderNow();
      }
    }

    _renderNow() {
      if (!this.isOpen() || !this._refs) return;
      const snap = this._lastSnapshot || this._getSnapshot() || {};
      const aDiag = this._lastAudioDiag || this._getAudioDiag() || {};
      const r = this._refs;

      const conn = snap.connection || {};
      const status = conn.status || 'disconnected';
      const connected = status === 'connected';
      r.dot.dataset.status = status;
      r.host.textContent = connected
        ? (conn.radioId || 'K4')
        : (status === 'connecting' || status === 'authenticating' ? 'Connecting…' : 'Disconnected');
      r.utcEl.textContent = formatUtcHm();

      const txActive = Boolean(snap.txActive);
      const atuTuning = Boolean(snap.atuTuning);
      const txOrTune = Boolean(txActive || atuTuning || snap.isTransmitting);
      const isTest = Boolean(snap.txTestMode || snap.txPosture === 'tx-test');
      if (atuTuning) {
        r.statePill.textContent = 'TUNE';
        r.statePill.dataset.mode = 'tune';
      } else if (txActive) {
        r.statePill.textContent = isTest ? 'TEST' : 'TX';
        r.statePill.dataset.mode = 'tx';
      } else {
        r.statePill.textContent = 'RX';
        r.statePill.dataset.mode = 'rx';
      }

      const muted = aDiag.muted !== false;
      r.muteBtn.textContent = muted ? 'UNMUTE' : 'AUDIO ON';
      r.muteBtn.dataset.active = muted ? 'false' : 'true';

      const isDemo = Boolean(conn.wsUrl && String(conn.wsUrl).startsWith('demo://'));
      const canTx = connected && !isDemo && !snap.txInhibit && Boolean(this._onPttStart);
      r.pttBtn.disabled = !canTx;
      if (!canTx && this._pttHeld) {
        this._pttHeld = false;
        r.pttBtn.dataset.active = 'false';
      }

      r.atuBtn.hidden = snap.hasAtu === false;
      const canAtu = connected && !isDemo && !snap.txInhibit && snap.hasAtu !== false && Boolean(this._onAtuTune) && (!txActive || atuTuning);
      r.atuBtn.disabled = !canAtu;
      r.atuBtn.textContent = atuTuning ? 'STOP' : 'ATU';
      r.atuBtn.dataset.active = atuTuning ? 'true' : 'false';
      r.atuBtn.title = atuTuning
        ? 'Click to abort ATU Tune'
        : 'Click to ATU Tune (tap again within 5s for Full Search)';

      // VFO A & B
      const rxA = snap.rxA || {};
      const rxB = snap.rxB || {};
      const split = Boolean(snap.splitEnabled !== undefined ? snap.splitEnabled : snap.split);
      r.vfoAFreq.textContent = formatFreqMHz(rxA.freqHz);
      r.modeBadge.textContent = formatMode(rxA);
      const bwTxt = formatBw(rxA.bwHz);
      r.bwBadge.textContent = bwTxt;
      r.bwBadge.hidden = !bwTxt;
      r.splitBadge.hidden = !split;
      const ritOn = Boolean(rxA.ritOn);
      const ritHz = Math.round(Number(rxA.ritOffsetHz !== undefined ? rxA.ritOffsetHz : rxA.ritHz) || 0);
      r.ritBadge.hidden = !ritOn;
      if (ritOn) {
        r.ritBadge.textContent = `RIT ${ritHz >= 0 ? '+' : ''}${ritHz}`;
      }
      r.xitBadge.hidden = !snap.xitEnabled;

      const subOn = Boolean(snap.subRxEnabled);
      r.root.dataset.sub = subOn ? 'true' : 'false';
      r.vfoBFreq.textContent = `B ${formatFreqMHz(rxB.freqHz)}`;
      r.vfoBMeta.textContent = subOn
        ? `${formatMode(rxB)} ${formatBw(rxB.bwHz)}`.trim()
        : (split ? `TX ${formatMode(rxB)}` : 'SUB OFF');
      r.vfoBRow.dataset.dim = (subOn || split) ? 'false' : 'true';

      // Compact RX-A DSP/RF status chips (dirty-checked)
      const chips = formatRxChips(rxA, snap);
      const chipKey = chips.map((c) => `${c.text}:${c.on ? 1 : 0}`).join('|');
      if (chipKey !== this._lastChipKey) {
        this._lastChipKey = chipKey;
        r.rxChips.textContent = '';
        for (let i = 0; i < chips.length; i++) {
          const c = chips[i];
          const elChip = r.doc.createElement('span');
          elChip.className = c.on ? 'pip-chip pip-chip--on' : 'pip-chip';
          elChip.textContent = c.text;
          r.rxChips.appendChild(elChip);
        }
      }

      // Swap S-meter(s) and TX meters in place (matching main UI & K4 front panel)
      const tm = snap.txMeters || {};
      const fwd = Number(tm.fwdWatts) || 0;
      const pkFwd = Number(tm.peakFwdWatts) || 0;
      const liveSwr = Number(tm.swr) >= 1.0 ? Number(tm.swr) : null;
      const pkSwr = Number(tm.peakSwr) >= 1.0 ? Number(tm.peakSwr) : null;
      const atuSwr = Number(snap.atuMatchedSwr) >= 1.0 ? Number(snap.atuMatchedSwr) : null;
      const txDisplaySwr = liveSwr || pkSwr || atuSwr || 1.0;
      const alc = Number(tm.alcBars) || 0;
      const cmp = Number(tm.compDb) || 0;
      const powerRange = snap.powerRange || snap.txPowerRange;
      const powerWatts = Number(snap.powerWatts !== undefined ? snap.powerWatts : snap.txPowerWatts) || 0;
      const qrp = powerRange === 'L' || (powerWatts > 0 && powerWatts <= 10);
      const maxPwr = qrp ? 10 : 110;

      r.meterCard.dataset.mode = (atuTuning || (txActive && isTest)) ? 'tune' : (txOrTune ? 'tx' : 'rx');
      r.sSection.hidden = txOrTune;
      r.txSection.hidden = !txOrTune;

      if (!txOrTune) {
        const now = performance.now();
        r.sBlocks.dataset.dual = subOn ? 'true' : 'false';

        const updateRxBlock = (blk, rxState, peakState) => {
          const rawDbm = Number.isFinite(rxState.sMeterDbm) ? rxState.sMeterDbm : -127;
          const peakDbm = stepPeak(now, rawDbm, peakState);
          blk.ovf.hidden = !rxState.adcOverflow;
          blk.unit.textContent = formatSUnit(rawDbm);
          blk.dbm.textContent = ` · ${Math.round(rawDbm)} dBm`;
          blk.fill.style.width = `${dbmToPct(rawDbm).toFixed(1)}%`;
          blk.peak.style.left = `${dbmToPct(peakDbm).toFixed(1)}%`;
        };

        updateRxBlock(r.sBlockA, rxA, this._peakA);
        r.sBlockB.root.hidden = !subOn;
        if (subOn) {
          updateRxBlock(r.sBlockB, rxB, this._peakB);
        } else {
          r.sBlockB.ovf.hidden = true;
        }
      } else {
        const shownPwr = (isTest && txActive) ? 0 : fwd;
        r.txBars.pwr.v.textContent = (isTest && txActive)
          ? '0.0W'
          : (fwd >= 10 ? `${fwd.toFixed(0)}W` : `${fwd.toFixed(1)}W`);
        r.txBars.pwr.fl.style.width = `${clamp((shownPwr / maxPwr) * 100, 0, 100).toFixed(1)}%`;
        r.txBars.pwr.fl.dataset.lvl = '';

        r.txBars.swr.v.textContent = `${txDisplaySwr.toFixed(2)}:1`;
        r.txBars.swr.fl.style.width = `${clamp(((txDisplaySwr - 1.0) / 2.5) * 100, 0, 100).toFixed(1)}%`;
        r.txBars.swr.fl.dataset.lvl = txDisplaySwr > 2.5 ? 'crit' : (txDisplaySwr > 1.5 ? 'warn' : 'ok');

        r.txBars.alc.v.textContent = `${Math.round(alc)}/7`;
        r.txBars.alc.fl.style.width = `${clamp((alc / 7) * 100, 0, 100).toFixed(1)}%`;
        r.txBars.alc.fl.dataset.lvl = alc > 5.5 ? 'hot' : '';

        r.txBars.cmp.v.textContent = `${Math.round(cmp)}dB`;
        r.txBars.cmp.fl.style.width = `${clamp((cmp / 30) * 100, 0, 100).toFixed(1)}%`;
        r.txBars.cmp.fl.dataset.lvl = '';
      }

      // 8-Tile Rig & Telemetry Metrics Grid
      const tel = snap.telemetry || {};
      const vs = tel.supplyVolts != null ? Number(tel.supplyVolts) : null;
      const sag = tel.txVoltDrop != null ? Number(tel.txVoltDrop) : 0;
      const amps = tel.totalAmps != null ? Number(tel.totalAmps) : (tel.supplyAmps != null ? Number(tel.supplyAmps) : null);
      const peakIs = tel.peakSupplyAmps != null ? Number(tel.peakSupplyAmps) : null;
      const paAmps = tel.paAmps != null ? Number(tel.paAmps) : null;
      const paTemp = tel.paTempC != null ? Number(tel.paTempC) : null;
      const lpaTemp = tel.lpaTempC != null ? Number(tel.lpaTempC) : null;
      const cpuTemp = tel.cpuTempC != null ? Number(tel.cpuTempC) : null;
      const dapTemp = tel.dapTempC != null ? Number(tel.dapTempC) : null;
      const fpTemp = tel.fpTempC != null ? Number(tel.fpTempC) : null;
      const rtt = conn.rttMs != null ? Math.round(Number(conn.rttMs)) : null;

      // ANT tile (clickable in RX to cycle TX antennas; locked during TX/ATU)
      const antLabel = K4.formatTxAntenna
        ? K4.formatTxAntenna(snap).label
        : `ANT ${snap.txAntenna || 1}`;
      r.tiles.ant.v.textContent = antLabel;
      r.tiles.ant.sub.textContent = atuTuning ? 'TUNE' : (snap.atuMode === 2 ? 'ATU' : (snap.atuMode === 1 ? 'BYP' : '—'));
      r.tiles.ant.sub.dataset.tone = atuTuning ? 'warn' : (snap.atuMode === 2 ? 'ok' : '');
      r.tiles.ant.tile.dataset.lvl = atuTuning ? 'warn' : 'ok';
      const canCycleAnt = connected && !txOrTune && Boolean(this._onCycleAntenna);
      r.tiles.ant.tile.disabled = !canCycleAnt;
      r.tiles.ant.tile.title = txOrTune
        ? 'Antenna switching disabled during TX'
        : 'Click to cycle TX antenna (ANT 1 → 2 → 3)';

      // TX SET tile (optimistic while dragging or waiting for PC echo)
      const nowWall = Date.now();
      const useDraftPwr = this._pwrDraftWatts !== null && (this._pwrDragging || nowWall < this._pwrHoldUntil);
      if (!useDraftPwr && this._pwrDraftWatts !== null) this._pwrDraftWatts = null;
      const shownPowerWatts = useDraftPwr ? this._pwrDraftWatts : powerWatts;
      const shownPowerRange = useDraftPwr ? (shownPowerWatts <= 10 ? 'L' : 'H') : powerRange;
      const shownQrp = shownPowerRange === 'L' || (shownPowerWatts > 0 && shownPowerWatts <= 10);
      const canSetPower = connected && !isDemo && snap.txPosture !== 'rx-only' && !atuTuning && Boolean(this._onSetPower);

      r.tiles.pwr.v.textContent = snap.txInhibit ? 'INHIB' : (isTest ? 'TEST' : formatPowerVal(shownPowerWatts, shownPowerRange));
      r.tiles.pwr.tile.dataset.lvl = snap.txInhibit ? 'crit' : (isTest ? 'warn' : 'ok');
      r.tiles.pwr.sub.textContent = pkFwd > 0
        ? `pk ${pkFwd >= 10 ? Math.round(pkFwd) : pkFwd.toFixed(1)}W`
        : (shownQrp ? 'QRP' : 'QRO');
      r.tiles.pwr.sub.dataset.tone = isTest ? 'warn' : '';
      r.tiles.pwr.tile.title = snap.txPosture === 'rx-only'
        ? 'TX power locked in RX-only mode (click to view)'
        : (atuTuning ? 'TX power locked during ATU tune' : 'Click to adjust TX power (0.1–110 W)');

      // SWR tile (in RX prefer avg SWR from last TX cycle; in TX show live SWR)
      const lastCycle = snap.lastTxCycle || null;
      const lastAvgSwr = lastCycle && Number.isFinite(lastCycle.avgSwr) && lastCycle.avgSwr >= 1.0 ? lastCycle.avgSwr : null;
      let shownSwr = null;
      let swrTag = '—';
      let swrTone = '';
      if (txOrTune && liveSwr) {
        shownSwr = liveSwr;
        swrTag = 'LIVE';
        swrTone = 'accent';
      } else if (lastAvgSwr != null) {
        shownSwr = lastAvgSwr;
        swrTag = 'AVG';
        swrTone = lastAvgSwr <= 1.5 ? 'ok' : 'warn';
      } else if (atuSwr != null) {
        shownSwr = atuSwr;
        swrTag = 'ATU';
      } else if (pkSwr != null) {
        shownSwr = pkSwr;
        swrTag = 'PK';
      } else if (liveSwr != null) {
        shownSwr = liveSwr;
        swrTag = 'LAST';
      }
      r.tiles.swr.v.textContent = shownSwr != null ? `${shownSwr.toFixed(2)}:1` : '—';
      r.tiles.swr.sub.textContent = swrTag;
      r.tiles.swr.sub.dataset.tone = swrTone;
      r.tiles.swr.tile.dataset.lvl = shownSwr != null ? (shownSwr > 2.5 ? 'crit' : (shownSwr > 1.5 ? 'warn' : 'ok')) : 'ok';

      // LINK tile (RTT + codec/buffer)
      const em = Number(aDiag.encodeMode !== undefined ? aDiag.encodeMode : (snap.encodeMode !== undefined ? snap.encodeMode : 1));
      const codec = isDemo ? 'DEMO' : (em === 2 || em === 3 ? 'OPUS' : 'PCM');
      const bufSuffix = (aDiag.running && Number.isFinite(aDiag.bufferMs)) ? ` ${Math.round(aDiag.bufferMs)}ms` : '';
      r.tiles.rtt.v.textContent = rtt != null ? `${rtt}ms` : '—';
      r.tiles.rtt.sub.textContent = `${codec}${bufSuffix}`;
      r.tiles.rtt.sub.dataset.tone = '';
      r.tiles.rtt.tile.dataset.lvl = rtt != null ? (rtt > 250 ? 'crit' : (rtt > 120 ? 'warn' : 'ok')) : 'ok';

      // SUPPLY tile
      r.tiles.volts.v.textContent = vs != null ? `${vs.toFixed(1)}V` : '—';
      r.tiles.volts.sub.textContent = sag >= 0.05 ? `-${sag.toFixed(1)}V` : 'DC';
      r.tiles.volts.sub.dataset.tone = sag >= 0.5 ? 'warn' : '';
      r.tiles.volts.tile.dataset.lvl = vs != null ? (vs < 11.2 ? 'crit' : (vs < 11.8 ? 'warn' : 'ok')) : 'ok';

      // CURRENT tile
      r.tiles.amps.v.textContent = amps != null ? `${amps.toFixed(1)}A` : '—';
      r.tiles.amps.sub.textContent = paAmps != null && paAmps >= 0.5
        ? `PA ${paAmps.toFixed(1)}A`
        : (peakIs != null && amps != null && peakIs > amps + 0.2 ? `pk ${peakIs.toFixed(1)}A` : 'TOT');
      r.tiles.amps.sub.dataset.tone = '';
      r.tiles.amps.tile.dataset.lvl = amps != null && amps > 21 ? 'warn' : 'ok';

      // PA TEMP tile
      r.tiles.pa.v.textContent = paTemp != null ? `${paTemp.toFixed(0)}°C` : '—';
      r.tiles.pa.sub.textContent = lpaTemp != null ? `LPA ${lpaTemp.toFixed(0)}°` : '100W';
      r.tiles.pa.sub.dataset.tone = '';
      r.tiles.pa.tile.dataset.lvl = paTemp != null ? (paTemp >= 75 ? 'crit' : (paTemp >= 60 ? 'warn' : 'ok')) : 'ok';

      // SYS TEMP tile
      const sysTemp = cpuTemp != null ? cpuTemp : (dapTemp != null ? dapTemp : fpTemp);
      const sysName = cpuTemp != null ? 'CPU' : (dapTemp != null ? 'DAP' : (fpTemp != null ? 'FP' : '—'));
      r.tiles.sys.v.textContent = sysTemp != null ? `${sysTemp.toFixed(0)}°C` : '—';
      r.tiles.sys.sub.textContent = (cpuTemp != null && fpTemp != null) ? `FP ${fpTemp.toFixed(0)}°` : sysName;
      r.tiles.sys.sub.dataset.tone = '';
      r.tiles.sys.tile.dataset.lvl = sysTemp != null ? (sysTemp >= 75 ? 'crit' : (sysTemp >= 60 ? 'warn' : 'ok')) : 'ok';

      // Highlight selected graph tile(s)
      const g = this._selectedGraph || 'tx';
      r.tiles.pwr.tile.dataset.selected = g === 'pwr' ? 'true' : 'false';
      r.tiles.swr.tile.dataset.selected = g === 'tx' ? 'true' : 'false';
      r.tiles.rtt.tile.dataset.selected = g === 'rtt' ? 'true' : 'false';
      r.tiles.volts.tile.dataset.selected = g === 'vs' ? 'true' : 'false';
      r.tiles.amps.tile.dataset.selected = g === 'is' ? 'true' : 'false';
      r.tiles.pa.tile.dataset.selected = g === 'pt' ? 'true' : 'false';
      r.tiles.sys.tile.dataset.selected = g === 'sys' ? 'true' : 'false';
      r.sparkCard.dataset.mode = g === 'pwr' ? 'pwr' : 'graph';
      r.sparkCanvasWrap.hidden = g === 'pwr';
      r.pwrDeck.hidden = g !== 'pwr';
      r.sparkBackBtn.hidden = g === 'tx';

      // Graph / Power Deck Card Dispatch
      if (g === 'pwr') {
        const clampedW = quantizePower(shownPowerWatts);
        const rangeChar = clampedW <= 10 ? 'L' : 'H';
        const idx = powerWattsToIndex(clampedW);
        r.sparkTitle.textContent = 'TX POWER';
        r.sparkPwr.textContent = formatPowerVal(clampedW, rangeChar);
        r.sparkPwr.style.color = rangeChar === 'L' ? '#38BDF8' : '#FB923C';

        if (!connected) {
          r.sparkSwr.textContent = 'OFFLINE';
          r.sparkSwr.dataset.lvl = 'muted';
        } else if (isDemo) {
          r.sparkSwr.textContent = 'DEMO';
          r.sparkSwr.dataset.lvl = 'muted';
        } else if (snap.txPosture === 'rx-only') {
          r.sparkSwr.textContent = 'RX ONLY';
          r.sparkSwr.dataset.lvl = 'warn';
        } else if (atuTuning) {
          r.sparkSwr.textContent = 'ATU ACTIVE';
          r.sparkSwr.dataset.lvl = 'warn';
        } else if (snap.txInhibit) {
          r.sparkSwr.textContent = 'INHIBIT';
          r.sparkSwr.dataset.lvl = 'crit';
        } else if (txActive && isTest) {
          r.sparkSwr.textContent = 'TX TEST';
          r.sparkSwr.dataset.lvl = 'warn';
        } else if (txActive) {
          r.sparkSwr.textContent = `OUT ${fwd >= 10 ? Math.round(fwd) : fwd.toFixed(1)}W`;
          r.sparkSwr.dataset.lvl = 'warn';
        } else {
          r.sparkSwr.textContent = rangeChar === 'L' ? 'QRP · 0.1–10W' : 'QRO · 11–110W';
          r.sparkSwr.dataset.lvl = rangeChar === 'L' ? 'accent' : 'muted';
        }

        if (!this._pwrDragging) {
          r.pwrRange.value = String(idx);
        }
        r.pwrRange.disabled = !canSetPower;
        r.pwrRange.dataset.range = rangeChar;
        r.pwrFill.style.width = `${((idx / 199) * 100).toFixed(1)}%`;
        r.pwrFill.dataset.range = rangeChar;
        r.pwrDecBtn.disabled = !canSetPower || clampedW <= 0.1;
        r.pwrIncBtn.disabled = !canSetPower || clampedW >= 110;
        for (let i = 0; i < r.pwrPresets.length; i++) {
          const p = r.pwrPresets[i];
          p.btn.disabled = !canSetPower;
          p.btn.dataset.active = Math.abs(clampedW - p.watts) < 0.05 ? 'true' : 'false';
        }
      } else if (g === 'tx') {
        const activeCycle =
          snap.activeTxCycle && Array.isArray(snap.activeTxCycle.samples) && snap.activeTxCycle.samples.length > 0
            ? snap.activeTxCycle
            : null;
        const isLive = Boolean(txOrTune && activeCycle);
        const sparkCycle = isLive ? activeCycle : (lastCycle || activeCycle);
        if (isLive) {
          r.sparkTitle.textContent = atuTuning ? 'LIVE ATU' : 'LIVE TX';
        } else if (sparkCycle) {
          const dur = sparkCycle.durationMs >= 100 ? ` · ${(sparkCycle.durationMs / 1000).toFixed(1)}s` : '';
          r.sparkTitle.textContent = `${sparkCycle.isAtu ? 'LAST ATU' : 'LAST TX'}${dur}`;
        } else {
          r.sparkTitle.textContent = 'LAST TX';
        }
        if (sparkCycle) {
          const spkPwr = sparkCycle.peakFwdWatts >= 10
            ? `${Math.round(sparkCycle.peakFwdWatts)}W`
            : `${(sparkCycle.peakFwdWatts || 0).toFixed(1)}W`;
          r.sparkPwr.textContent = `PWR ${spkPwr}`;
          r.sparkPwr.style.color = '#FB923C';
        } else {
          r.sparkPwr.textContent = 'PWR —';
          r.sparkPwr.style.color = '';
        }
        if (sparkCycle && sparkCycle.avgSwr != null && Number.isFinite(sparkCycle.avgSwr)) {
          r.sparkSwr.textContent = `AVG SWR ${sparkCycle.avgSwr.toFixed(2)}:1`;
          r.sparkSwr.dataset.lvl = sparkCycle.avgSwr > 2.5 ? 'crit' : (sparkCycle.avgSwr > 1.5 ? 'warn' : 'ok');
        } else {
          r.sparkSwr.textContent = 'AVG SWR —';
          r.sparkSwr.dataset.lvl = 'muted';
        }
        const nowMs = Date.now();
        if (!this._graphHover && isLive && (nowMs - this._lastLiveSparkAt < 100)) {
          if (!this._liveSparkTimer) {
            const wait = Math.max(15, 100 - (nowMs - this._lastLiveSparkAt));
            this._liveSparkTimer = setTimeout(() => {
              this._liveSparkTimer = 0;
              if (this.isOpen()) this._renderNow();
            }, wait);
          }
          return;
        }
        this._clearLiveSparkTimer();
        if (isLive) this._lastLiveSparkAt = nowMs;
        this._drawTxSparkline(sparkCycle, isLive, qrp);
      } else {
        this._drawSensorSparkline(g, aDiag);
      }
    }

    _drawHoverPill(ctx, cssW, padX, padT, plotH, lineX, dotY, readoutText) {
      ctx.save();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.42)';
      ctx.lineWidth = 1;
      const crispX = Math.round(lineX) + 0.5;
      ctx.beginPath();
      ctx.moveTo(crispX, padT);
      ctx.lineTo(crispX, padT + plotH);
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

      ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      const tw = ctx.measureText ? ctx.measureText(readoutText).width : readoutText.length * 5.8;
      const boxW = Math.ceil(tw) + 12;
      const boxH = 16;
      let bx = lineX + 6;
      if (bx + boxW > cssW - padX - 1) bx = lineX - boxW - 6;
      bx = clamp(bx, padX + 1, Math.max(padX + 1, cssW - padX - boxW - 1));
      let by = dotY - boxH - 5;
      if (by < padT) by = dotY + 6;
      by = clamp(by, padT, Math.max(padT, padT + plotH - boxH));

      const rad = 4;
      ctx.beginPath();
      ctx.moveTo(bx + rad, by);
      ctx.lineTo(bx + boxW - rad, by);
      ctx.quadraticCurveTo(bx + boxW, by, bx + boxW, by + rad);
      ctx.lineTo(bx + boxW, by + boxH - rad);
      ctx.quadraticCurveTo(bx + boxW, by + boxH, bx + boxW - rad, by + boxH);
      ctx.lineTo(bx + rad, by + boxH);
      ctx.quadraticCurveTo(bx, by + boxH, bx, by + boxH - rad);
      ctx.lineTo(bx, by + rad);
      ctx.quadraticCurveTo(bx, by, bx + rad, by);
      ctx.closePath();
      ctx.fillStyle = 'rgba(10, 14, 22, 0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#F1F5F9';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(readoutText, bx + 6, by + boxH / 2 + 0.5);
      ctx.restore();
    }

    _drawTxSparkline(sparkCycle, isLive, qrp) {
      const r = this._refs;
      const canvas = r && r.sparkCanvas;
      if (!canvas || typeof canvas.getContext !== 'function') return;

      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      const cssW = Math.max(120, Math.round((rect && rect.width) || 376));
      const cssH = Math.max(26, Math.round((rect && rect.height) || 36));
      const samples = sparkCycle && Array.isArray(sparkCycle.samples) ? sparkCycle.samples : [];
      const lastT = samples.length > 0 ? samples[samples.length - 1].t : 0;
      const elapsedMs = sparkCycle
        ? (isLive ? Math.max(100, Date.now() - sparkCycle.startedAt, lastT) : Math.max(500, sparkCycle.durationMs || lastT))
        : 0;
      const spanMs = isLive ? Math.max(10000, elapsedMs) : Math.max(500, elapsedMs);
      const bucket = isLive ? Math.floor(elapsedMs / 100) : 0;
      const hv = this._graphHover;
      const hvKey = hv ? `${Math.round(hv.x)},${Math.round(hv.y)}` : '-';
      const key = `tx|${isLive ? 1 : 0}|${sparkCycle ? sparkCycle.version : 'empty'}|${bucket}|${cssW}x${cssH}|${qrp ? 1 : 0}|${hvKey}`;
      if (key === this._lastSparkKey) return;
      this._lastSparkKey = key;

      const dpr = Math.min(2, (this._win && Number(this._win.devicePixelRatio)) || 1);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      ctx.clearRect(0, 0, cssW, cssH);

      const padX = 2;
      const padTop = 3;
      const padBot = 3;
      const plotW = Math.max(1, cssW - padX * 2);
      const plotH = Math.max(1, cssH - padTop - padBot);

      // Baseline
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, cssH - padBot + 0.5);
      ctx.lineTo(cssW - padX, cssH - padBot + 0.5);
      ctx.stroke();

      if (samples.length === 0) {
        this._graphHoverReadout = null;
        this._lastTxSwrScale = null;
        this._lastTxSwrSegments = null;
        ctx.fillStyle = 'rgba(100, 116, 139, 0.85)';
        ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No TX cycle recorded yet — click tiles to graph', cssW / 2, cssH / 2);
        return;
      }

      const n = samples.length;
      const xForT = (tMs) => padX + clamp((Number(tMs) || 0) / spanMs, 0, 1) * plotW;

      // 1. Power trace (orange area + line) on time-based X-axis
      const maxPwrScale = Math.max(qrp ? 10 : 20, (sparkCycle.peakFwdWatts || 0) * 1.15);
      const yPwr = (w) => (cssH - padBot) - clamp((Number(w) || 0) / maxPwrScale, 0, 1) * plotH;

      if (n === 1) {
        const y0 = yPwr(samples[0].fwd);
        const x0 = xForT(samples[0].t);
        ctx.fillStyle = 'rgba(251, 146, 60, 0.18)';
        ctx.fillRect(Math.max(padX, x0 - 4), y0, 8, (cssH - padBot) - y0);
        ctx.fillStyle = '#FB923C';
        ctx.beginPath();
        ctx.arc(x0, y0, 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(xForT(samples[0].t), cssH - padBot);
        for (let i = 0; i < n; i++) {
          ctx.lineTo(xForT(samples[i].t), yPwr(samples[i].fwd));
        }
        ctx.lineTo(xForT(samples[n - 1].t), cssH - padBot);
        ctx.closePath();
        ctx.fillStyle = 'rgba(251, 146, 60, 0.18)';
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = xForT(samples[i].t);
          const y = yPwr(samples[i].fwd);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = '#FB923C';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // 2. SWR trace (matches main Telemetry tab Antenna SWR Y-axis auto-scale + 1.5/2.5 thresholds)
      let swrMin = Infinity;
      let swrMax = -Infinity;
      for (let i = 0; i < n; i++) {
        const s = samples[i].swr;
        if (s != null && Number.isFinite(s) && s >= 1.0) {
          if (s < swrMin) swrMin = s;
          if (s > swrMax) swrMax = s;
        }
      }
      let swrLo = Number.isFinite(swrMin) ? Math.min(swrMin, 1.0) : 1.0;
      let swrHi = Number.isFinite(swrMax) ? swrMax : 1.5;
      if (swrHi - swrLo < 0.4) {
        const mid = (swrHi + swrLo) * 0.5;
        swrLo = Math.max(1.0, mid - 0.25);
        swrHi = mid + 0.25;
      } else {
        const span = swrHi - swrLo;
        swrLo = Math.max(1.0, swrLo - span * 0.1);
        swrHi = swrHi + span * 0.12;
      }
      this._lastTxSwrScale = { lo: swrLo, hi: swrHi };
      const ySwr = (s) => (cssH - padBot) - clamp((s - swrLo) / Math.max(1e-6, swrHi - swrLo), 0, 1) * plotH;

      const drawSwrThresh = (val, color) => {
        if (!Number.isFinite(val) || val < swrLo || val > swrHi) return;
        const ty = ySwr(val);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(padX, ty);
        ctx.lineTo(cssW - padX, ty);
        ctx.stroke();
      };

      ctx.save();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      drawSwrThresh(1.5, 'rgba(245, 158, 11, 0.45)');
      drawSwrThresh(2.5, 'rgba(244, 63, 94, 0.55)');

      const avg = sparkCycle.avgSwr != null && Number.isFinite(sparkCycle.avgSwr) ? sparkCycle.avgSwr : null;
      const swrColor = avg != null && avg > 2.5 ? '#F43F5E' : (avg != null && avg > 1.5 ? '#F59E0B' : '#22C55E');
      const swrAvgColor = avg != null && avg > 2.5
        ? 'rgba(244, 63, 94, 0.35)'
        : (avg != null && avg > 1.5 ? 'rgba(245, 158, 11, 0.35)' : 'rgba(34, 197, 94, 0.35)');
      if (avg != null && avg >= swrLo && avg <= swrHi) {
        const yAvg = ySwr(avg);
        ctx.strokeStyle = swrAvgColor;
        ctx.beginPath();
        ctx.moveTo(padX, yAvg);
        ctx.lineTo(cssW - padX, yAvg);
        ctx.stroke();
      }
      ctx.restore();

      // Group valid SWR samples into runs; bridge short inter-packet gaps (<= 450ms)
      // and render isolated single-point runs as dots so brief syllables/CW elements never vanish.
      const swrRuns = [];
      let curRun = null;
      let validCount = 0;
      let lastPt = null;
      for (let i = 0; i < n; i++) {
        const s = samples[i].swr;
        if (s != null && Number.isFinite(s) && s >= 1.0) {
          const pt = { t: Number(samples[i].t) || 0, x: xForT(samples[i].t), y: ySwr(s) };
          if (!curRun || (pt.t - curRun[curRun.length - 1].t) > 450) {
            curRun = [pt];
            swrRuns.push(curRun);
          } else {
            curRun.push(pt);
          }
          validCount++;
          lastPt = pt;
        }
      }
      this._lastTxSwrSegments = { runs: swrRuns.length, drawnPoints: validCount };
      if (swrRuns.length > 0) {
        ctx.strokeStyle = swrColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        let hasLine = false;
        for (let rIdx = 0; rIdx < swrRuns.length; rIdx++) {
          const run = swrRuns[rIdx];
          if (run.length >= 2) {
            ctx.moveTo(run[0].x, run[0].y);
            for (let j = 1; j < run.length; j++) {
              ctx.lineTo(run[j].x, run[j].y);
            }
            hasLine = true;
          }
        }
        if (hasLine) ctx.stroke();

        ctx.fillStyle = swrColor;
        for (let rIdx = 0; rIdx < swrRuns.length; rIdx++) {
          const run = swrRuns[rIdx];
          if (run.length === 1) {
            ctx.beginPath();
            ctx.arc(run[0].x, run[0].y, 2.0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (isLive && lastPt) {
          ctx.beginPath();
          ctx.arc(lastPt.x, lastPt.y, 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Corner time labels
      ctx.fillStyle = 'rgba(100, 116, 139, 0.72)';
      ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillText('0s', padX + 1, cssH - 1);
      ctx.textAlign = 'right';
      ctx.fillText(`${(spanMs / 1000).toFixed(spanMs < 10000 ? 1 : 0)}s`, cssW - padX - 1, cssH - 1);

      // Hover crosshair & floating readout pill
      this._graphHoverReadout = null;
      if (hv && hv.x >= 0 && hv.x <= cssW && hv.y >= 0 && hv.y <= cssH) {
        const cursorT = clamp((hv.x - padX) / plotW, 0, 1) * spanMs;
        let sampleT = samples[0].t;
        let fwdVal = Number(samples[0].fwd) || 0;
        let swrVal = samples[0].swr != null && Number.isFinite(samples[0].swr) ? samples[0].swr : null;

        if (n === 1 || cursorT <= samples[0].t) {
          sampleT = samples[0].t;
          fwdVal = Number(samples[0].fwd) || 0;
          swrVal = samples[0].swr != null && Number.isFinite(samples[0].swr) ? samples[0].swr : null;
        } else if (cursorT >= lastT) {
          sampleT = lastT;
          fwdVal = Number(samples[n - 1].fwd) || 0;
          swrVal = samples[n - 1].swr != null && Number.isFinite(samples[n - 1].swr) ? samples[n - 1].swr : null;
        } else {
          for (let i = 0; i < n - 1; i++) {
            const p0 = samples[i];
            const p1 = samples[i + 1];
            if (cursorT >= p0.t && cursorT <= p1.t) {
              const dt = p1.t - p0.t;
              const frac = dt > 0 ? (cursorT - p0.t) / dt : 0;
              sampleT = cursorT;
              fwdVal = (Number(p0.fwd) || 0) + frac * ((Number(p1.fwd) || 0) - (Number(p0.fwd) || 0));
              const s0 = p0.swr != null && Number.isFinite(p0.swr) ? p0.swr : null;
              const s1 = p1.swr != null && Number.isFinite(p1.swr) ? p1.swr : null;
              if (s0 !== null && s1 !== null) swrVal = s0 + frac * (s1 - s0);
              else swrVal = frac < 0.5 ? (s0 !== null ? s0 : s1) : (s1 !== null ? s1 : s0);
              break;
            }
          }
        }

        const lineX = xForT(sampleT);
        const dotYPwr = yPwr(fwdVal);
        const pwrTxt = fwdVal >= 10 ? `${Math.round(fwdVal)}W` : `${fwdVal.toFixed(1)}W`;
        const text = `${pwrTxt}${swrVal != null ? ` · ${swrVal.toFixed(2)}:1` : ''} · ${(sampleT / 1000).toFixed(1)}s`;
        this._graphHoverReadout = { mode: 'tx', fwd: fwdVal, swr: swrVal, tMs: sampleT, text };

        // Dots
        ctx.fillStyle = '#FB923C';
        ctx.strokeStyle = '#F1F5F9';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(lineX, dotYPwr, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        let pillAnchorY = dotYPwr;
        if (swrVal != null) {
          const dotYSwr = ySwr(swrVal);
          ctx.fillStyle = swrColor;
          ctx.strokeStyle = '#F1F5F9';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(lineX, dotYSwr, 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          pillAnchorY = Math.min(dotYPwr, dotYSwr);
        }

        this._drawHoverPill(ctx, cssW, padX, padTop, plotH, lineX, pillAnchorY, text);
      }
    }

    _drawSensorSparkline(graphKey, aDiag) {
      const r = this._refs;
      const meta = POPOUT_SENSOR_META[graphKey];
      if (!meta || !r) return;

      const winSec = 180;
      let histKey = graphKey;
      let label = meta.label;
      let hist = this._getSensorHistory ? this._getSensorHistory(histKey, winSec) : null;
      if (graphKey === 'sys' && (!hist || ((!hist.points || hist.points.length === 0) && !Number.isFinite(hist.current)))) {
        const fbOrder = [
          { key: 'dap', label: 'DAP TEMP' },
          { key: 'tf', label: 'FP TEMP' },
        ];
        for (let i = 0; i < fbOrder.length; i++) {
          const fb = this._getSensorHistory ? this._getSensorHistory(fbOrder[i].key, winSec) : null;
          if (fb && ((fb.points && fb.points.length > 0) || Number.isFinite(fb.current))) {
            histKey = fbOrder[i].key;
            label = fbOrder[i].label;
            hist = fb;
            break;
          }
        }
      } else if (graphKey === 'sys' && hist && ((hist.points && hist.points.length > 0) || Number.isFinite(hist.current))) {
        label = 'CPU TEMP';
      }

      const points = hist && Array.isArray(hist.points) ? hist.points.slice() : [];
      if (points.length === 0 && hist && Number.isFinite(hist.current)) {
        points.push({ ts: Date.now(), value: hist.current });
      }
      const secHist = (meta.secKey && this._getSensorHistory) ? this._getSensorHistory(meta.secKey, winSec) : null;
      const secPoints = secHist && Array.isArray(secHist.points) ? secHist.points : [];

      const fmtVal = (v) => (Number.isFinite(v) ? `${v.toFixed(meta.decimals)}${meta.unit}` : '—');
      const curVal = hist && Number.isFinite(hist.current) ? hist.current : (points.length ? points[points.length - 1].value : null);
      const minVal = hist && Number.isFinite(hist.min) ? hist.min : (points.length ? points[0].value : null);
      const maxVal = hist && Number.isFinite(hist.max) ? hist.max : (points.length ? points[0].value : null);

      r.sparkTitle.textContent = `${label} · 3m`;
      if (meta.secKey && secHist && Number.isFinite(secHist.current)) {
        r.sparkPwr.textContent = `${meta.secLabel} ${secHist.current.toFixed(meta.decimals)}${meta.unit}`;
        r.sparkPwr.style.color = meta.secColor;
      } else {
        r.sparkPwr.textContent = (minVal != null && maxVal != null) ? `${fmtVal(minVal)}–${fmtVal(maxVal)}` : '—';
        r.sparkPwr.style.color = 'var(--muted)';
      }
      r.sparkSwr.textContent = `NOW ${fmtVal(curVal)}`;
      if (curVal != null) {
        const crit = (meta.critMax != null && curVal >= meta.critMax) || (meta.critMin != null && curVal < meta.critMin);
        const warn = (meta.warnMax != null && curVal >= meta.warnMax) || (meta.warnMin != null && curVal < meta.warnMin);
        r.sparkSwr.dataset.lvl = crit ? 'crit' : (warn ? 'warn' : 'ok');
      } else {
        r.sparkSwr.dataset.lvl = 'muted';
      }

      const canvas = r.sparkCanvas;
      if (!canvas || typeof canvas.getContext !== 'function') return;
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      const cssW = Math.max(120, Math.round((rect && rect.width) || 376));
      const cssH = Math.max(26, Math.round((rect && rect.height) || 36));
      const hv = this._graphHover;
      const hvKey = hv ? `${Math.round(hv.x)},${Math.round(hv.y)}` : '-';
      const lastTs = points.length > 0 ? points[points.length - 1].ts : 0;
      const secLastTs = secPoints.length > 0 ? secPoints[secPoints.length - 1].ts : 0;
      const key = `s|${histKey}|${points.length}|${lastTs}|${secPoints.length}|${secLastTs}|${curVal}|${cssW}x${cssH}|${hvKey}`;
      if (key === this._lastSparkKey) return;
      this._lastSparkKey = key;

      const dpr = Math.min(2, (this._win && Number(this._win.devicePixelRatio)) || 1);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (typeof ctx.setTransform === 'function') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      ctx.clearRect(0, 0, cssW, cssH);

      const padX = 2;
      const padTop = 3;
      const padBot = 3;
      const plotW = Math.max(1, cssW - padX * 2);
      const plotH = Math.max(1, cssH - padTop - padBot);

      if (points.length === 0) {
        this._graphHoverReadout = null;
        ctx.fillStyle = 'rgba(100, 116, 139, 0.85)';
        ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`Waiting for ${label} samples...`, cssW / 2, cssH / 2);
        return;
      }

      let lo = Number.isFinite(minVal) ? minVal : 0;
      let hi = Number.isFinite(maxVal) ? maxVal : 1;
      for (let i = 0; i < secPoints.length; i++) {
        const sv = secPoints[i].value;
        if (Number.isFinite(sv)) {
          if (sv < lo) lo = sv;
          if (sv > hi) hi = sv;
        }
      }
      if (Number.isFinite(meta.minFloor)) lo = Math.min(lo, meta.minFloor);
      const minSpan = meta.unit === 'V' ? 0.5 : (meta.unit === 'ms' ? 10 : 2);
      if (hi - lo < minSpan) {
        const mid = (hi + lo) * 0.5;
        const half = minSpan * 0.5;
        lo = Number.isFinite(meta.minFloor) ? Math.max(meta.minFloor, mid - half) : mid - half;
        hi = mid + half;
      } else {
        const sp = hi - lo;
        lo = Number.isFinite(meta.minFloor) ? Math.max(meta.minFloor, lo - sp * 0.1) : lo - sp * 0.1;
        hi = hi + sp * 0.12;
      }

      const nowTs = Date.now();
      const startTs = nowTs - winSec * 1000;
      const spanMs = Math.max(1000, nowTs - startTs);
      const xOf = (ts) => padX + clamp((ts - startTs) / spanMs, 0, 1) * plotW;
      const yOf = (val) => padTop + (1 - clamp((val - lo) / Math.max(1e-6, hi - lo), 0, 1)) * plotH;

      // Subtle baseline & threshold lines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, cssH - padBot + 0.5);
      ctx.lineTo(cssW - padX, cssH - padBot + 0.5);
      ctx.stroke();

      const drawThresh = (val, color) => {
        if (!Number.isFinite(val) || val < lo || val > hi) return;
        const ty = yOf(val);
        ctx.save();
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 3]);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(padX, ty);
        ctx.lineTo(cssW - padX, ty);
        ctx.stroke();
        ctx.restore();
      };
      drawThresh(meta.warnMax !== undefined ? meta.warnMax : meta.warnMin, 'rgba(245, 158, 11, 0.45)');
      drawThresh(meta.critMax !== undefined ? meta.critMax : meta.critMin, 'rgba(244, 63, 94, 0.55)');

      // Optional secondary series (dashed: LPA on PA temp, buffer ms on LINK RTT)
      if (secPoints.length >= 2) {
        ctx.save();
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 2]);
        ctx.strokeStyle = meta.secColor || '#A78BFA';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < secPoints.length; i++) {
          const px = xOf(secPoints[i].ts);
          const py = yOf(secPoints[i].value);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Primary series fill + stroke
      if (points.length >= 2) {
        ctx.beginPath();
        for (let i = 0; i < points.length; i++) {
          const px = xOf(points[i].ts);
          const py = yOf(points[i].value);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = meta.color;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.lineTo(xOf(points[points.length - 1].ts), padTop + plotH);
        ctx.lineTo(xOf(points[0].ts), padTop + plotH);
        ctx.closePath();
        ctx.fillStyle = `${meta.color}24`;
        ctx.fill();
      }

      const lastPt = points[points.length - 1];
      ctx.fillStyle = meta.color;
      ctx.beginPath();
      ctx.arc(xOf(lastPt.ts), yOf(lastPt.value), 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Corner window labels
      ctx.fillStyle = 'rgba(100, 116, 139, 0.72)';
      ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillText('-3m', padX + 1, cssH - 1);
      ctx.textAlign = 'right';
      ctx.fillText('now', cssW - padX - 1, cssH - 1);

      // Hover crosshair & floating readout pill
      this._graphHoverReadout = null;
      if (hv && hv.x >= 0 && hv.x <= cssW && hv.y >= 0 && hv.y <= cssH) {
        const cursorTs = startTs + clamp((hv.x - padX) / plotW, 0, 1) * spanMs;
        const interp = (pts) => {
          if (!pts || pts.length === 0) return null;
          if (pts.length === 1 || cursorTs <= pts[0].ts) return { ts: pts[0].ts, val: pts[0].value };
          const lp = pts[pts.length - 1];
          if (cursorTs >= lp.ts) return { ts: lp.ts, val: lp.value };
          for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            if (cursorTs >= p0.ts && cursorTs <= p1.ts) {
              const dt = p1.ts - p0.ts;
              const t = dt > 0 ? (cursorTs - p0.ts) / dt : 0;
              return { ts: cursorTs, val: p0.value + t * (p1.value - p0.value) };
            }
          }
          return { ts: lp.ts, val: lp.value };
        };

        const pri = interp(points);
        if (pri) {
          const sec = secPoints.length ? interp(secPoints) : null;
          const lineX = xOf(pri.ts);
          const ptY = yOf(pri.val);
          const ageSec = Math.max(0, (nowTs - pri.ts) / 1000);
          const ageText = ageSec < 1 ? 'now' : `-${Math.round(ageSec)}s`;
          const secTxt = sec && Number.isFinite(sec.val) ? ` · ${meta.secLabel} ${sec.val.toFixed(meta.decimals)}${meta.unit}` : '';
          const text = `${pri.val.toFixed(meta.decimals)}${meta.unit}${secTxt} · ${ageText}`;
          this._graphHoverReadout = { mode: graphKey, value: pri.val, ts: pri.ts, ageSec, text };

          ctx.fillStyle = meta.color;
          ctx.strokeStyle = '#F1F5F9';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(lineX, ptY, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          this._drawHoverPill(ctx, cssW, padX, padTop, plotH, lineX, ptY, text);
        }
      }
    }
  }

  K4.PopoutView = PopoutView;
})();
