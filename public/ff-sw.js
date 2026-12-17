// CloudWatch media helper (service worker). <video> and <img> can't send the X-FF-Key header that
// FastFlare CDN needs, so the page points them at "__ff/<bundle>/<name>?k=<key>" on its own site and
// this worker fetches the real file from FastFlare with the key in the header (Range included, so
// seeking works). Only "__ff/" addresses are touched; everything else goes to the network as usual.
var FF_API = 'https://129-225-87-247.sslip.io';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'config' && /^https:\/\/[^/]+$/.test(e.data.api || '')) FF_API = e.data.api;
});

self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  var m = u.pathname.match(/\/__ff\/([A-Za-z0-9_-]{8,40})\/(.+)$/);
  if (!m || u.origin !== self.location.origin) return;
  var key = u.searchParams.get('k') || '';
  var api = u.searchParams.get('a') || FF_API;
  if (!/^ffk_[A-Za-z0-9_-]{10,}$/.test(key) || !/^https:\/\/[^/]+$/.test(api)) { e.respondWith(new Response('', { status: 403 })); return; }
  var h = { 'X-FF-Key': key };
  var range = e.request.headers.get('range');
  if (range) h.Range = range;
  e.respondWith(fetch(api + '/cdn/' + m[1] + '/' + m[2] + '?route=native', { headers: h, mode: 'cors', credentials: 'omit', cache: 'no-store' }).then(function (r) {
    var out = new Headers();
    ['content-type', 'content-length', 'content-range'].forEach(function (k) { var v = r.headers.get(k); if (v) out.set(k, v); });
    out.set('accept-ranges', 'bytes');
    out.set('cache-control', 'private, max-age=3600');
    return new Response(r.body, { status: r.status === 403 ? 404 : r.status, statusText: r.statusText, headers: out });
  }).catch(function () { return new Response('', { status: 502 }); }));
});
