/*!
 * <lc-analytics> — Linz Compass analytics dashboard (web component, zero dependencies)
 *
 * DROP-IN
 *   <script src="lc-analytics.js"></script>
 *   <lc-analytics site="linz-compass.at"></lc-analytics>
 *   Works in plain HTML, WordPress (Custom HTML block), React/Next.js (render <lc-analytics/> client-side).
 *
 * ATTRIBUTES
 *   site="linz-compass.at"   domain shown in the header
 *   range="30"               default range in days (7 | 30 | 90 | 365)
 *   theme="light|dark"       force a theme (default: follows the OS, toggle in header)
 *
 * SUPABASE (built in): set window.LC_CONFIG = { supabaseUrl, supabaseKey, siteUrl } before this script,
 *   or the attributes supabase-url / supabase-key / site-url. The read key is asked once and kept in localStorage.
 *
 * CUSTOM SOURCE (replaces the built-in sample data)
 *   document.querySelector('lc-analytics').source = async ({ from, to }) => {
 *     const res = await fetch(`/api/analytics?from=${from}&to=${to}`);   // your backend / Plausible / Umami / GA4 proxy
 *     return res.json();                                                    // must match the DATA CONTRACT below
 *   };
 *
 * DATA CONTRACT  (from/to are "YYYY-MM-DD", inclusive)
 *   {
 *     series:         [{ date, visitors, pageviews, sessions, clicks, duration, bounce }],  // one row per day
 *     previousSeries: [ same shape, same length ]   // the period right before `from` (for comparisons)
 *     totals?:         { visitors, pageviews, sessions, clicks, duration, bounce }  // optional: true period uniques
 *     previousTotals?: { ...same }                                                   //   (else summed from series)
 *     pages:     [{ path, title, views, visitors, avgTime }]       // avgTime & duration in seconds, bounce 0..1
 *     referrers: [{ name, value }]
 *     events:    [{ name, page, value }]                           // clicks / tracked events
 *     devices:   [{ name, value }]                                 // e.g. Mobile, Desktop, Tablet
 *     countries: [{ name, value }]
 *     languages: [{ name, value }]
 *     hours:     number[7][24]                                     // visitors by weekday (Mon=0) × hour
 *     activeNow?: number
 *   }
 */
(() => {
  'use strict';

  /* ───────────────────────── helpers ───────────────────────── */
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c); // strings become text nodes (safe)
    return n;
  }
  function svg(tag, attrs = {}, ...kids) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    for (const c of kids.flat()) if (c != null) n.append(c);
    return n;
  }
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const fmtShort = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'k' : fmt(n));
  const fmtDur = (s) => `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`;
  const fmtPct = (x, d = 1) => (x * 100).toFixed(d) + '%';
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const dShort = (s) => parse(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const dLong = (s) => parse(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const sum = (a, k) => a.reduce((s, r) => s + (k ? r[k] : r), 0);

  function niceScale(max, n = 4, minStep = 0) {
    if (!(max > 0)) max = 1;
    const raw = max / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    const step = Math.max(minStep, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p);
    const top = Math.ceil(max / step) * step, ticks = [];
    for (let v = 0; v <= top + step * 1e-6; v += step) ticks.push(v);
    return { top, ticks };
  }
  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function ramp(stops, t) {
    t = Math.max(0, Math.min(1, t));
    const seg = (stops.length - 1) * t, i = Math.min(Math.floor(seg), stops.length - 2), f = seg - i;
    const a = hexToRgb(stops[i]), b = hexToRgb(stops[i + 1]);
    return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`;
  }

  /* ───────────────────────── sample data (deterministic) ───────────────────────── */
  function hash(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) {
    return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function mockDay(date) {
    const r = rng(hash('lc' + iso(date)));
    const dowF = [0.74, 1.05, 1.08, 1.04, 1.0, 0.9, 0.68][date.getDay()];
    const m = date.getMonth(), d = date.getDate();
    let season = 1;
    if ((m === 8 && d >= 20) || (m === 9 && d <= 25)) season = 1.55;          // winter-semester start
    else if ((m === 1 && d >= 20) || (m === 2 && d <= 15)) season = 1.3;      // summer-semester start
    else if (m === 6 || m === 7) season = 0.78;                                // summer break
    if ((m === 11 && d >= 21) || (m === 0 && d <= 6)) season *= 0.55;          // holidays
    const trend = 1 + 0.3 * ((date - new Date(2025, 0, 1)) / (365 * 864e5));
    const visitors = Math.round(380 * dowF * season * trend * (0.86 + r() * 0.28));
    return {
      date: iso(date), visitors,
      pageviews: Math.round(visitors * (2.3 + r() * 0.7)),
      sessions: Math.round(visitors * (1.12 + r() * 0.12)),
      clicks: Math.round(visitors * (0.55 + r() * 0.2)),
      duration: 140 + r() * 60,
      bounce: 0.42 + r() * 0.1,
    };
  }
  function split(total, items, seed) {
    const r = rng(hash(seed));
    const w = items.map((it) => it[it.length - 1] * (0.82 + r() * 0.36));
    const s = sum(w);
    return items.map((it, i) => ({ item: it, value: Math.round((total * w[i]) / s) })).sort((a, b) => b.value - a.value);
  }
  async function sampleSource({ from, to }) {
    await new Promise((res) => setTimeout(res, 220)); // feels like a fetch
    const f = parse(from), t = parse(to), n = Math.round((t - f) / 864e5) + 1;
    const series = [], previousSeries = [];
    for (let i = 0; i < n; i++) series.push(mockDay(addDays(f, i)));
    for (let i = n; i > 0; i--) previousSeries.push(mockDay(addDays(f, -i)));
    const V = sum(series, 'visitors'), PV = sum(series, 'pageviews'), C = sum(series, 'clicks');
    const key = from + to;

    const pages = split(PV, [
      ['/', 'Home', 30], ['/housing', 'Finding housing in Linz', 17], ['/residence-permit', 'Residence permit & visa', 12],
      ['/meldezettel', 'Registering your address (Meldezettel)', 10], ['/jku-first-steps', 'First steps at JKU', 9],
      ['/student-jobs', 'Student jobs & working rules', 8], ['/health-insurance', 'Health insurance (ÖGK)', 6],
      ['/public-transport', 'Public transport & semester ticket', 5], ['/german-courses', 'German courses', 4], ['/events', 'Events this month', 3],
    ], 'pages' + key).map(({ item, value }) => {
      const r = rng(hash(item[0] + key));
      return { path: item[0], title: item[1], views: value, visitors: Math.round(value * (0.62 + r() * 0.15)), avgTime: 70 + r() * 180 };
    });
    const ref = (list, seed, tot) => split(tot, list, seed + key).map(({ item, value }) => ({ name: item[0], value }))
      .sort((a, b) => (a.name === 'Other') - (b.name === 'Other'));
    return {
      series, previousSeries, pages,
      referrers: ref([['Google', 38], ['Direct / bookmarks', 20], ['Instagram', 11], ['Facebook groups', 7], ['jku.at', 7],
        ['WhatsApp', 5], ['ChatGPT', 4], ['oeh.jku.at', 3], ['Bing', 2], ['LinkedIn', 2]], 'ref', V),
      events: split(C, [
        ['Download housing checklist (PDF)', '/housing', 16], ['Outbound: book Meldezettel appointment', '/meldezettel', 13],
        ['Join WhatsApp community', '/', 12], ['Site search used', 'all pages', 11], ['Language switch EN → DE', 'all pages', 9],
        ['Outbound: KUSSS / JKU portal', '/jku-first-steps', 8], ['Outbound: Linz AG semester ticket', '/public-transport', 6],
        ['Newsletter signup', '/', 4], ['Contact form submitted', '/contact', 2],
      ], 'ev' + key).map(({ item, value }) => ({ name: item[0], page: item[1], value })),
      devices: ref([['Mobile', 64], ['Desktop', 32], ['Tablet', 4]], 'dev', V),
      countries: ref([['Austria', 34], ['India', 11], ['Germany', 9], ['Türkiye', 7], ['Italy', 5], ['Nigeria', 4],
        ['Iran', 4], ['Pakistan', 3], ['Algeria', 3], ['Other', 20]], 'cty', V),
      languages: ref([['English', 48], ['German', 30], ['Turkish', 6], ['Arabic', 5], ['Italian', 3], ['Spanish', 3], ['Other', 5]], 'lng', V),
      hours: (() => {
        const r = rng(hash('hrs' + key)), g = (h, mu, s) => Math.exp(-((h - mu) ** 2) / (2 * s * s));
        const dw = [1.05, 1.08, 1.04, 1.0, 0.9, 0.68, 0.74];
        const raw = dw.map((w) => Array.from({ length: 24 }, (_, h) => w * (0.08 + g(h, 11, 2.4) + 0.9 * g(h, 20.5, 2) + 0.45 * g(h, 15, 1.8)) * (0.85 + r() * 0.3)));
        const s = sum(raw.flat());
        return raw.map((row) => row.map((v) => Math.round((V * v) / s)));
      })(),
      clickPages: [['/', 31], ['/housing', 22], ['/meldezettel', 14], ['/jku-first-steps', 9], ['/student-jobs', 6]]
        .map(([path, w]) => ({ path, value: Math.round(C * w / 82 * 1.6) })),
      activeNow: 4 + Math.floor(rng(hash(String(Date.now() / 6e4 | 0)))() * 14),
    };
  }

  function summarize(rows) {
    const s = sum(rows, 'sessions') || 1;
    return {
      visitors: sum(rows, 'visitors'), pageviews: sum(rows, 'pageviews'), sessions: sum(rows, 'sessions'), clicks: sum(rows, 'clicks'),
      duration: rows.reduce((a, r) => a + r.duration * r.sessions, 0) / s,
      bounce: rows.reduce((a, r) => a + r.bounce * r.sessions, 0) / s,
    };
  }

  /* ───────────────────────── styles ───────────────────────── */
  const CSS = `
  :host{display:block;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--page);
    --page:#f3f6f4;--card:#fff;--ink:#18231d;--ink2:#5d6a63;--grid:#e6ebe8;--axis:#c3ccc7;--border:rgba(24,35,29,.10);
    --brand:#077f42;--bar-bg:#283a30;--sage:#8ebaa5;--line:#077f42;--area:rgba(7,127,66,.12);--prev:#8a968f;--wash:rgba(7,127,66,.07);
    --good:#006c10;--bad:#c02e2f;--s1:#257de0;--s2:#f47230;--s3:#00b894;--track:#edf2ef;--chip:#e5f1ea;--chip-ink:#0a5a31;
    --shadow:0 1px 2px rgba(24,35,29,.05);color-scheme:light}
  :host([theme=dark]){--page:#0e1411;--card:#17201b;--ink:#e8eeea;--ink2:#9eaca4;--grid:#26312b;--axis:#3b4841;--border:rgba(255,255,255,.08);
    --bar-bg:#1b2a21;--line:#2fa86a;--area:rgba(47,168,106,.16);--prev:#7d8a83;--wash:rgba(47,168,106,.10);--good:#53c556;--bad:#eb6263;
    --s1:#338ced;--s2:#e76624;--s3:#00a888;--track:#212c26;--chip:#1f3328;--chip-ink:#8fd6ae;--shadow:none;color-scheme:dark}
  *{box-sizing:border-box}
  .bar{background:var(--bar-bg);color:#fff;display:flex;align-items:center;gap:14px;padding:12px 24px}
  .logo{display:flex;align-items:center;gap:10px;font-weight:650;font-size:16px;letter-spacing:.1px}
  .logo small{font-weight:450;opacity:.72;font-size:13px}
  .spacer{flex:1}
  .live{display:flex;align-items:center;gap:8px;font-size:13px;opacity:.95}
  .dot{width:8px;height:8px;border-radius:50%;background:#53c556;box-shadow:0 0 0 0 rgba(83,197,86,.6);animation:pulse 2s infinite}
  @keyframes pulse{70%{box-shadow:0 0 0 7px rgba(83,197,86,0)}100%{box-shadow:0 0 0 0 rgba(83,197,86,0)}}
  @media (prefers-reduced-motion:reduce){.dot{animation:none}}
  .iconbtn{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);color:#fff;border-radius:8px;height:32px;min-width:32px;padding:0 10px;cursor:pointer;font:inherit;font-size:13px;display:inline-flex;align-items:center;gap:6px}
  .iconbtn:hover{background:rgba(255,255,255,.18)}
  main{padding:20px 24px 40px;max-width:1360px;margin:0 auto;transition:opacity .2s}
  main.loading{opacity:.55;pointer-events:none}
  .filters{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;margin-bottom:18px}
  .seg{display:inline-flex;background:var(--card);border:1px solid var(--border);border-radius:10px;padding:3px;box-shadow:var(--shadow)}
  .seg button{border:0;background:none;color:var(--ink2);font:inherit;font-size:13px;padding:6px 12px;border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;gap:5px}
  .seg button:hover{background:var(--wash);color:var(--ink)}
  .seg button[aria-pressed=true]{background:var(--chip);color:var(--chip-ink);font-weight:650}
  .span{font-size:13px;color:var(--ink2)}
  .badge{font-size:12px;font-weight:600;color:#8a5a00;background:#fff3d6;border:1px solid #f2d48a;padding:3px 9px;border-radius:999px}
  :host([theme=dark]) .badge{color:#f6cf75;background:#2e2610;border-color:#5a4a1c}
  .btn{border:1px solid var(--border);background:var(--card);color:var(--ink);font:inherit;font-size:13px;border-radius:8px;padding:6px 12px;cursor:pointer;box-shadow:var(--shadow)}
  .btn:hover{background:var(--wash)}
  button:focus-visible,[tabindex]:focus-visible{outline:2px solid var(--line);outline-offset:2px}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px}
  .kpi{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px 16px 10px;box-shadow:var(--shadow);cursor:pointer;text-align:left;font:inherit;color:inherit}
  .kpi[aria-pressed=true]{border-color:var(--line);box-shadow:inset 0 0 0 1px var(--line)}
  .kpi .l{font-size:13px;color:var(--ink2)}
  .kpi .v{font-size:26px;font-weight:650;margin:4px 0 2px;letter-spacing:-.3px}
  .delta{font-size:12.5px;display:flex;gap:5px;align-items:center;color:var(--ink2)}
  .delta b{font-weight:650}
  .delta.good b{color:var(--good)} .delta.bad b{color:var(--bad)}
  .kpi svg{display:block;margin-top:6px}
  .grid{display:grid;grid-template-columns:repeat(12,1fr);gap:14px}
  .card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:16px 18px;box-shadow:var(--shadow);min-width:0}
  .c12{grid-column:span 12}.c7{grid-column:span 7}.c5{grid-column:span 5}
  @media (max-width:960px){.c7,.c5{grid-column:span 12}}
  @media (max-width:640px){.bar{padding:10px 14px;flex-wrap:wrap}.domain{display:none}main{padding:14px 12px 32px}.pbar{display:none}.card{padding:14px}}
  .head{display:flex;align-items:flex-start;gap:12px;margin-bottom:12px;flex-wrap:wrap}
  .head h2{font-size:15px;margin:0;font-weight:650}
  .head p{margin:2px 0 0;font-size:12.5px;color:var(--ink2)}
  .tabs{display:inline-flex;flex-wrap:wrap;gap:2px;background:var(--track);border-radius:8px;padding:2px}
  .tabs button{border:0;background:none;font:inherit;font-size:12.5px;color:var(--ink2);padding:4px 10px;border-radius:6px;cursor:pointer}
  .tabs button[aria-pressed=true]{background:var(--card);color:var(--ink);font-weight:600;box-shadow:0 0 0 1px var(--border)}
  .link{border:0;background:none;color:var(--ink2);font:inherit;font-size:12.5px;cursor:pointer;text-decoration:underline;text-underline-offset:3px;padding:4px}
  .legend{display:flex;gap:16px;font-size:12.5px;color:var(--ink2);margin:-4px 0 6px;flex-wrap:wrap}
  .legend span{display:inline-flex;align-items:center;gap:6px}
  .key{width:16px;height:0;border-top:2px solid var(--line)} .key.prev{border-top:2px dashed var(--prev)}
  .chart{position:relative;width:100%}
  .chart svg{display:block;width:100%;overflow:visible}
  .chart svg:focus{outline:none} .chart svg:focus-visible{outline:2px solid var(--line);outline-offset:4px;border-radius:4px}
  .ax{font-size:11px;fill:var(--ink2);font-variant-numeric:tabular-nums}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{font-weight:500;color:var(--ink2);text-align:left;font-size:12px;padding:0 8px 8px;border-bottom:1px solid var(--grid)}
  td{padding:7px 8px;border-bottom:1px solid var(--grid);vertical-align:middle}
  tr:last-child td{border-bottom:0}
  th.n,td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  td .sub{display:block;color:var(--ink2);font-size:12px;margin-top:1px}
  tbody tr:hover td{background:var(--wash)}
  .bl td{border-bottom:0;padding:4px 8px}
  .bl .bcell{width:34%}
  .bl td.name{width:40%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:0}
  .track{height:14px;background:var(--track);border-radius:0 4px 4px 0;position:relative}
  .fill{height:100%;background:var(--line);border-radius:0 4px 4px 0;min-width:2px}
  .wide .track{height:10px}
  .scroll{max-height:420px;overflow:auto}
  .stack{display:flex;gap:2px;height:22px;margin:4px 0 12px}
  .stack div{height:100%;min-width:3px}
  .stack div:first-child{border-radius:4px 0 0 4px}.stack div:last-child{border-radius:0 4px 4px 0}
  .dlegend{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:18px}
  .dlegend div{font-size:12.5px;color:var(--ink2);display:flex;flex-direction:column;gap:2px}
  .dlegend b{color:var(--ink);font-size:18px;font-weight:650}
  .sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}
  .sub-h{font-size:13px;font-weight:600;margin:0 0 6px;display:flex;align-items:center;justify-content:space-between}
  .heatwrap{overflow-x:auto}
  .heat{min-width:600px;display:grid;grid-template-columns:38px repeat(24,1fr);gap:2px;font-size:11px;color:var(--ink2)}
  .heat .cell{aspect-ratio:1.5;border-radius:3px;min-height:12px}
  .heat .cell:hover{outline:2px solid var(--ink);outline-offset:-1px}
  .heat .hl{text-align:center;font-variant-numeric:tabular-nums}
  .heat .dl{align-self:center}
  .scale{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink2);margin-top:10px;justify-content:flex-end}
  .scale i{display:block;width:140px;height:10px;border-radius:3px}
  .tip{position:fixed;z-index:10;pointer-events:none;background:var(--card);color:var(--ink);border:1px solid var(--border);border-radius:10px;
    padding:9px 11px;font-size:12.5px;box-shadow:0 6px 24px rgba(0,0,0,.14);min-width:150px;opacity:0;transition:opacity .1s}
  .tip.on{opacity:1}
  .tip .t{color:var(--ink2);margin-bottom:5px;font-size:12px}
  .tip .r{display:flex;align-items:center;gap:8px;margin-top:3px}
  .tip .r b{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums}
  .tip .r span{color:var(--ink2)}
  .tip .k{width:12px;border-top:2px solid}
  .livestrip{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;background:var(--card);border:1px solid var(--border);border-left:3px solid #53c556;border-radius:10px;padding:9px 14px;margin:-4px 0 14px;font-size:13px;box-shadow:var(--shadow)}
  .livestrip[hidden]{display:none}
  .livestrip b{font-weight:650;margin-right:4px}
  .livestrip .lp{background:var(--track);border-radius:999px;padding:2px 10px;color:var(--ink);font-variant-numeric:tabular-nums}
  .livestrip .lp em{font-style:normal;font-weight:650;color:var(--line)}
  .foot{margin-top:18px;font-size:12px;color:var(--ink2)}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  `;

  const METRICS = {
    visitors: { label: 'Visitors', short: 'Visitors', fmt: fmt },
    pageviews: { label: 'Page views', short: 'Page views', fmt: fmt },
    sessions: { label: 'Sessions', short: 'Sessions', fmt: fmt },
    clicks: { label: 'Clicks & events', short: 'Clicks', fmt: fmt },
    duration: { label: 'Avg. visit duration', short: 'Duration', fmt: fmtDur, avg: true },
    bounce: { label: 'Bounce rate', short: 'Bounce rate', fmt: (x) => fmtPct(x), avg: true, lowerIsBetter: true },
  };
  const RANGES = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months']];
  const LOGO = () => svg('svg', { width: 26, height: 26, viewBox: '0 0 26 26', 'aria-hidden': 'true' },
    svg('circle', { cx: 13, cy: 13, r: 11.5, fill: 'none', stroke: '#8ebaa5', 'stroke-width': 2 }),
    svg('path', { d: 'M13 4.5 16 13h-6z', fill: '#fff' }), svg('path', { d: 'M13 21.5 10 13h6z', fill: '#077f42' }),
    svg('circle', { cx: 13, cy: 13, r: 1.6, fill: '#283a30' }));

  /* ───────────────────────── real data: Supabase ───────────────────────── */
  const LANG_NAMES = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch (e) { return null; } })();
  function supabaseSource({ url, key, readKey }) {
    const base = url.replace(/\/+$/, '');
    return async ({ from, to }) => {
      const res = await fetch(`${base}/rest/v1/rpc/lc_stats`, {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_from: from, p_to: to, p_key: readKey }),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        const err = new Error(/invalid read key/.test(msg) ? 'The read key was not accepted.' : `Supabase answered ${res.status}: ${msg.slice(0, 200)}`);
        err.badKey = /invalid read key/.test(msg) || res.status === 401;
        throw err;
      }
      const d = await res.json();
      d.languages = (d.languages || []).map((l) => ({ ...l, name: (LANG_NAMES && l.name.length === 2 && LANG_NAMES.of(l.name)) || l.name }));
      return d;
    };
  }
  function liveSource({ url, key, readKey }) {
    const base = url.replace(/\/+$/, '');
    return async () => {
      const res = await fetch(`${base}/rest/v1/rpc/lc_live_now`, {
        method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_key: readKey }),
      });
      if (!res.ok) throw new Error('live ' + res.status);
      return res.json();
    };
  }
  const STORE = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
                  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };

  /* ───────────────────────── component ───────────────────────── */
  class LcAnalytics extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._source = sampleSource;
      this.isSample = true;
      this.state = { days: Number(this.getAttribute('range')) || 30, metric: 'visitors', audience: 'countries', tables: {}, hover: null };
    }
    set source(fn) { this._source = fn; this.isSample = false; if (this.isConnected) { this.renderShell(); this.load(); } }
    get source() { return this._source; }

    connectedCallback() {
      if (!this.hasAttribute('theme') && matchMedia('(prefers-color-scheme: dark)').matches) this.setAttribute('theme', 'dark');
      const cfg = window.LC_CONFIG || {};
      this.cfg = {
        url: this.getAttribute('supabase-url') || cfg.supabaseUrl || '',
        key: this.getAttribute('supabase-key') || cfg.supabaseKey || '',
        siteUrl: (this.getAttribute('site-url') || cfg.siteUrl || '').replace(/\/+$/, ''),
      };
      if (this.cfg.url && this.cfg.key && this._source === sampleSource) {
        this.isSample = false;
        this.readKey = STORE.get('lc-read-key');
        if (!this.readKey) { this.renderShell(); this.connectScreen(); this._ro = new ResizeObserver(() => this.data && this.drawTrend()); this._ro.observe(this); return; }
        this._source = supabaseSource({ ...this.cfg, readKey: this.readKey });
        this._refresh = setInterval(() => { if (!document.hidden && !this.$main.classList.contains('loading')) this.load(true); }, 60000);
      }
      this.renderShell();
      this.load();
      this._ro = new ResizeObserver(() => { if (this.data) { this.drawTrend(); } });
      this._ro.observe(this);
      this.startLive();
    }
    disconnectedCallback() { this._ro?.disconnect(); clearInterval(this._live); clearInterval(this._refresh); }

    connectScreen(message) {
      this.$seg.replaceChildren(); this.$span.textContent = '';
      const input = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Paste the read key', 'aria-label': 'Read key',
        style: 'flex:1;min-width:220px;font:inherit;font-size:14px;padding:9px 12px;border-radius:8px;border:1px solid var(--axis);background:var(--card);color:var(--ink)' });
      const go = () => {
        const v = input.value.trim(); if (!v) return;
        STORE.set('lc-read-key', v); this.readKey = v;
        this._source = supabaseSource({ ...this.cfg, readKey: v });
        clearInterval(this._refresh);
        this._refresh = setInterval(() => { if (!document.hidden && !this.$main.classList.contains('loading')) this.load(true); }, 60000);
        this.renderShell(); this.load(); this.startLive();
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      this.$body.replaceChildren(el('section', { class: 'card', style: 'max-width:560px;margin:40px auto' },
        el('h2', { style: 'margin:0 0 6px;font-size:18px', text: 'Connect to your analytics' }),
        el('p', { style: 'margin:0 0 16px;color:var(--ink2);font-size:14px;line-height:1.5',
          text: 'Paste the read key from the Supabase setup (the last line of schema.sql). It stays in this browser only, so visitors of this page can\'t see your numbers.' }),
        message ? el('p', { style: 'color:var(--bad);font-size:13px;margin:0 0 12px', text: message }) : null,
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, input, el('button', { class: 'btn', style: 'background:var(--brand);color:#fff;border-color:var(--brand)', onclick: go }, 'Connect'))));
      setTimeout(() => input.focus(), 0);
    }

    range() {
      const to = new Date(); to.setHours(0, 0, 0, 0);
      return { from: iso(addDays(to, -(this.state.days - 1))), to: iso(to) };
    }
    async load(quiet) {
      if (!quiet) this.$main.classList.add('loading');
      const r = this.range();
      try {
        const d = await this._source(r);
        d.totals = d.totals || summarize(d.series);
        d.previousTotals = d.previousTotals || summarize(d.previousSeries || []);
        this.data = d; this.r = r;
        this.render();
      } catch (e) {
        console.error('[lc-analytics]', e);
        if (e.badKey) { STORE.set('lc-read-key', null); this.readKey = null; return this.connectScreen(e.message); }
        if (quiet && this.data) return;
        this.$body.replaceChildren(el('div', { class: 'card', text: 'Could not load analytics data: ' + (e.message || e) }));
      } finally { this.$main.classList.remove('loading'); }
    }
    startLive() {
      clearInterval(this._live);
      if (this.isSample) { this._live = setInterval(() => this.tickLive(), 15000); return; }
      this._liveFn = liveSource({ ...this.cfg, readKey: this.readKey });
      const poll = async () => {
        if (document.hidden || !this.readKey) return;
        try { this.live = await this._liveFn(); this.showLive(); } catch (e) { /* keep last value */ }
      };
      poll();
      this._live = setInterval(poll, 15000);
    }
    showLive() {
      const L = this.live || { count: this.data?.activeNow ?? 0, pages: [] };
      if (this.$live) this.$live.textContent = `${L.count} on the site now`;
      const strip = this.$liveStrip;
      if (!strip) return;
      if (!L.count || !(L.pages || []).length) { strip.hidden = true; return; }
      strip.hidden = false;
      strip.replaceChildren(el('i', { class: 'dot', 'aria-hidden': 'true' }), el('b', { text: `Live now · ${L.count} ${L.count === 1 ? 'visitor' : 'visitors'}` }),
        ...L.pages.slice(0, 8).map((p) => el('span', { class: 'lp' }, p.path, el('em', { text: ` ${p.value}` }))));
    }
    tickLive() {
      if (!this.data) return;
      const n = Math.max(1, (this.data.activeNow || 8) + Math.round((Math.random() - 0.5) * 4));
      this.data.activeNow = n;
      const paths = ['/', '/housing', '/meldezettel', '/jku-first-steps', '/student-jobs'];
      const pages = {}; for (let i = 0; i < n; i++) { const p = paths[Math.min(paths.length - 1, Math.floor(Math.pow(Math.random(), 1.6) * paths.length))]; pages[p] = (pages[p] || 0) + 1; }
      this.live = { count: n, pages: Object.entries(pages).map(([path, value]) => ({ path, value })).sort((a, b) => b.value - a.value) };
      this.showLive();
    }

    renderShell() {
      const s = this.shadowRoot;
      s.replaceChildren();
      s.append(el('style', { text: CSS }));
      this.$tip = el('div', { class: 'tip', role: 'presentation' });
      this.$live = el('span', { text: '— on the site now' });
      const themeBtn = el('button', { class: 'iconbtn', title: 'Toggle light / dark', 'aria-label': 'Toggle light or dark theme',
        onclick: (ev) => { const dk = this.getAttribute('theme') !== 'dark'; this.setAttribute('theme', dk ? 'dark' : 'light'); ev.currentTarget.textContent = dk ? '☀ Light' : '☾ Dark'; this.render(); } }, this.getAttribute('theme') === 'dark' ? '☀ Light' : '☾ Dark');
      s.append(el('header', { class: 'bar' },
        el('div', { class: 'logo' }, LOGO(), el('span', {}, 'Linz Compass ', el('small', { text: '· Analytics' }))),
        el('div', { class: 'spacer' }),
        el('div', { class: 'live', 'aria-live': 'polite' }, el('i', { class: 'dot', 'aria-hidden': 'true' }), this.$live),
        el('small', { class: 'domain', style: 'opacity:.7;font-size:13px', text: this.getAttribute('site') || '' }),
        themeBtn));
      this.$seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Date range' });
      this.$span = el('span', { class: 'span' });
      const filters = el('div', { class: 'filters' }, this.$seg, this.$span, el('div', { class: 'spacer' }),
        this.isSample ? el('span', { class: 'badge', title: 'Generated sample data — connect a real source to replace it' }, 'Sample data') : null,
        !this.isSample && this.readKey ? el('button', { class: 'btn', title: 'Forget the read key in this browser',
          onclick: () => { STORE.set('lc-read-key', null); this.readKey = null; clearInterval(this._refresh); clearInterval(this._live); this.live = null; this.data = null; this.connectScreen(); } }, 'Disconnect') : null,
        el('button', { class: 'btn', onclick: () => this.exportCsv() }, '↓ Export CSV'));
      this.$body = el('div');
      this.$liveStrip = el('div', { class: 'livestrip', hidden: true, 'aria-live': 'polite' });
      this.$main = el('main', {}, filters, this.$liveStrip, this.$body);
      s.append(this.$main, this.$tip);
    }

    render() {
      if (!this.data) return;
      this.dark = this.getAttribute('theme') === 'dark';
      const d = this.data;
      if (this.isSample && !this.live) this.tickLive(); else this.showLive();
      // range buttons
      this.$seg.replaceChildren(...RANGES.map(([n, label]) => el('button', {
        'aria-pressed': String(this.state.days === n),
        onclick: () => { this.state.days = n; this.load(); },
      }, this.state.days === n ? el('b', { 'aria-hidden': 'true', text: '✓' }) : null, label)));
      this.$span.textContent = `${dLong(this.r.from)} – ${dLong(this.r.to)} · compared with the ${this.state.days} days before`;

      this.$body.replaceChildren(
        this.kpis(),
        el('div', { class: 'grid' },
          this.trendCard(),
          this.pagesCard(), this.referrersCard(),
          this.eventsCard(), this.audienceCard(),
          this.heatCard(),
          this.clickMapCard()),
        el('p', { class: 'foot', text: this.isSample
          ? 'Showing generated sample data. Set element.source = async ({from, to}) => yourData to connect Plausible, Umami, GA4 or your own tracking.'
          : `Data range ${this.r.from} → ${this.r.to}.` }));
      this.drawTrend();
    }

    /* ── KPI tiles ── */
    kpis() {
      const { totals: t, previousTotals: p, series } = this.data;
      return el('div', { class: 'kpis' }, Object.entries(METRICS).map(([k, m]) => {
        const cur = t[k], prev = p[k];
        const ch = prev ? (cur - prev) / prev : 0;
        const up = ch >= 0, good = m.lowerIsBetter ? !up : up;
        const deltaTxt = (up ? '+' : '−') + Math.abs(ch * 100).toFixed(1) + '%';
        // sparkline
        const vals = series.map((r) => r[k]), W = 140, H = 26;
        const mn = Math.min(...vals), mx = Math.max(...vals), sx = W / Math.max(1, vals.length - 1);
        const pts = vals.map((v, i) => `${(i * sx).toFixed(1)},${(H - 2 - ((v - mn) / (mx - mn || 1)) * (H - 4)).toFixed(1)}`).join(' ');
        return el('button', {
          class: 'kpi', 'aria-pressed': String(this.state.metric === k),
          'aria-label': `${m.label} ${m.fmt(cur)}${prev ? `, ${deltaTxt} versus previous period` : ''}. Show in chart.`,
          onclick: () => { this.state.metric = k; this.render(); },
        },
        el('div', { class: 'l', text: m.label }),
        el('div', { class: 'v', text: m.fmt(cur) }),
        prev ? el('div', { class: `delta ${good ? 'good' : 'bad'}` },
          el('b', { text: `${up ? '▲' : '▼'} ${deltaTxt}` }), el('span', { text: 'vs prev.' }))
          : el('div', { class: 'delta' }, el('span', { text: 'no data before' })),
        svg('svg', { width: '100%', height: H, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
          svg('polyline', { points: pts, fill: 'none', stroke: 'var(--line)', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' })));
      }));
    }

    /* ── card scaffolding ── */
    card(cls, title, subtitle, controls, ...body) {
      return el('section', { class: `card ${cls}` },
        el('div', { class: 'head' }, el('div', {}, el('h2', { text: title }), subtitle ? el('p', { text: subtitle }) : null),
          el('div', { class: 'spacer' }), controls), ...body);
    }
    tableToggle(id) {
      const on = !!this.state.tables[id];
      return el('button', { class: 'link', 'aria-pressed': String(on), onclick: () => { this.state.tables[id] = !on; this.render(); } }, on ? 'Show chart' : 'Show table');
    }

    /* ── trend ── */
    trendCard() {
      const k = this.state.metric, m = METRICS[k];
      const tabs = el('div', { class: 'tabs', role: 'group', 'aria-label': 'Metric' }, Object.entries(METRICS).map(([key, mm]) =>
        el('button', { 'aria-pressed': String(key === k), onclick: () => { this.state.metric = key; this.render(); } }, mm.short)));
      const showTable = this.state.tables.trend;
      this.$trend = el('div', { class: 'chart' });
      let body;
      if (showTable) {
        const { series, previousSeries } = this.data;
        body = el('div', { class: 'scroll' }, el('table', {},
          el('thead', {}, el('tr', {}, el('th', { text: 'Date' }), el('th', { class: 'n', text: m.label }), el('th', { class: 'n', text: 'Previous period' }))),
          el('tbody', {}, series.map((r, i) => el('tr', {}, el('td', { text: dLong(r.date) }), el('td', { class: 'n', text: m.fmt(r[k]) }),
            el('td', { class: 'n', text: previousSeries[i] ? m.fmt(previousSeries[i][k]) : '—' }))))));
        this.$trend = null;
      } else {
        body = [el('div', { class: 'legend' }, el('span', {}, el('i', { class: 'key' }), 'This period'),
          el('span', {}, el('i', { class: 'key prev' }), 'Previous period')), this.$trend];
      }
      return this.card('c12', 'Traffic over time', `${m.label} per day`, el('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, tabs, this.tableToggle('trend')), body);
    }
    drawTrend() {
      const box = this.$trend;
      if (!box || !box.isConnected) return;
      const k = this.state.metric, m = METRICS[k];
      const cur = this.data.series, prev = this.data.previousSeries || [];
      const W = Math.max(320, box.clientWidth), H = 270, M = { t: 10, r: 12, b: 26, l: k === 'duration' ? 58 : 46 };
      const n = cur.length, pw = W - M.l - M.r, ph = H - M.t - M.b;
      const vals = cur.map((r) => r[k]).concat(prev.map((r) => r[k]));
      const { top, ticks } = niceScale(Math.max(...vals) * 1.05, 4, (k === 'bounce' || k === 'duration') ? 0 : 1); // counts: whole-number ticks
      const x = (i) => M.l + (n === 1 ? pw / 2 : (i * pw) / (n - 1));
      const y = (v) => M.t + ph * (1 - v / top);
      const tickFmt = k === 'bounce' ? (v) => fmtPct(v, 0) : k === 'duration' ? (v) => fmtDur(v) : fmtShort;
      const line = (rows) => rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r[k]).toFixed(1)}`).join('');
      const g = svg('g');
      ticks.forEach((t) => {
        g.append(svg('line', { x1: M.l, x2: W - M.r, y1: y(t), y2: y(t), stroke: t === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }));
        g.append(svg('text', { x: M.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'ax' }, tickFmt(t)));
      });
      const nl = Math.max(2, Math.min(8, Math.floor(pw / 90)));
      const seen = new Set();
      for (let j = 0; j < nl; j++) {
        const i = Math.round((j * (n - 1)) / (nl - 1)); if (seen.has(i)) continue; seen.add(i);
        g.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': j === 0 ? 'start' : j === nl - 1 ? 'end' : 'middle', class: 'ax' },
          this.state.days >= 365 ? parse(cur[i].date).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }) : dShort(cur[i].date)));
      }
      if (prev.length === n) g.append(svg('path', { d: line(prev), fill: 'none', stroke: 'var(--prev)', 'stroke-width': 1.5, 'stroke-dasharray': '4 4' }));
      g.append(svg('path', { d: `${line(cur)}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`, fill: 'var(--area)' }));
      g.append(svg('path', { d: line(cur), fill: 'none', stroke: 'var(--line)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      const hair = svg('line', { y1: M.t, y2: M.t + ph, stroke: 'var(--ink2)', 'stroke-width': 1, opacity: 0 });
      const dotP = svg('circle', { r: 4, fill: 'var(--card)', stroke: 'var(--prev)', 'stroke-width': 2, opacity: 0 });
      const dot = svg('circle', { r: 5, fill: 'var(--line)', stroke: 'var(--card)', 'stroke-width': 2, opacity: 0 });
      g.append(hair, dotP, dot);
      const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, tabindex: 0, role: 'img',
        'aria-label': `${m.label} per day from ${dShort(cur[0].date)} to ${dShort(cur[n - 1].date)}. Total ${m.fmt(this.data.totals[k])}. Use arrow keys to read values.` }, g);
      const show = (i, ev) => {
        i = Math.max(0, Math.min(n - 1, i)); this.state.hover = i;
        const X = x(i);
        hair.setAttribute('x1', X); hair.setAttribute('x2', X); hair.setAttribute('opacity', 0.5);
        dot.setAttribute('cx', X); dot.setAttribute('cy', y(cur[i][k])); dot.setAttribute('opacity', 1);
        if (prev[i]) { dotP.setAttribute('cx', X); dotP.setAttribute('cy', y(prev[i][k])); dotP.setAttribute('opacity', 1); }
        const rect = s.getBoundingClientRect(), sc = rect.width / W;
        const pos = ev && ev.clientX != null ? ev : { clientX: rect.left + X * sc, clientY: rect.top + y(cur[i][k]) * sc };
        this.tip(pos, dLong(cur[i].date), [
          { color: 'var(--line)', value: m.fmt(cur[i][k]), label: 'this period' },
          prev[i] ? { color: 'var(--prev)', dashed: true, value: m.fmt(prev[i][k]), label: dShort(prev[i].date) } : null]);
      };
      const hide = () => { [hair, dot, dotP].forEach((e) => e.setAttribute('opacity', 0)); this.hideTip(); };
      s.addEventListener('pointermove', (ev) => {
        const rect = s.getBoundingClientRect(), px = ((ev.clientX - rect.left) / rect.width) * W;
        show(Math.round(((px - M.l) / pw) * (n - 1)), ev);
      });
      s.addEventListener('pointerleave', hide);
      s.addEventListener('blur', hide);
      s.addEventListener('focus', () => show(this.state.hover ?? n - 1));
      s.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); show((this.state.hover ?? n - 1) + (ev.key === 'ArrowRight' ? 1 : -1)); }
      });
      box.replaceChildren(s);
    }

    /* ── bar list (a table with inline bars) ── */
    barList(rows, { nameHead = 'Name', valueHead = 'Visitors', total, wide } = {}) {
      const max = Math.max(...rows.map((r) => r.value), 1);
      total = total || sum(rows, 'value') || 1;
      return el('table', { class: `bl ${wide ? 'wide' : ''}` },
        el('thead', {}, el('tr', {}, el('th', { text: nameHead }), el('th', { class: 'bcell' }, el('span', { class: 'sr', text: 'Share' })),
          el('th', { class: 'n', text: valueHead }), el('th', { class: 'n', text: '%' }))),
        el('tbody', {}, rows.map((r) => {
          const tr = el('tr', {},
            el('td', { class: 'name', title: r.name }, r.name, r.sub ? el('span', { class: 'sub', text: r.sub }) : null),
            el('td', { class: 'bcell', 'aria-hidden': 'true' }, el('div', { class: 'track' }, el('div', { class: 'fill', style: `width:${(r.value / max) * 100}%` }))),
            el('td', { class: 'n', text: fmt(r.value) }),
            el('td', { class: 'n', style: 'color:var(--ink2)', text: fmtPct(r.value / total) }));
          tr.addEventListener('pointermove', (ev) => this.tip(ev, r.name, [{ color: 'var(--line)', value: fmt(r.value), label: `${valueHead.toLowerCase()} · ${fmtPct(r.value / total)}` }]));
          tr.addEventListener('pointerleave', () => this.hideTip());
          return tr;
        })));
    }

    pagesCard() {
      const pages = [...this.data.pages].sort((a, b) => b.views - a.views);
      const max = Math.max(...pages.map((p) => p.views), 1);
      const t = el('table', {},
        el('thead', {}, el('tr', {}, el('th', { text: 'Page' }), el('th', { class: 'n', text: 'Views' }), el('th', { class: 'pbar', style: 'width:22%' }, el('span', { class: 'sr', text: 'Share' })),
          el('th', { class: 'n', text: 'Visitors' }), el('th', { class: 'n', text: 'Avg. time' }))),
        el('tbody', {}, pages.map((p) => el('tr', {},
          el('td', {}, p.title, el('span', { class: 'sub', text: p.path })),
          el('td', { class: 'n', text: fmt(p.views) }),
          el('td', { class: 'pbar', 'aria-hidden': 'true' }, el('div', { class: 'track', style: 'height:10px' }, el('div', { class: 'fill', style: `width:${(p.views / max) * 100}%` }))),
          el('td', { class: 'n', text: fmt(p.visitors) }),
          el('td', { class: 'n', text: fmtDur(p.avgTime) })))));
      return this.card('c7', 'Top pages', 'Most viewed pages in this period', null, t);
    }
    referrersCard() {
      return this.card('c5', 'Where visitors come from', 'Referrers & sources', null,
        this.barList(this.data.referrers, { nameHead: 'Source', valueHead: 'Visitors', total: this.data.totals.visitors }));
    }
    eventsCard() {
      const rows = this.data.events.map((e) => ({ name: e.name, sub: e.page, value: e.value }));
      return this.card('c7', 'Clicks & events', 'Tracked buttons, links and actions', null,
        this.barList(rows, { nameHead: 'Event', valueHead: 'Clicks', wide: true }));
    }
    audienceCard() {
      const dev = this.data.devices.slice(0, 3), tot = sum(dev, 'value') || 1, cols = ['var(--s1)', 'var(--s2)', 'var(--s3)'];
      const stack = el('div', { class: 'stack', role: 'img', 'aria-label': 'Devices: ' + dev.map((d) => `${d.name} ${fmtPct(d.value / tot, 0)}`).join(', ') },
        dev.map((d, i) => {
          const seg = el('div', { style: `width:${(d.value / tot) * 100}%;background:${cols[i]}` });
          seg.addEventListener('pointermove', (ev) => this.tip(ev, d.name, [{ color: cols[i], value: fmt(d.value), label: `visitors · ${fmtPct(d.value / tot)}` }]));
          seg.addEventListener('pointerleave', () => this.hideTip());
          return seg;
        }));
      const legend = el('div', { class: 'dlegend' }, dev.map((d, i) => el('div', {},
        el('span', {}, el('i', { class: 'sw', style: `background:${cols[i]}` }), d.name), el('b', { text: fmtPct(d.value / tot, 0) }), el('span', { text: fmt(d.value) + ' visitors' }))));
      const which = this.state.audience;
      const tabs = el('div', { class: 'tabs' }, [['countries', 'Countries'], ['languages', 'Languages']].map(([key, label]) =>
        el('button', { 'aria-pressed': String(which === key), onclick: () => { this.state.audience = key; this.render(); } }, label)));
      return this.card('c5', 'Audience', 'Devices, countries and browser languages', null,
        el('p', { class: 'sub-h', text: 'Devices' }), stack, legend,
        el('div', { class: 'sub-h' }, el('span', { text: which === 'countries' ? 'Countries' : 'Languages' }), tabs),
        this.barList(this.data[which], { nameHead: which === 'countries' ? 'Country' : 'Language', valueHead: 'Visitors' }));
    }
    clickMapCard() {
      const pages = this.data.clickPages || [];
      const site = this.cfg && this.cfg.siteUrl;
      const rows = pages.map((p) => ({ name: p.path, value: p.value }));
      const body = pages.length ? this.barList(rows, { nameHead: 'Page', valueHead: 'Clicks' }) : el('p', { style: 'color:var(--ink2);font-size:13px', text: 'No clicks recorded in this period yet.' });
      if (pages.length) {
        body.querySelectorAll('tbody tr').forEach((tr, i) => {
          const td = tr.querySelector('td.name'); const path = pages[i].path;
          if (site && this.readKey) {
            const a = el('a', { href: `${site}${path}#lc-heatmap=${this.readKey}`, target: '_blank', rel: 'noopener', style: 'color:var(--line);font-weight:600' }, path);
            td.replaceChildren(a, el('span', { class: 'sub', text: 'Open click map ↗' }));
          }
        });
      }
      const note = site ? 'Opens the live page with a heat overlay of where people clicked (last 30 days).'
        : this.isSample ? 'With real data, each page links to a heat overlay of where people clicked.' : 'Set siteUrl in config.js to open click maps.';
      return this.card('c12', 'Click maps', note, null, body);
    }

    heatCard() {
      const hrs = this.data.hours, days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const flat = hrs.flat(), mx = Math.max(...flat, 1), mn = Math.min(...flat);
      const stops = this.dark ? ['#1c2721', '#24503a', '#2fa86a', '#a6e8c2'] : ['#eaf4ee', '#8ebaa5', '#077f42', '#0b3d24'];
      const showTable = this.state.tables.heat;
      let body;
      if (showTable) {
        body = el('div', { class: 'scroll' }, el('table', {},
          el('thead', {}, el('tr', {}, el('th', { text: 'Day' }), Array.from({ length: 24 }, (_, h) => el('th', { class: 'n', text: String(h).padStart(2, '0') })))),
          el('tbody', {}, hrs.map((row, d) => el('tr', {}, el('td', { text: days[d] }), row.map((v) => el('td', { class: 'n', text: fmt(v) })))))));
      } else {
        const grid = el('div', { class: 'heat', role: 'img', 'aria-label': 'Visitors by weekday and hour of day. Use "Show table" for exact values.' }, el('span'));
        for (let h = 0; h < 24; h++) grid.append(el('span', { class: 'hl', text: h % 3 === 0 ? String(h).padStart(2, '0') : '' }));
        hrs.forEach((row, d) => {
          grid.append(el('span', { class: 'dl', text: days[d] }));
          row.forEach((v, h) => {
            const c = el('div', { class: 'cell', style: `background:${ramp(stops, (v - mn) / (mx - mn || 1))}` });
            c.addEventListener('pointermove', (ev) => this.tip(ev, `${days[d]} ${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00`, [{ color: 'var(--line)', value: fmt(v), label: 'visitors' }]));
            c.addEventListener('pointerleave', () => this.hideTip());
            grid.append(c);
          });
        });
        body = [el('div', { class: 'heatwrap' }, grid), el('div', { class: 'scale' }, el('span', { text: fmt(mn) }),
          el('i', { style: `background:linear-gradient(90deg,${stops.join(',')})` }), el('span', { text: fmt(mx) + ' visitors' }))];
      }
      return this.card('c12', 'Busiest hours', 'Visitors by weekday and hour (Vienna time)', this.tableToggle('heat'), body);
    }

    /* ── tooltip ── */
    tip(ev, title, rows) {
      const t = this.$tip;
      t.replaceChildren(el('div', { class: 't', text: title }), ...rows.filter(Boolean).map((r) =>
        el('div', { class: 'r' }, el('i', { class: 'k', style: `border-top:2px ${r.dashed ? 'dashed' : 'solid'} ${r.color}` }), el('b', { text: r.value }), el('span', { text: r.label }))));
      t.classList.add('on');
      const w = t.offsetWidth, h = t.offsetHeight;
      let X = ev.clientX + 14, Y = ev.clientY + 14;
      if (X + w > innerWidth - 8) X = ev.clientX - w - 14;
      if (Y + h > innerHeight - 8) Y = ev.clientY - h - 14;
      t.style.left = Math.max(8, X) + 'px'; t.style.top = Math.max(8, Y) + 'px';
    }
    hideTip() { this.$tip.classList.remove('on'); }

    exportCsv() {
      if (!this.data) return;
      const cols = ['date', 'visitors', 'pageviews', 'sessions', 'clicks', 'duration', 'bounce'];
      const csv = [cols.join(',')].concat(this.data.series.map((r) => cols.map((c) => (typeof r[c] === 'number' ? +r[c].toFixed(3) : r[c])).join(','))).join('\n');
      const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `linz-compass-analytics_${this.r.from}_${this.r.to}.csv` });
      this.shadowRoot.append(a); a.click(); a.remove();
    }
  }

  if (!customElements.get('lc-analytics')) customElements.define('lc-analytics', LcAnalytics);
})();
