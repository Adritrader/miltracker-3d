/*
 * consent.js — cookie choice on the static pages (conflicts, briefings, about,
 * privacy). Same record as the app (frontend/src/utils/consent.js), so a
 * visitor answers once for the whole site. Monetag is loaded only when the
 * visitor allowed advertising:
 *   <script src="/consent.js" data-ad-src="https://…/tag.min.js" data-ad-zone="123" defer></script>
 * Without data-ad-zone the page has no ads and only shows the choice.
 * Any element with [data-cookie-settings] reopens the choice.
 */
(function () {
  var KEY = 'lw3d_cookie_consent';
  var VERSION = 2;
  var me = document.currentScript;
  var adSrc = me && me.getAttribute('data-ad-src');
  var adZone = me && me.getAttribute('data-ad-zone');

  function read() {
    try {
      var c = JSON.parse(localStorage.getItem(KEY) || 'null');
      return c && c.v === VERSION ? c : null;
    } catch (e) { return null; }
  }

  function loadAds() {
    if (!adSrc || !adZone || !/^https:\/\//.test(adSrc)) return;
    if (document.querySelector('script[data-zone="' + adZone + '"]')) return;
    var s = document.createElement('script');
    s.src = adSrc;
    s.setAttribute('data-zone', adZone);
    s.setAttribute('data-cfasync', 'false');
    s.async = true;
    document.head.appendChild(s);
  }

  function save(analytics, ads) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ v: VERSION, essential: true, analytics: analytics, ads: ads, timestamp: Date.now() }));
    } catch (e) { /* storage blocked: ask again next time */ }
    // Pages with Google Analytics (pro.html) start it in Consent Mode "denied"
    if (typeof window.gtag === 'function') {
      try { window.gtag('consent', 'update', { analytics_storage: analytics ? 'granted' : 'denied' }); } catch (e) { /* ignore */ }
    }
    if (ads) loadAds();
    close();
  }

  var bar = null;
  function close() { if (bar) { bar.remove(); bar = null; } }

  function show() {
    if (bar) return;
    var c = read() || {};
    bar = document.createElement('div');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Cookie choices');
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:1000;background:rgba(5,8,16,.97);border-top:1px solid rgba(0,255,136,.2);'
      + 'font:13px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#c0cfe0;padding:12px 16px';
    bar.innerHTML =
      '<div style="max-width:1100px;margin:0 auto;display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center">'
      + '<p style="flex:1 1 420px;margin:0"><b style="color:#00ff88">LiveWar3D</b> uses essential storage to work. With your permission we also use '
      + 'analytics cookies (Google Analytics) and advertising cookies (Monetag). <a href="/privacy.html#cookies" style="color:#00e5ff">Details</a></p>'
      + '<label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-k="analytics"' + (c.analytics ? ' checked' : '') + '> Analytics</label>'
      + '<label style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-k="ads"' + (c.ads ? ' checked' : '') + '> Advertising</label>'
      + '<span style="display:flex;gap:8px">'
      + '<button type="button" data-act="save" style="font:inherit;padding:7px 14px;border-radius:7px;border:1px solid rgba(192,207,224,.3);background:transparent;color:#c0cfe0;cursor:pointer">Save my choice</button>'
      + '<button type="button" data-act="essential" style="font:inherit;padding:7px 14px;border-radius:7px;border:1px solid rgba(192,207,224,.3);background:transparent;color:#c0cfe0;cursor:pointer">Essential only</button>'
      + '<button type="button" data-act="all" style="font:inherit;font-weight:600;padding:7px 14px;border-radius:7px;border:0;background:#00ff88;color:#050810;cursor:pointer">Accept all</button>'
      + '</span></div>';
    bar.addEventListener('click', function (e) {
      var act = e.target && e.target.getAttribute('data-act');
      if (act === 'all') save(true, true);
      else if (act === 'essential') save(false, false);
      else if (act === 'save') {
        save(bar.querySelector('[data-k="analytics"]').checked, bar.querySelector('[data-k="ads"]').checked);
      }
    });
    document.body.appendChild(bar);
  }

  function start() {
    var c = read();
    if (!c) show();
    else if (c.ads) loadAds();
    document.addEventListener('click', function (e) {
      var el = e.target && e.target.closest && e.target.closest('[data-cookie-settings]');
      if (el) { e.preventDefault(); show(); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
