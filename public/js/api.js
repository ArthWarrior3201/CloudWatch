// Talking to CloudWatch, and uploading straight to FastFlare CDN.

export const state = { user: null, unread: 0, config: null, categories: [] };

// Where the CloudWatch API lives. Empty = the same site that serves these pages. On GitHub Pages,
// config.js points it at the API server (like TurboShot's config.js).
const cfg = window.CLOUDWATCH || {};
export const API = String(cfg.API_BASE || '').replace(/\/+$/, '');
// Which backend answers the app's calls: 'server' (the Node API in server/) or 'fastflare-data'.
export const BACKEND = cfg.BACKEND === 'fastflare-data' ? 'fastflare-data' : 'server';
export const FF_API = String(cfg.FASTFLARE_API || 'https://129-225-87-247.sslip.io').replace(/\/+$/, '');
// The app's own base address (e.g. https://user.github.io/CloudWatch/), for share links.
export const APP_BASE = new URL('..', import.meta.url).href;
export const appUrl = (path) => APP_BASE + '#' + path;
export const apiUrl = (path) => API + path;

// The session token is kept in this browser and sent as a header, because the pages (GitHub Pages)
// and the API are on different sites, where browsers block cookies.
const TOKEN_KEY = 'cw-token';
export const token = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } },
  set: (t) => { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch {} },
};
export function authHeaders(h = {}) { const t = token.get(); if (t) h.Authorization = 'Bearer ' + t; h['x-cw'] = '1'; return h; }

// Media addresses come back as "/media/..."; point them at the API server.
function absolutize(v) {
  if (typeof v === 'string') return v.startsWith('/media/') ? API + v : v;
  if (Array.isArray(v)) return v.map(absolutize);
  if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = absolutize(v[k]); }
  return v;
}

export class ApiError extends Error { constructor(status, code, msg) { super(msg); this.status = status; this.code = code; } }

export async function api(method, url, body) {
  // FastFlare Data mode: no CloudWatch server; calls are answered by the adapter.
  if (BACKEND === 'fastflare-data') {
    const { handle } = await import('./backends/fastflare-data.js');
    try {
      const j = (await handle(method, url, body, FF_API)) || {};
      if (j.token) { token.set(j.token); delete j.token; }
      return absolutize(j);
    }
    catch (e) { throw new ApiError(e.status || 0, e.code, e.message); }
  }
  const opt = { method, headers: authHeaders(), credentials: 'omit', cache: 'no-store' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(API + url, opt); } catch { throw new ApiError(0, 'offline', 'Could not reach CloudWatch. Check your connection.'); }
  let j = {};
  try { j = await r.json(); } catch {}
  if (r.status === 401 && token.get() && j.error === 'login_required') token.set('');
  if (!r.ok) throw new ApiError(r.status, j.error, j.message || messageFor(j.error) || `Something went wrong (${r.status}).`);
  if (j.token) { token.set(j.token); delete j.token; }
  return absolutize(j);
}
export const get = (u) => api('GET', u);
export const post = (u, b = {}) => api('POST', u, b);
export const patch = (u, b = {}) => api('PATCH', u, b);
export const del = (u, b) => api('DELETE', u, b);

const FF_ERRORS = {
  storage_full: 'FastFlare is full right now. Please try again later.',
  daily_limit: 'Your network has reached today\'s FastFlare upload limit. Please try again tomorrow.',
  too_large: 'This file is larger than FastFlare allows.',
  name_required: 'This file name is not allowed.',
  cdn_upload_disabled: 'Uploads to FastFlare are paused right now.',
  too_many_streams: 'FastFlare has too many live streams right now. Try again shortly.',
  invalid_key: 'The stream key was refused.',
  not_found: 'Not found.',
};
export const messageFor = (code) => FF_ERRORS[code];

// Uploads a file straight from the browser to FastFlare, which encrypts it and returns { bundle, key }.
// Then CloudWatch checks the key with FastFlare and stores it sealed. Returns { asset, xhr }.
export function uploadToFastFlare(file, { name, video = false, onProgress } = {}) {
  const xhr = new XMLHttpRequest();
  const p = new Promise((resolve, reject) => {
    const safe = (name || file.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-120) || 'file';
    xhr.open('PUT', `${state.config.fastflare}/cdn/upload?done=1${video ? '&video=1' : ''}&name=${encodeURIComponent(safe)}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total, e.loaded, e.total); };
    xhr.onload = () => {
      let j = {}; try { j = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status !== 201 || !j.key || !j.bundle) return reject(new ApiError(xhr.status, j.error, FF_ERRORS[j.error] || `FastFlare refused the upload (${j.error || xhr.status}).`));
      resolve(j);
    };
    xhr.onerror = () => reject(new ApiError(0, 'offline', 'The upload to FastFlare failed. Check your connection and try again.'));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', 'Upload cancelled.'));
    xhr.send(file);
  }).then((ff) => post('/api/assets', { bundle: ff.bundle, key: ff.key, kind: video ? 'video' : 'image' }));
  return { promise: p, abort: () => xhr.abort() };
}

// Resize an image in the browser before upload (avatars, banners, thumbnails).
export async function resizeImage(file, maxW, maxH, { square = false, type = 'image/jpeg', quality = 0.88 } = {}) {
  const bmp = await createImageBitmap(file);
  let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; }
  const scale = Math.min(1, maxW / sw, maxH / sh);
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
  c.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, type, quality));
}
