'use strict';
// FastFlare CDN client (the same API the page at arthwarrior3201.github.io/FastFlare/live-cdn.html uses).
//   Stored files: PUT /cdn/upload?name=..&done=1[&video=1] -> { bundle, key, file }
//                 GET /cdn/BUNDLE?list=1   (X-FF-Key)  -> { files: [...] }
//                 GET /cdn/BUNDLE/NAME     (X-FF-Key, Range)
//   Live:         POST /cdn/live/start -> { id, key, publish }
//                 PUT  /cdn/live/ID/SEQ  (X-FF-Publish, X-FF-Key)   one-second pieces, in order
//                 GET  /cdn/live/ID      (X-FF-Key) -> { mime, first, last, ended, started }
//                 GET  /cdn/live/ID/SEQ  (X-FF-Key) -> 200 bytes | 425 not_yet | 410 gone | 404
//                 POST /cdn/live/ID/end  (X-FF-Publish)
const API = (process.env.FASTFLARE_API || 'https://129-225-87-247.sslip.io').replace(/\/+$/, '');
const OWNER = process.env.FASTFLARE_TOKEN || '';

class FFError extends Error {
  constructor(status, code) { super(code || 'fastflare_error'); this.status = status; this.code = code; }
}

async function call(path, { method = 'GET', headers = {}, body, timeout = 20000 } = {}) {
  const r = await fetch(API + path, { method, headers, body, cache: 'no-store', signal: AbortSignal.timeout(timeout) });
  return r;
}
async function jsonOrThrow(r) {
  let j = {};
  try { j = await r.json(); } catch {}
  if (!r.ok) throw new FFError(r.status, j.error);
  return j;
}

module.exports = {
  API,
  FFError,
  // Server-side upload (used for small generated files; browsers upload large files straight to FastFlare).
  async upload(name, buf, { video = false } = {}) {
    const h = { 'Content-Type': 'application/octet-stream' };
    if (OWNER) h.Authorization = 'Bearer ' + OWNER;
    const q = `/cdn/upload?done=1${video ? '&video=1' : ''}&name=${encodeURIComponent(name)}`;
    return jsonOrThrow(await call(q, { method: 'PUT', headers: h, body: buf, timeout: 120000 }));
  },
  async list(bundle, key) {
    return jsonOrThrow(await call(`/cdn/${encodeURIComponent(bundle)}?list=1`, { headers: { 'X-FF-Key': key } }));
  },
  // Returns the raw Response so the body can be streamed on to the viewer.
  async file(bundle, name, key, range) {
    const h = { 'X-FF-Key': key };
    if (range) h.Range = range;
    const r = await fetch(`${API}/cdn/${encodeURIComponent(bundle)}/${name.split('/').map(encodeURIComponent).join('/')}?route=native`, { headers: h, cache: 'no-store' });
    return r;
  },
  async liveStart() { return jsonOrThrow(await call('/cdn/live/start', { method: 'POST' })); },
  async liveInfo(id, key) { return jsonOrThrow(await call(`/cdn/live/${id}`, { headers: { 'X-FF-Key': key }, timeout: 8000 })); },
  async liveSegment(id, seq, key) { return call(`/cdn/live/${id}/${seq}`, { headers: { 'X-FF-Key': key }, timeout: 15000 }); },
  async liveEnd(id, publish) {
    try { await call(`/cdn/live/${id}/end`, { method: 'POST', headers: { 'X-FF-Publish': publish }, timeout: 8000 }); } catch {}
  },
};
