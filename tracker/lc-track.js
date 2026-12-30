/*!
 * lc-track.js — cookieless visit & click tracker for Linz Compass
 *
 * Add one line before </body> on every page:
 *   <script src="https://dezaki1.github.io/linz-compass-analytics/tracker/lc-track.js"
 *           data-supabase-url="https://YOUR-PROJECT.supabase.co"
 *           data-supabase-key="YOUR-PUBLISHABLE-OR-ANON-KEY" defer></script>
 *
 * What it records: page views, time on page, clicks on links/buttons (and click positions for the
 * click map), a 30-second "still here" heartbeat for the live-visitor count, referrer domain, device class, browser language, approximate country (time zone).
 * What it never does: set cookies, use localStorage/sessionStorage, fingerprint, or send IDs.
 * Respects "Do Not Track" and Global Privacy Control. Skips localhost unless data-allow-localhost.
 *
 * Name important elements for nicer reports:   <a href="..." data-track="Download housing checklist">
 * Exclude an element (and its children):         data-track-ignore
 *
 * Click-map overlay: open any page with  #lc-heatmap=YOUR_READ_KEY  at the end of the URL.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  if (!script) return;
  var BASE = (script.getAttribute('data-supabase-url') || '').replace(/\/+$/, '');
  var KEY = script.getAttribute('data-supabase-key') || '';
  if (!BASE || !KEY) return;

  var heatKey = (location.hash.match(/lc-heatmap=([a-f0-9]+)/i) || [])[1];
  if (heatKey) return showHeatmap(heatKey);

  var local = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.local)$/.test(location.hostname);
  if (local && !script.hasAttribute('data-allow-localhost')) return;
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true) return;
  if (navigator.webdriver && !script.hasAttribute('data-allow-localhost')) return;

  /* ── context ── */
  var TZ = {
    'Europe/Vienna': 'Austria', 'Europe/Berlin': 'Germany', 'Europe/Busingen': 'Germany', 'Europe/Zurich': 'Switzerland',
    'Europe/Rome': 'Italy', 'Europe/Paris': 'France', 'Europe/Madrid': 'Spain', 'Europe/Lisbon': 'Portugal',
    'Europe/London': 'United Kingdom', 'Europe/Dublin': 'Ireland', 'Europe/Amsterdam': 'Netherlands', 'Europe/Brussels': 'Belgium',
    'Europe/Prague': 'Czechia', 'Europe/Bratislava': 'Slovakia', 'Europe/Budapest': 'Hungary', 'Europe/Ljubljana': 'Slovenia',
    'Europe/Zagreb': 'Croatia', 'Europe/Belgrade': 'Serbia', 'Europe/Sarajevo': 'Bosnia & Herzegovina', 'Europe/Skopje': 'North Macedonia',
    'Europe/Tirane': 'Albania', 'Europe/Podgorica': 'Montenegro', 'Europe/Warsaw': 'Poland', 'Europe/Bucharest': 'Romania',
    'Europe/Sofia': 'Bulgaria', 'Europe/Athens': 'Greece', 'Europe/Istanbul': 'Türkiye', 'Europe/Kiev': 'Ukraine', 'Europe/Kyiv': 'Ukraine',
    'Europe/Moscow': 'Russia', 'Europe/Stockholm': 'Sweden', 'Europe/Oslo': 'Norway', 'Europe/Copenhagen': 'Denmark', 'Europe/Helsinki': 'Finland',
    'Asia/Kolkata': 'India', 'Asia/Calcutta': 'India', 'Asia/Karachi': 'Pakistan', 'Asia/Dhaka': 'Bangladesh', 'Asia/Kathmandu': 'Nepal',
    'Asia/Tehran': 'Iran', 'Asia/Kabul': 'Afghanistan', 'Asia/Baghdad': 'Iraq', 'Asia/Damascus': 'Syria', 'Asia/Beirut': 'Lebanon',
    'Asia/Amman': 'Jordan', 'Asia/Riyadh': 'Saudi Arabia', 'Asia/Dubai': 'UAE', 'Asia/Qatar': 'Qatar', 'Asia/Shanghai': 'China',
    'Asia/Hong_Kong': 'Hong Kong', 'Asia/Taipei': 'Taiwan', 'Asia/Tokyo': 'Japan', 'Asia/Seoul': 'South Korea', 'Asia/Jakarta': 'Indonesia',
    'Asia/Manila': 'Philippines', 'Asia/Ho_Chi_Minh': 'Vietnam', 'Asia/Saigon': 'Vietnam', 'Asia/Bangkok': 'Thailand',
    'Asia/Kuala_Lumpur': 'Malaysia', 'Asia/Singapore': 'Singapore', 'Asia/Tashkent': 'Uzbekistan', 'Asia/Almaty': 'Kazakhstan',
    'Asia/Baku': 'Azerbaijan', 'Asia/Tbilisi': 'Georgia', 'Asia/Yerevan': 'Armenia',
    'Africa/Algiers': 'Algeria', 'Africa/Tunis': 'Tunisia', 'Africa/Casablanca': 'Morocco', 'Africa/Cairo': 'Egypt', 'Africa/Lagos': 'Nigeria',
    'Africa/Accra': 'Ghana', 'Africa/Nairobi': 'Kenya', 'Africa/Addis_Ababa': 'Ethiopia', 'Africa/Douala': 'Cameroon', 'Africa/Johannesburg': 'South Africa',
    'America/New_York': 'United States', 'America/Chicago': 'United States', 'America/Denver': 'United States', 'America/Los_Angeles': 'United States',
    'America/Toronto': 'Canada', 'America/Vancouver': 'Canada', 'America/Mexico_City': 'Mexico', 'America/Bogota': 'Colombia',
    'America/Sao_Paulo': 'Brazil', 'America/Argentina/Buenos_Aires': 'Argentina', 'America/Lima': 'Peru', 'America/Santiago': 'Chile',
    'Australia/Sydney': 'Australia', 'Australia/Melbourne': 'Australia'
  };
  var country = 'Other';
  try { country = TZ[Intl.DateTimeFormat().resolvedOptions().timeZone] || 'Other'; } catch (e) {}
  var lang = (navigator.language || '').slice(0, 2).toLowerCase() || null;
  function device() {
    var w = Math.min(screen.width || innerWidth, innerWidth || screen.width);
    var touch = matchMedia && matchMedia('(pointer: coarse)').matches;
    return w < 768 ? 'mobile' : (touch && w < 1200) ? 'tablet' : 'desktop';
  }
  function referrer() {
    if (!document.referrer) return 'Direct';
    try {
      var h = new URL(document.referrer).hostname.replace(/^www\./, '');
      return h === location.hostname.replace(/^www\./, '') ? null : h; // internal navigation → not an entry
    } catch (e) { return 'Direct'; }
  }

  /* ── sending ── */
  function send(ev) {
    ev.path = ev.path || location.pathname;
    try {
      fetch(BASE + '/rest/v1/rpc/lc_track', {
        method: 'POST',
        keepalive: true,
        headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ e: ev })
      })['catch'](function () {});
    } catch (e) {}
  }

  /* ── page views & time on page ── */
  var current = null, visibleSince = 0, visibleMs = 0, firstView = true;
  function startView() {
    current = location.pathname;
    visibleMs = 0; visibleSince = document.visibilityState === 'visible' ? Date.now() : 0;
    send({ type: 'pageview', title: (document.title || '').slice(0, 200), referrer: firstView ? referrer() : null,
           device: device(), lang: lang, country: country });
    firstView = false;
  }
  function endView() {
    if (!current) return;
    if (visibleSince) visibleMs += Date.now() - visibleSince;
    if (visibleMs > 500) send({ type: 'leave', path: current, duration_ms: Math.round(visibleMs) });
    current = null; visibleSince = 0;
  }
  document.addEventListener('visibilitychange', function () {
    if (!current) return;
    if (document.visibilityState === 'hidden') {
      if (visibleSince) { visibleMs += Date.now() - visibleSince; visibleSince = 0; }
      if (visibleMs > 500) send({ type: 'leave', path: current, duration_ms: Math.round(visibleMs) });
      visibleMs = 0; // count only time since the last report
    } else {
      visibleSince = Date.now();
      send({ type: 'ping', path: current });          // back on the page → live again
    }
  });
  // live visitors: heartbeat every 30 s while the page is visible (not stored as events)
  setInterval(function () {
    if (current && document.visibilityState === 'visible') send({ type: 'ping', path: current });
  }, 30000);
  // single-page apps (React router etc.)
  function onRoute() { if (location.pathname !== current) { endView(); startView(); } }
  ['pushState', 'replaceState'].forEach(function (m) {
    var orig = history[m];
    history[m] = function () { var r = orig.apply(this, arguments); setTimeout(onRoute, 0); return r; };
  });
  addEventListener('popstate', onRoute);

  /* ── clicks ── */
  var lastClick = 0;
  function label(el) {
    if (el.hasAttribute('data-track')) return el.getAttribute('data-track');
    var t = (el.getAttribute('aria-label') || el.innerText || el.value || el.title || '').replace(/\s+/g, ' ').trim();
    if (!t) { var img = el.querySelector && el.querySelector('img[alt]'); if (img) t = img.alt; }
    return (t || el.tagName.toLowerCase()).slice(0, 80);
  }
  document.addEventListener('click', function (e) {
    var now = Date.now();
    if (now - lastClick < 250) return;
    lastClick = now;
    var t = e.target && e.target.closest ? e.target : null;
    if (!t || t.closest('[data-track-ignore]')) return;
    var el = t.closest('a[href],button,[data-track],input[type=submit],input[type=button],[role=button],summary,label');
    var doc = document.documentElement;
    var ev = {
      type: 'click',
      x: +(e.pageX / Math.max(doc.scrollWidth, 1)).toFixed(4),
      y: Math.round(e.pageY),
      vw: innerWidth
    };
    if (el && !el.matches('input[type=password],input[type=email],input[type=text],textarea')) {
      ev.name = label(el);
      if (el.tagName === 'A') {
        try {
          var u = new URL(el.href, location.href);
          var outbound = u.hostname !== location.hostname;
          ev.target = outbound ? u.hostname.replace(/^www\./, '') : u.pathname;
          if (outbound && !el.hasAttribute('data-track')) ev.name = 'Outbound: ' + ev.target;
          if (/\.(pdf|docx?|xlsx?|zip|pptx?)$/i.test(u.pathname) && !el.hasAttribute('data-track')) ev.name = 'Download: ' + u.pathname.split('/').pop();
          if (/^(mailto|tel):/.test(el.getAttribute('href') || '')) { ev.target = el.getAttribute('href').split(':')[0]; ev.name = ev.target === 'mailto' ? 'Email link' : 'Phone link'; }
        } catch (err) {}
      }
    }
    send(ev);
  }, true);

  addEventListener('pagehide', endView);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startView); else startView();

  /* ── click-map overlay (owner only, needs the read key) ── */
  function showHeatmap(key) {
    function cls(w) { return w < 768 ? 0 : w < 1200 ? 1 : 2; }
    function draw(all) {
      var me = cls(innerWidth);
      var points = all.filter(function (p) { return cls(p[2] || 1280) === me; }); // same screen class only
      var doc = document.documentElement, W = doc.scrollWidth, H = doc.scrollHeight;
      var c = document.createElement('canvas');
      c.width = W; c.height = H;
      c.style.cssText = 'position:absolute;left:0;top:0;width:' + W + 'px;height:' + H + 'px;z-index:2147483646;pointer-events:none;mix-blend-mode:multiply';
      var g = c.getContext('2d'), R = Math.max(18, Math.min(40, W / 40));
      // 1) accumulate intensity in alpha
      points.forEach(function (p) {
        var x = p[0] * W, y = p[1], gr = g.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(0, 'rgba(0,0,0,0.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x - R, y - R, 2 * R, 2 * R);
      });
      // 2) colour by intensity (sage → green → amber → red)
      var img = g.getImageData(0, 0, W, H), d = img.data;
      var stops = [[142, 186, 165], [7, 127, 66], [242, 166, 0], [220, 60, 61]];
      for (var i = 0; i < d.length; i += 4) {
        var a = d[i + 3] / 255; if (!a) continue;
        var s = Math.min(a * 1.6, 1) * (stops.length - 1), k = Math.min(Math.floor(s), stops.length - 2), f = s - k;
        for (var j = 0; j < 3; j++) d[i + j] = stops[k][j] + (stops[k + 1][j] - stops[k][j]) * f;
        d[i + 3] = Math.min(255, 70 + a * 300);
      }
      g.putImageData(img, 0, 0);
      document.body.appendChild(c);
      var bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#283a30;color:#fff;font:13px system-ui,sans-serif;padding:10px 14px;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25);display:flex;gap:12px;align-items:center';
      bar.textContent = 'Click map · ' + points.length + ' clicks on ' + ['phones', 'tablets', 'desktops'][me] + ' · last 30 days ';
      var x = document.createElement('button');
      x.textContent = 'Close'; x.style.cssText = 'background:#077f42;color:#fff;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit';
      x.onclick = function () { c.remove(); bar.remove(); history.replaceState(null, '', location.pathname + location.search); };
      bar.appendChild(x); document.body.appendChild(bar);
    }
    function go() {
      fetch(BASE + '/rest/v1/rpc/lc_clicks', {
        method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_path: location.pathname, p_days: 30, p_key: key })
      }).then(function (r) { if (!r.ok) throw new Error('Read key not accepted'); return r.json(); })
        .then(function (pts) { setTimeout(function () { draw(pts || []); }, 400); })
        ['catch'](function (e) { alert('Click map: ' + e.message); });
    }
    if (document.readyState === 'complete') go(); else addEventListener('load', go);
  }
})();
