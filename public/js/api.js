// Talking to CloudWatch, and uploading straight to FastFlare CDN.

export const state = { user: null, unread: 0, config: null, categories: [] };

export class ApiError extends Error { constructor(status, code, msg) { super(msg); this.status = status; this.code = code; } }

export async function api(method, url, body) {
  const opt = { method, headers: { 'x-cw': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, opt); } catch { throw new ApiError(0, 'offline', 'Could not reach CloudWatch. Check your connection.'); }
  let j = {};
  try { j = await r.json(); } catch {}
  if (!r.ok) throw new ApiError(r.status, j.error, j.message || messageFor(j.error) || `Something went wrong (${r.status}).`);
  return j;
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
