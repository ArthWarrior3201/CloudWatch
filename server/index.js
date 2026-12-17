'use strict';
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const C = require('./crypto');
const FF = require('./fastflare');
const live = require('./live');

const DATA = path.resolve(process.env.CW_DATA_DIR || path.join(__dirname, '..', 'data'));
fs.mkdirSync(DATA, { recursive: true });
C.loadMasterSecret(DATA);
const db = require('./db').open(DATA);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.use(express.json({ limit: '256kb' }));

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------
const now = () => Date.now();
const q = (sql) => db.prepare(sql);
const one = (sql, ...a) => q(sql).get(...a);
const all = (sql, ...a) => q(sql).all(...a);
const run = (sql, ...a) => q(sql).run(...a);
function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const ID_ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function newId(n = 11) {
  const b = require('node:crypto').randomBytes(n);
  let s = '';
  for (let i = 0; i < n; i++) s += ID_ABC[b[i] & 63];
  return s;
}
class HttpError extends Error { constructor(status, code, msg) { super(msg || code); this.status = status; this.code = code; } }
const bad = (code, msg) => new HttpError(400, code, msg);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const intParam = (v, d, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

// Simple in-memory rate limiter: `limit` actions per `windowMs` per key.
const buckets = new Map();
function limited(key, limit, windowMs) {
  const t = now(); let b = buckets.get(key);
  if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b); }
  return ++b.n > limit;
}
setInterval(() => { const t = now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60000).unref();
function rate(name, limit, windowMs) {
  return (req, res, next) => {
    const who = req.user ? 'u' + req.user.id : 'ip' + req.ip;
    if (limited(name + ':' + who, limit, windowMs)) return next(new HttpError(429, 'slow_down', 'You are doing that too often. Wait a moment and try again.'));
    next();
  };
}

// ---------------------------------------------------------------------------------------------
// Sessions (no email needed: a handle and a password make an account)
// ---------------------------------------------------------------------------------------------
const SESSION_MS = 60 * 24 * 3600 * 1000;
// Sessions are bearer tokens (Authorization: Bearer ...), not cookies: the pages can be on GitHub
// Pages while the API is on another site, and browsers block cookies between sites.
function newSession(userId) {
  const t = C.token(32);
  run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', C.sha256(t), userId, now(), now() + SESSION_MS);
  return t;
}
const bearer = (req) => { const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.get('authorization') || ''); return m ? m[1] : null; };

// CORS: the pages may be served from GitHub Pages (or anywhere listed in CW_ALLOWED_ORIGINS).
const ALLOWED = new Set((process.env.CW_ALLOWED_ORIGINS || 'https://arthwarrior3201.github.io').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean));
app.use((req, res, next) => {
  const o = req.get('origin');
  if (o && (ALLOWED.has(o) || ALLOWED.has('*') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CW, Range');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
app.use((req, res, next) => {
  const t = bearer(req);
  if (t) {
    const s = one('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', C.sha256(t), now());
    if (s) req.user = s;
  }
  next();
});
// Changes must come from CloudWatch's own pages (a cross-site form can't add this header).
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-cw') !== '1') return next(new HttpError(403, 'bad_origin'));
  next();
});
const auth = (req, res, next) => (req.user ? next() : next(new HttpError(401, 'login_required', 'Sign in to do that.')));

// ---------------------------------------------------------------------------------------------
// Shapes sent to the browser
// ---------------------------------------------------------------------------------------------
const subCount = (uid) => one('SELECT COUNT(*) n FROM subscriptions WHERE channel_id = ?', uid).n;
function channelOut(u, full) {
  if (!u) return null;
  const o = { id: u.id, handle: u.handle, name: u.display_name, avatar: u.avatar_asset ? `/media/avatar/${u.id}?v=${u.avatar_asset}` : null };
  if (full) {
    o.bio = u.bio; o.banner = u.banner_asset ? `/media/banner/${u.id}?v=${u.banner_asset}` : null;
    o.subscribers = subCount(u.id); o.joined = u.created_at;
    o.videoCount = one("SELECT COUNT(*) n FROM videos WHERE user_id = ? AND visibility = 'public' AND kind = 'video'", u.id).n;
    o.zapCount = one("SELECT COUNT(*) n FROM videos WHERE user_id = ? AND visibility = 'public' AND kind = 'zap'", u.id).n;
    o.totalViews = one("SELECT COALESCE(SUM(views),0) n FROM videos WHERE user_id = ? AND visibility = 'public'", u.id).n;
  }
  return o;
}
const VCOLS = `v.*, u.handle, u.display_name, u.avatar_asset`;
function videoOut(v) {
  return {
    id: v.id, kind: v.kind, title: v.title, duration: v.duration, views: v.views, likes: v.likes,
    createdAt: v.created_at, visibility: v.visibility, width: v.width, height: v.height,
    thumb: v.thumb_asset ? mediaUrl('thumb', v, `?v=${v.thumb_asset}`) : null,
    channel: { id: v.user_id, handle: v.handle, name: v.display_name, avatar: v.avatar_asset ? `/media/avatar/${v.user_id}?v=${v.avatar_asset}` : null },
  };
}
function streamOut(s, viewersNow) {
  return {
    id: s.id, title: s.title, description: s.description, category: s.category, status: s.status,
    startedAt: s.started_at, endedAt: s.ended_at, likes: s.likes, peakViewers: s.peak_viewers,
    // FastFlare keeps a stream's recording for 30 days after it ends.
    replay: s.status === 'live' || (!!s.ended_at && now() - s.ended_at < 30 * 86400e3),
    viewers: viewersNow != null ? viewersNow : live.viewerCount(s.id),
    channel: { id: s.user_id, handle: s.handle, name: s.display_name, avatar: s.avatar_asset ? `/media/avatar/${s.user_id}?v=${s.avatar_asset}` : null },
  };
}
function canSee(v, user) { return v.visibility !== 'private' || (user && user.id === v.user_id); }
// <video> and <img> can't send the sign-in header, so a private video's media links carry a
// signature (valid 12 hours) that only the owner is ever given.
function mediaUrl(kind, v, extra = '') {
  let u = `/media/${kind}/${v.id}${extra}`;
  if (v.visibility === 'private') {
    const e = Math.floor(now() / 1000) + 12 * 3600;
    u += (u.includes('?') ? '&' : '?') + `e=${e}&s=${C.sign(`${kind}:${v.id}:${e}`)}`;
  }
  return u;
}
function mediaAllowed(req, kind, v) {
  if (canSee(v, req.user)) return true;
  const e = Number(req.query.e);
  return e > now() / 1000 && typeof req.query.s === 'string' && C.verifySig(`${kind}:${req.params.id}:${e}`, req.query.s);
}
function notify(userIds, type, actorId, extra = {}) {
  const st = q('INSERT INTO notifications (user_id, type, actor_id, video_id, stream_id, comment_id, created_at) VALUES (?,?,?,?,?,?,?)');
  for (const uid of userIds) if (uid !== actorId) st.run(uid, type, actorId, extra.video || null, extra.stream || null, extra.comment || null, now());
}
function ftsIndex(id) {
  run('DELETE FROM videos_fts WHERE video_id = ?', id);
  const v = one('SELECT v.*, u.display_name, u.handle FROM videos v JOIN users u ON u.id = v.user_id WHERE v.id = ?', id);
  if (v && v.visibility === 'public') run('INSERT INTO videos_fts (video_id, title, description, tags, channel) VALUES (?,?,?,?,?)', v.id, v.title, v.description, v.tags, v.display_name + ' ' + v.handle);
}

// ---------------------------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------------------------
const HANDLE_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{2,29}$/;
const RESERVED = new Set(['admin', 'api', 'media', 'studio', 'live', 'zaps', 'cloudwatch', 'login', 'signup', 'settings', 'search', 'watch', 'upload']);

app.get('/api/config', (req, res) => res.json({ fastflare: FF.API, maxZapSeconds: 180 }));

app.post('/api/auth/signup', rate('signup', 5, 3600e3), wrap(async (req, res) => {
  const handle = str(req.body.handle, 30).replace(/^@/, ''), password = typeof req.body.password === 'string' ? req.body.password : '';
  const name = str(req.body.name, 50) || handle;
  if (!HANDLE_RE.test(handle)) throw bad('bad_handle', 'Handles are 3 to 30 letters, numbers, dots, dashes or underscores.');
  if (RESERVED.has(handle.toLowerCase())) throw bad('handle_taken', 'That handle is taken.');
  if (password.length < 8 || password.length > 200) throw bad('weak_password', 'Use a password of at least 8 characters.');
  if (one('SELECT 1 FROM users WHERE handle = ?', handle)) throw bad('handle_taken', 'That handle is taken.');
  const hash = await C.hashPassword(password);
  const r = run('INSERT INTO users (handle, display_name, password_hash, created_at) VALUES (?,?,?,?)', handle, name, hash, now());
  const token = newSession(Number(r.lastInsertRowid));
  res.status(201).json({ token, user: channelOut(one('SELECT * FROM users WHERE id = ?', r.lastInsertRowid), true) });
}));

app.post('/api/auth/login', rate('login', 20, 900e3), wrap(async (req, res) => {
  const handle = str(req.body.handle, 30).replace(/^@/, '');
  const u = one('SELECT * FROM users WHERE handle = ?', handle);
  const ok = u && await C.verifyPassword(String(req.body.password || ''), u.password_hash);
  if (!ok) throw new HttpError(401, 'bad_login', 'That handle and password don\'t match.');
  res.json({ token: newSession(u.id), user: channelOut(u, true) });
}));

app.post('/api/auth/logout', (req, res) => {
  const t = bearer(req);
  if (t) run('DELETE FROM sessions WHERE token_hash = ?', C.sha256(t));
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const unread = one('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read = 0', req.user.id).n;
  res.json({ user: channelOut(req.user, true), unread });
});

app.patch('/api/me', auth, wrap(async (req, res) => {
  const b = req.body, u = req.user;
  const name = b.name !== undefined ? str(b.name, 50) : u.display_name;
  const bio = b.bio !== undefined ? str(b.bio, 1000) : u.bio;
  if (!name) throw bad('name_required', 'Your channel needs a name.');
  let avatar = u.avatar_asset, banner = u.banner_asset;
  for (const [field, cur] of [['avatarAsset', 'avatar'], ['bannerAsset', 'banner']]) {
    if (b[field] === undefined) continue;
    let val = null;
    if (b[field] !== null) {
      const a = one("SELECT * FROM assets WHERE id = ? AND owner_id = ? AND kind = 'image'", b[field], u.id);
      if (!a) throw bad('bad_asset');
      val = a.id;
    }
    if (cur === 'avatar') avatar = val; else banner = val;
  }
  run('UPDATE users SET display_name = ?, bio = ?, avatar_asset = ?, banner_asset = ? WHERE id = ?', name, bio, avatar, banner, u.id);
  if (name !== u.display_name) for (const v of all("SELECT id FROM videos WHERE user_id = ?", u.id)) ftsIndex(v.id);
  res.json({ user: channelOut(one('SELECT * FROM users WHERE id = ?', u.id), true) });
}));

app.post('/api/me/password', auth, rate('pw', 10, 3600e3), wrap(async (req, res) => {
  const { current, next: nw } = req.body;
  if (!await C.verifyPassword(String(current || ''), req.user.password_hash)) throw new HttpError(401, 'bad_login', 'Your current password is wrong.');
  if (typeof nw !== 'string' || nw.length < 8 || nw.length > 200) throw bad('weak_password', 'Use a password of at least 8 characters.');
  run('UPDATE users SET password_hash = ? WHERE id = ?', await C.hashPassword(nw), req.user.id);
  run('DELETE FROM sessions WHERE user_id = ?', req.user.id);
  res.json({ ok: true, token: newSession(req.user.id) });
}));

app.delete('/api/me', auth, wrap(async (req, res) => {
  if (!await C.verifyPassword(String(req.body.password || ''), req.user.password_hash)) throw new HttpError(401, 'bad_login', 'That password is wrong.');
  // Dropping the encrypted keys makes the files on FastFlare unreadable for good.
  tx(() => {
    for (const s of all("SELECT id FROM streams WHERE user_id = ? AND status = 'live'", req.user.id)) live.endStream(s.id);
    run('DELETE FROM videos_fts WHERE video_id IN (SELECT id FROM videos WHERE user_id = ?)', req.user.id);
    run('UPDATE users SET avatar_asset = NULL, banner_asset = NULL WHERE id = ?', req.user.id);
    run('DELETE FROM videos WHERE user_id = ?', req.user.id);
    run('DELETE FROM assets WHERE owner_id = ?', req.user.id);
    run('DELETE FROM users WHERE id = ?', req.user.id);
  });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------------------------
// Files on FastFlare. The browser uploads straight to FastFlare (so the upload counts against the
// uploader's own network, not this server's), then hands the bundle id and key to CloudWatch,
// which checks the key against FastFlare and keeps it encrypted.
// ---------------------------------------------------------------------------------------------
const IMAGE_MAX = 8 * 1024 * 1024;
app.post('/api/assets', auth, rate('assets', 60, 3600e3), wrap(async (req, res) => {
  const bundle = str(req.body.bundle, 64), key = str(req.body.key, 200), kind = req.body.kind;
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(bundle) || !/^ffk_[A-Za-z0-9_-]{10,}$/.test(key)) throw bad('bad_asset', 'That upload is not valid.');
  if (kind !== 'video' && kind !== 'image') throw bad('bad_kind');
  if (one('SELECT 1 FROM assets WHERE bundle = ?', bundle)) throw bad('asset_used', 'That upload is already in use.');
  let listing;
  try { listing = await FF.list(bundle, key); } catch (e) { throw bad('asset_unverified', 'FastFlare did not accept that upload\'s key.'); }
  const f = listing.files && listing.files[0];
  if (!f) throw bad('asset_empty');
  const mime = String(f.type || '');
  if (kind === 'video' && !/^video\//.test(mime) && !/\.(mp4|m4v|webm|mov|mkv|ogv)$/i.test(f.name)) throw bad('not_video', 'That file is not a video.');
  if (kind === 'image' && (!/^image\/(png|jpeg|webp|gif)$/.test(mime) || f.size > IMAGE_MAX)) throw bad('not_image', 'Use a PNG, JPEG, WebP or GIF image under 8 MB.');
  const sealed = await C.sealKey(key);
  const r = run('INSERT INTO assets (owner_id, bundle, name, size, mime, kind, sealed_key, created_at) VALUES (?,?,?,?,?,?,?,?)', req.user.id, bundle, f.name, f.size, mime || 'video/mp4', kind, sealed, now());
  res.status(201).json({ asset: Number(r.lastInsertRowid), size: f.size, mime });
}));

// ---------------------------------------------------------------------------------------------
// Videos and Zaps
// ---------------------------------------------------------------------------------------------
const CATEGORIES = ['Film & Animation', 'Music', 'Gaming', 'Education', 'Science & Technology', 'Sports', 'Travel & Events', 'Comedy', 'Entertainment', 'News & Politics', 'How-to & Style', 'People & Blogs', 'Pets & Animals', 'Autos & Vehicles', 'Other'];
app.get('/api/categories', (req, res) => res.json({ categories: CATEGORIES }));

function cleanVideoFields(b, existing) {
  const o = {};
  o.title = b.title !== undefined ? str(b.title, 100) : existing.title;
  if (!o.title) throw bad('title_required', 'Add a title.');
  o.description = b.description !== undefined ? str(b.description, 5000) : existing.description;
  o.tags = b.tags !== undefined ? (Array.isArray(b.tags) ? b.tags : String(b.tags).split(',')).map((t) => String(t).trim().replace(/^#/, '').slice(0, 30)).filter(Boolean).slice(0, 15).join(',') : existing.tags;
  o.category = b.category !== undefined ? (CATEGORIES.includes(b.category) ? b.category : 'Other') : existing.category;
  o.visibility = b.visibility !== undefined ? (['public', 'unlisted', 'private'].includes(b.visibility) ? b.visibility : 'public') : existing.visibility;
  return o;
}

app.post('/api/videos', auth, rate('publish', 30, 3600e3), wrap(async (req, res) => {
  const b = req.body, u = req.user;
  const va = one("SELECT * FROM assets WHERE id = ? AND owner_id = ? AND kind = 'video'", b.videoAsset, u.id);
  if (!va) throw bad('bad_asset', 'Upload a video first.');
  if (one('SELECT 1 FROM videos WHERE video_asset = ?', va.id)) throw bad('asset_used');
  let thumb = null;
  if (b.thumbAsset != null) {
    const ta = one("SELECT * FROM assets WHERE id = ? AND owner_id = ? AND kind = 'image'", b.thumbAsset, u.id);
    if (!ta) throw bad('bad_asset');
    thumb = ta.id;
  }
  const f = cleanVideoFields(b, { description: '', tags: '', category: 'Other', visibility: 'public' });
  const duration = Math.max(0, Number(b.duration) || 0), width = intParam(b.width, 0, 0, 16384), height = intParam(b.height, 0, 0, 16384);
  const kind = b.kind === 'zap' ? 'zap' : 'video';
  if (kind === 'zap' && duration > 180.5) throw bad('zap_too_long', 'Zaps can be up to 3 minutes long.');
  const id = newId();
  run(`INSERT INTO videos (id, user_id, kind, title, description, tags, category, visibility, video_asset, thumb_asset, duration, width, height, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, u.id, kind, f.title, f.description, f.tags, f.category, f.visibility, va.id, thumb, duration, width, height, now());
  ftsIndex(id);
  if (f.visibility === 'public') notify(all('SELECT subscriber_id FROM subscriptions WHERE channel_id = ?', u.id).map((r) => r.subscriber_id), kind === 'zap' ? 'new_zap' : 'new_video', u.id, { video: id });
  res.status(201).json({ id });
}));

function getVideo(id) { return one(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.id = ?`, String(id)); }

app.get('/api/videos/:id', (req, res, next) => {
  const v = getVideo(req.params.id);
  if (!v || !canSee(v, req.user)) return next(new HttpError(404, 'not_found', 'This video isn\'t available.'));
  const o = videoOut(v);
  o.description = v.description; o.tags = v.tags ? v.tags.split(',') : []; o.category = v.category;
  o.dislikes = v.dislikes; o.commentCount = v.comment_count;
  o.src = mediaUrl('video', v);
  o.channel.subscribers = subCount(v.user_id);
  o.mine = !!(req.user && req.user.id === v.user_id);
  if (req.user) {
    const r = one('SELECT value FROM reactions WHERE video_id = ? AND user_id = ?', v.id, req.user.id);
    o.myReaction = r ? r.value : 0;
    o.subscribed = !!one('SELECT 1 FROM subscriptions WHERE subscriber_id = ? AND channel_id = ?', req.user.id, v.user_id);
    o.watchLater = !!one('SELECT 1 FROM watch_later WHERE user_id = ? AND video_id = ?', req.user.id, v.id);
    const h = one('SELECT position FROM history WHERE user_id = ? AND video_id = ?', req.user.id, v.id);
    o.resumeAt = h ? h.position : 0;
  }
  res.json({ video: o });
});

// The video's FastFlare key as CloudWatch stores it: public, but sealed (Argon2id + random salt + AES-256-GCM).
app.get('/api/videos/:id/key', (req, res, next) => {
  const v = one('SELECT v.visibility, v.user_id, a.bundle, a.sealed_key FROM videos v JOIN assets a ON a.id = v.video_asset WHERE v.id = ?', req.params.id);
  if (!v || !canSee(v, req.user)) return next(new HttpError(404, 'not_found'));
  res.json({ bundle: v.bundle, cdn: FF.API, sealedKey: C.publicView(v.sealed_key) });
});

app.patch('/api/videos/:id', auth, wrap(async (req, res) => {
  const v = one('SELECT * FROM videos WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (!v) throw new HttpError(404, 'not_found');
  const f = cleanVideoFields(req.body, v);
  let thumb = v.thumb_asset;
  if (req.body.thumbAsset !== undefined) {
    const ta = one("SELECT * FROM assets WHERE id = ? AND owner_id = ? AND kind = 'image'", req.body.thumbAsset, req.user.id);
    if (!ta) throw bad('bad_asset');
    thumb = ta.id;
  }
  run('UPDATE videos SET title = ?, description = ?, tags = ?, category = ?, visibility = ?, thumb_asset = ? WHERE id = ?', f.title, f.description, f.tags, f.category, f.visibility, thumb, v.id);
  ftsIndex(v.id);
  res.json({ ok: true });
}));

app.delete('/api/videos/:id', auth, (req, res, next) => {
  const v = one('SELECT * FROM videos WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (!v) return next(new HttpError(404, 'not_found'));
  tx(() => {
    run('DELETE FROM videos_fts WHERE video_id = ?', v.id);
    run('DELETE FROM notifications WHERE video_id = ?', v.id);
    run('DELETE FROM videos WHERE id = ?', v.id);
    // Forgetting the key makes the encrypted file on FastFlare unreadable.
    run('DELETE FROM assets WHERE id IN (?, ?) AND id NOT IN (SELECT avatar_asset FROM users WHERE avatar_asset IS NOT NULL UNION SELECT banner_asset FROM users WHERE banner_asset IS NOT NULL)', v.video_asset, v.thumb_asset || -1);
  });
  res.json({ ok: true });
});

app.post('/api/videos/:id/react', auth, (req, res, next) => {
  const v = getVideo(req.params.id);
  if (!v || !canSee(v, req.user)) return next(new HttpError(404, 'not_found'));
  const val = [1, -1, 0].includes(req.body.value) ? req.body.value : 0;
  tx(() => {
    run('DELETE FROM reactions WHERE video_id = ? AND user_id = ?', v.id, req.user.id);
    if (val) run('INSERT INTO reactions (video_id, user_id, value, created_at) VALUES (?,?,?,?)', v.id, req.user.id, val, now());
    run(`UPDATE videos SET likes = (SELECT COUNT(*) FROM reactions WHERE video_id = ?1 AND value = 1),
         dislikes = (SELECT COUNT(*) FROM reactions WHERE video_id = ?1 AND value = -1) WHERE id = ?1`, v.id);
  });
  const c = one('SELECT likes, dislikes FROM videos WHERE id = ?', v.id);
  res.json({ myReaction: val, likes: c.likes, dislikes: c.dislikes });
});

// A view counts once per viewer (account, or network when signed out) per 6 hours.
app.post('/api/videos/:id/view', (req, res) => {
  const v = one('SELECT id, visibility, user_id FROM videos WHERE id = ?', req.params.id);
  if (!v || !canSee(v, req.user)) return res.status(404).json({ error: 'not_found' });
  const viewer = req.user ? 'u' + req.user.id : 'ip' + C.sha256(String(req.ip)).slice(0, 24);
  const m = one('SELECT at FROM view_marks WHERE video_id = ? AND viewer = ?', v.id, viewer);
  let counted = false;
  if (!m || now() - m.at > 6 * 3600e3) {
    run('INSERT OR REPLACE INTO view_marks (video_id, viewer, at) VALUES (?,?,?)', v.id, viewer, now());
    run('UPDATE videos SET views = views + 1 WHERE id = ?', v.id);
    counted = true;
  }
  res.json({ counted, views: one('SELECT views FROM videos WHERE id = ?', v.id).views });
});
setInterval(() => run('DELETE FROM view_marks WHERE at < ?', now() - 7 * 3600e3), 3600e3).unref();

app.post('/api/videos/:id/progress', auth, (req, res) => {
  const v = one('SELECT id FROM videos WHERE id = ?', req.params.id);
  if (!v) return res.status(404).json({ error: 'not_found' });
  const pos = Math.max(0, Number(req.body.position) || 0);
  run('INSERT INTO history (user_id, video_id, position, watched_at) VALUES (?,?,?,?) ON CONFLICT(user_id, video_id) DO UPDATE SET position = excluded.position, watched_at = excluded.watched_at', req.user.id, v.id, pos, now());
  res.json({ ok: true });
});

app.post('/api/videos/:id/watch-later', auth, (req, res) => {
  const v = one('SELECT id FROM videos WHERE id = ?', req.params.id);
  if (!v) return res.status(404).json({ error: 'not_found' });
  if (req.body.on) run('INSERT OR IGNORE INTO watch_later (user_id, video_id, added_at) VALUES (?,?,?)', req.user.id, v.id, now());
  else run('DELETE FROM watch_later WHERE user_id = ? AND video_id = ?', req.user.id, v.id);
  res.json({ on: !!req.body.on });
});

// ---------------------------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------------------------
function commentOut(c, user) {
  return {
    id: c.id, body: c.body, likes: c.likes, replies: c.reply_count, createdAt: c.created_at, parentId: c.parent_id,
    liked: user ? !!one('SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?', c.id, user.id) : false,
    mine: !!(user && user.id === c.user_id), byCreator: c.user_id === c.owner_id,
    author: { id: c.user_id, handle: c.handle, name: c.display_name, avatar: c.avatar_asset ? `/media/avatar/${c.user_id}?v=${c.avatar_asset}` : null },
  };
}
const CCOLS = 'c.*, u.handle, u.display_name, u.avatar_asset, v.user_id AS owner_id';
app.get('/api/videos/:id/comments', (req, res, next) => {
  const v = one('SELECT * FROM videos WHERE id = ?', req.params.id);
  if (!v || !canSee(v, req.user)) return next(new HttpError(404, 'not_found'));
  const page = intParam(req.query.page, 0, 0, 1000), parent = req.query.parent ? parseInt(req.query.parent, 10) : null;
  const order = req.query.sort === 'new' || parent ? (parent ? 'c.created_at ASC' : 'c.created_at DESC') : '(c.likes * 3 + c.reply_count) DESC, c.created_at DESC';
  const rows = all(`SELECT ${CCOLS} FROM comments c JOIN users u ON u.id = c.user_id JOIN videos v ON v.id = c.video_id
    WHERE c.video_id = ? AND c.parent_id ${parent ? '= ?' : 'IS NULL'} ORDER BY ${order} LIMIT 21 OFFSET ?`, ...(parent ? [v.id, parent, page * 20] : [v.id, page * 20]));
  res.json({ comments: rows.slice(0, 20).map((c) => commentOut(c, req.user)), more: rows.length > 20 });
});
app.post('/api/videos/:id/comments', auth, rate('comment', 30, 600e3), (req, res, next) => {
  const v = one('SELECT * FROM videos WHERE id = ?', req.params.id);
  if (!v || !canSee(v, req.user)) return next(new HttpError(404, 'not_found'));
  const body = str(req.body.body, 2000);
  if (!body) return next(bad('empty', 'Write something first.'));
  let parent = null;
  if (req.body.parentId) {
    const p = one('SELECT * FROM comments WHERE id = ? AND video_id = ?', req.body.parentId, v.id);
    if (!p) return next(bad('bad_parent'));
    parent = p.parent_id || p.id;
  }
  const id = tx(() => {
    const r = run('INSERT INTO comments (video_id, user_id, parent_id, body, created_at) VALUES (?,?,?,?,?)', v.id, req.user.id, parent, body, now());
    run('UPDATE videos SET comment_count = comment_count + 1 WHERE id = ?', v.id);
    if (parent) run('UPDATE comments SET reply_count = reply_count + 1 WHERE id = ?', parent);
    return Number(r.lastInsertRowid);
  });
  const to = new Set([v.user_id]);
  if (parent) to.add(one('SELECT user_id FROM comments WHERE id = ?', parent).user_id);
  notify([...to], parent ? 'reply' : 'comment', req.user.id, { video: v.id, comment: id });
  res.status(201).json({ comment: commentOut(one(`SELECT ${CCOLS} FROM comments c JOIN users u ON u.id = c.user_id JOIN videos v ON v.id = c.video_id WHERE c.id = ?`, id), req.user) });
});
app.delete('/api/comments/:id', auth, (req, res, next) => {
  const c = one('SELECT c.*, v.user_id owner_id FROM comments c JOIN videos v ON v.id = c.video_id WHERE c.id = ?', req.params.id);
  if (!c || (c.user_id !== req.user.id && c.owner_id !== req.user.id)) return next(new HttpError(404, 'not_found'));
  tx(() => {
    const removed = 1 + (c.parent_id ? 0 : c.reply_count);
    run('DELETE FROM comments WHERE id = ?', c.id);
    run('UPDATE videos SET comment_count = MAX(0, comment_count - ?) WHERE id = ?', removed, c.video_id);
    if (c.parent_id) run('UPDATE comments SET reply_count = MAX(0, reply_count - 1) WHERE id = ?', c.parent_id);
  });
  res.json({ ok: true });
});
app.post('/api/comments/:id/like', auth, (req, res, next) => {
  const c = one('SELECT id FROM comments WHERE id = ?', req.params.id);
  if (!c) return next(new HttpError(404, 'not_found'));
  if (req.body.on) run('INSERT OR IGNORE INTO comment_likes (comment_id, user_id) VALUES (?,?)', c.id, req.user.id);
  else run('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?', c.id, req.user.id);
  run('UPDATE comments SET likes = (SELECT COUNT(*) FROM comment_likes WHERE comment_id = ?1) WHERE id = ?1', c.id);
  res.json({ liked: !!req.body.on, likes: one('SELECT likes FROM comments WHERE id = ?', c.id).likes });
});

// ---------------------------------------------------------------------------------------------
// Channels and subscriptions
// ---------------------------------------------------------------------------------------------
app.get('/api/channels/:handle', (req, res, next) => {
  const u = one('SELECT * FROM users WHERE handle = ?', req.params.handle.replace(/^@/, ''));
  if (!u) return next(new HttpError(404, 'not_found', 'This channel doesn\'t exist.'));
  const o = channelOut(u, true);
  o.subscribed = !!(req.user && one('SELECT 1 FROM subscriptions WHERE subscriber_id = ? AND channel_id = ?', req.user.id, u.id));
  o.mine = !!(req.user && req.user.id === u.id);
  const s = one("SELECT s.*, u.handle, u.display_name, u.avatar_asset FROM streams s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? AND s.status = 'live' ORDER BY started_at DESC", u.id);
  o.live = s ? streamOut(s) : null;
  res.json({ channel: o });
});
app.get('/api/channels/:handle/videos', (req, res, next) => {
  const u = one('SELECT * FROM users WHERE handle = ?', req.params.handle.replace(/^@/, ''));
  if (!u) return next(new HttpError(404, 'not_found'));
  const kind = req.query.kind === 'zap' ? 'zap' : 'video', page = intParam(req.query.page, 0, 0, 1000);
  const order = req.query.sort === 'popular' ? 'v.views DESC' : req.query.sort === 'oldest' ? 'v.created_at ASC' : 'v.created_at DESC';
  const vis = req.user && req.user.id === u.id ? '' : "AND v.visibility = 'public'";
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.user_id = ? AND v.kind = ? ${vis} ORDER BY ${order} LIMIT 25 OFFSET ?`, u.id, kind, page * 24);
  res.json({ videos: rows.slice(0, 24).map(videoOut), more: rows.length > 24 });
});
app.get('/api/channels/:handle/playlists', (req, res, next) => {
  const u = one('SELECT * FROM users WHERE handle = ?', req.params.handle.replace(/^@/, ''));
  if (!u) return next(new HttpError(404, 'not_found'));
  const mine = req.user && req.user.id === u.id;
  const rows = all(`SELECT p.*, (SELECT COUNT(*) FROM playlist_items i WHERE i.playlist_id = p.id) n FROM playlists p WHERE p.user_id = ? ${mine ? '' : "AND p.visibility = 'public'"} ORDER BY p.created_at DESC`, u.id);
  res.json({ playlists: rows.map((p) => playlistOut(p)) });
});
app.get('/api/channels/:handle/streams', (req, res, next) => {
  const u = one('SELECT * FROM users WHERE handle = ?', req.params.handle.replace(/^@/, ''));
  if (!u) return next(new HttpError(404, 'not_found'));
  const rows = all(`SELECT s.*, u.handle, u.display_name, u.avatar_asset FROM streams s JOIN users u ON u.id = s.user_id
    WHERE s.user_id = ? AND (s.status = 'live' OR s.ended_at > ?) ORDER BY s.started_at DESC LIMIT 60`, u.id, now() - 30 * 86400e3);
  res.json({ streams: rows.map((s) => streamOut(s)) });
});
app.post('/api/channels/:id/subscribe', auth, (req, res, next) => {
  const c = one('SELECT id FROM users WHERE id = ?', req.params.id);
  if (!c) return next(new HttpError(404, 'not_found'));
  if (c.id === req.user.id) return next(bad('self', 'You can\'t subscribe to yourself.'));
  if (req.body.on) {
    const r = run('INSERT OR IGNORE INTO subscriptions (subscriber_id, channel_id, created_at) VALUES (?,?,?)', req.user.id, c.id, now());
    if (r.changes) notify([c.id], 'subscriber', req.user.id);
  } else run('DELETE FROM subscriptions WHERE subscriber_id = ? AND channel_id = ?', req.user.id, c.id);
  res.json({ subscribed: !!req.body.on, subscribers: subCount(c.id) });
});
app.get('/api/me/subscriptions', auth, (req, res) => {
  const rows = all(`SELECT u.* FROM subscriptions s JOIN users u ON u.id = s.channel_id WHERE s.subscriber_id = ? ORDER BY u.display_name COLLATE NOCASE`, req.user.id);
  const liveIds = new Set(all("SELECT user_id FROM streams WHERE status = 'live'").map((r) => r.user_id));
  res.json({ channels: rows.map((u) => ({ ...channelOut(u), live: liveIds.has(u.id) })) });
});

// ---------------------------------------------------------------------------------------------
// Feeds and search
// ---------------------------------------------------------------------------------------------
function ranked(rows, { half = 72 } = {}) {
  const t = now();
  return rows.map((v) => {
    const hours = (t - v.created_at) / 3600e3;
    const score = (Math.log10(1 + v.views) * 2 + Math.log10(1 + v.likes * 4 + v.comment_count * 2) + 1) * Math.pow(0.5, hours / half) + Math.random() * 0.15;
    return [score, v];
  }).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}
app.get('/api/feed/home', (req, res) => {
  const page = intParam(req.query.page, 0, 0, 50), cat = req.query.category;
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.kind = 'video' AND v.visibility = 'public' ${cat && CATEGORIES.includes(cat) ? 'AND v.category = ?' : ''} ORDER BY v.created_at DESC LIMIT 600`, ...(cat && CATEGORIES.includes(cat) ? [cat] : []));
  const list = ranked(rows, { half: 240 }).slice(page * 24, page * 24 + 25);
  const zaps = page === 0 ? all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.kind = 'zap' AND v.visibility = 'public' ORDER BY v.created_at DESC LIMIT 200`) : [];
  res.json({ videos: list.slice(0, 24).map(videoOut), more: list.length > 24, zaps: ranked(zaps).slice(0, 12).map(videoOut), live: liveNow(8) });
});
app.get('/api/feed/trending', (req, res) => {
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.visibility = 'public' AND v.kind = 'video' AND v.created_at > ? ORDER BY v.created_at DESC LIMIT 1000`, now() - 14 * 86400e3);
  res.json({ videos: ranked(rows, { half: 48 }).slice(0, 50).map(videoOut) });
});
app.get('/api/feed/subscriptions', auth, (req, res) => {
  const page = intParam(req.query.page, 0, 0, 1000);
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id JOIN subscriptions s ON s.channel_id = v.user_id
    WHERE s.subscriber_id = ? AND v.visibility = 'public' ORDER BY v.created_at DESC LIMIT 25 OFFSET ?`, req.user.id, page * 24);
  const lv = all(`SELECT s.*, u.handle, u.display_name, u.avatar_asset FROM streams s JOIN users u ON u.id = s.user_id JOIN subscriptions x ON x.channel_id = s.user_id
    WHERE x.subscriber_id = ? AND s.status = 'live' ORDER BY s.started_at DESC`, req.user.id).map((s) => streamOut(s));
  res.json({ videos: rows.slice(0, 24).map(videoOut), more: rows.length > 24, live: page === 0 ? lv : [] });
});
// Zaps feed: a shuffled-by-score stream; `after` lists ids already seen so pages don't repeat.
app.get('/api/feed/zaps', (req, res) => {
  const seen = new Set(String(req.query.seen || '').split(',').filter(Boolean).slice(-300));
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.kind = 'zap' AND v.visibility = 'public' ORDER BY v.created_at DESC LIMIT 800`);
  let list = ranked(rows.filter((v) => !seen.has(v.id)), { half: 120 });
  if (req.query.start && page0(req)) {
    const s = getVideo(req.query.start);
    if (s && s.kind === 'zap' && canSee(s, req.user)) list = [s, ...list.filter((v) => v.id !== s.id)];
  }
  res.json({ zaps: list.slice(0, 10).map(zapOut(req.user)), more: list.length > 10 });
});
function page0(req) { return !req.query.seen; }
function zapOut(user) {
  return (v) => {
    const o = videoOut(v);
    o.src = mediaUrl('video', v); o.description = v.description; o.commentCount = v.comment_count; o.dislikes = v.dislikes;
    if (user) {
      const r = one('SELECT value FROM reactions WHERE video_id = ? AND user_id = ?', v.id, user.id);
      o.myReaction = r ? r.value : 0;
      o.subscribed = !!one('SELECT 1 FROM subscriptions WHERE subscriber_id = ? AND channel_id = ?', user.id, v.user_id);
    }
    o.mine = !!(user && user.id === v.user_id);
    return o;
  };
}
app.get('/api/videos/:id/related', (req, res) => {
  const v = one('SELECT * FROM videos WHERE id = ?', req.params.id);
  if (!v) return res.json({ videos: [] });
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.kind = 'video' AND v.visibility = 'public' AND v.id != ? ORDER BY v.created_at DESC LIMIT 400`, v.id);
  const tags = new Set(v.tags.split(',').filter(Boolean).map((t) => t.toLowerCase()));
  const scored = ranked(rows, { half: 500 }).map((r, i) => {
    let s = -i * 0.02;
    if (r.user_id === v.user_id) s += 1.2;
    if (r.category === v.category) s += 0.6;
    for (const t of r.tags.split(',')) if (tags.has(t.toLowerCase())) s += 0.8;
    return [s, r];
  }).sort((a, b) => b[0] - a[0]).slice(0, 20).map((x) => videoOut(x[1]));
  res.json({ videos: scored });
});
app.get('/api/search', (req, res) => {
  const raw = str(req.query.q, 100);
  if (!raw) return res.json({ videos: [], channels: [], live: [] });
  const terms = raw.toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
  const page = intParam(req.query.page, 0, 0, 100);
  let videos = [];
  if (terms.length) {
    const match = terms.map((t) => `"${t}"*`).join(' ');
    const kind = req.query.type === 'zap' ? "AND v.kind = 'zap'" : req.query.type === 'video' ? "AND v.kind = 'video'" : '';
    const order = req.query.sort === 'date' ? 'v.created_at DESC' : req.query.sort === 'views' ? 'v.views DESC' : 'bm25(videos_fts, 0, 10, 2, 4, 3) ASC, v.views DESC';
    videos = all(`SELECT ${VCOLS} FROM videos_fts f JOIN videos v ON v.id = f.video_id JOIN users u ON u.id = v.user_id
      WHERE videos_fts MATCH ? AND v.visibility = 'public' ${kind} ORDER BY ${order} LIMIT 25 OFFSET ?`, match, page * 24);
  }
  const like = '%' + raw.replace(/[%_]/g, '') + '%';
  const channels = page ? [] : all('SELECT * FROM users WHERE handle LIKE ? OR display_name LIKE ? LIMIT 5', like, like).map((u) => channelOut(u, true));
  const lv = page ? [] : all(`SELECT s.*, u.handle, u.display_name, u.avatar_asset FROM streams s JOIN users u ON u.id = s.user_id WHERE s.status = 'live' AND (s.title LIKE ? OR u.display_name LIKE ?) LIMIT 6`, like, like).map((s) => streamOut(s));
  res.json({ videos: videos.slice(0, 24).map((v) => ({ ...videoOut(v), description: v.description.slice(0, 200) })), more: videos.length > 24, channels, live: lv });
});

app.get('/api/me/library', auth, (req, res) => {
  const which = req.query.list, page = intParam(req.query.page, 0, 0, 1000);
  let rows;
  if (which === 'history') rows = all(`SELECT ${VCOLS}, h.position FROM history h JOIN videos v ON v.id = h.video_id JOIN users u ON u.id = v.user_id WHERE h.user_id = ? AND (v.visibility != 'private' OR v.user_id = h.user_id) ORDER BY h.watched_at DESC LIMIT 25 OFFSET ?`, req.user.id, page * 24);
  else if (which === 'liked') rows = all(`SELECT ${VCOLS} FROM reactions r JOIN videos v ON v.id = r.video_id JOIN users u ON u.id = v.user_id WHERE r.user_id = ? AND r.value = 1 AND (v.visibility != 'private' OR v.user_id = r.user_id) ORDER BY r.created_at DESC LIMIT 25 OFFSET ?`, req.user.id, page * 24);
  else if (which === 'later') rows = all(`SELECT ${VCOLS} FROM watch_later w JOIN videos v ON v.id = w.video_id JOIN users u ON u.id = v.user_id WHERE w.user_id = ? AND (v.visibility != 'private' OR v.user_id = w.user_id) ORDER BY w.added_at DESC LIMIT 25 OFFSET ?`, req.user.id, page * 24);
  else return res.status(400).json({ error: 'bad_list' });
  res.json({ videos: rows.slice(0, 24).map((v) => ({ ...videoOut(v), position: v.position })), more: rows.length > 24 });
});
app.delete('/api/me/history', auth, (req, res) => { run('DELETE FROM history WHERE user_id = ?', req.user.id); res.json({ ok: true }); });

// ---------------------------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------------------------
function playlistOut(p) {
  const first = one(`SELECT v.id, v.thumb_asset FROM playlist_items i JOIN videos v ON v.id = i.video_id WHERE i.playlist_id = ? AND v.visibility != 'private' ORDER BY i.added_at ASC LIMIT 1`, p.id);
  return { id: p.id, title: p.title, visibility: p.visibility, count: p.n != null ? p.n : one('SELECT COUNT(*) n FROM playlist_items WHERE playlist_id = ?', p.id).n, thumb: first && first.thumb_asset ? `/media/thumb/${first.id}?v=${first.thumb_asset}` : null, firstVideo: first ? first.id : null };
}
app.get('/api/me/playlists', auth, (req, res) => {
  const vid = req.query.video;
  const rows = all('SELECT * FROM playlists WHERE user_id = ? ORDER BY created_at DESC', req.user.id);
  res.json({ playlists: rows.map((p) => ({ ...playlistOut(p), has: vid ? !!one('SELECT 1 FROM playlist_items WHERE playlist_id = ? AND video_id = ?', p.id, vid) : undefined })) });
});
app.post('/api/playlists', auth, rate('playlist', 30, 3600e3), (req, res, next) => {
  const title = str(req.body.title, 100);
  if (!title) return next(bad('title_required', 'Name the playlist.'));
  const vis = ['public', 'unlisted', 'private'].includes(req.body.visibility) ? req.body.visibility : 'public';
  const id = 'PL' + newId(14);
  run('INSERT INTO playlists (id, user_id, title, visibility, created_at) VALUES (?,?,?,?,?)', id, req.user.id, title, vis, now());
  res.status(201).json({ playlist: playlistOut(one('SELECT * FROM playlists WHERE id = ?', id)) });
});
app.get('/api/playlists/:id', (req, res, next) => {
  const p = one('SELECT p.*, u.handle, u.display_name FROM playlists p JOIN users u ON u.id = p.user_id WHERE p.id = ?', req.params.id);
  if (!p || (p.visibility === 'private' && (!req.user || req.user.id !== p.user_id))) return next(new HttpError(404, 'not_found', 'This playlist isn\'t available.'));
  const rows = all(`SELECT ${VCOLS} FROM playlist_items i JOIN videos v ON v.id = i.video_id JOIN users u ON u.id = v.user_id WHERE i.playlist_id = ? AND (v.visibility != 'private' OR v.user_id = ?) ORDER BY i.added_at ASC`, p.id, req.user ? req.user.id : -1);
  res.json({ playlist: { ...playlistOut(p), owner: { handle: p.handle, name: p.display_name }, mine: !!(req.user && req.user.id === p.user_id) }, videos: rows.map(videoOut) });
});
app.post('/api/playlists/:id/items', auth, (req, res, next) => {
  const p = one('SELECT * FROM playlists WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  const v = one('SELECT id FROM videos WHERE id = ?', req.body.video);
  if (!p || !v) return next(new HttpError(404, 'not_found'));
  if (req.body.on) run('INSERT OR IGNORE INTO playlist_items (playlist_id, video_id, added_at) VALUES (?,?,?)', p.id, v.id, now());
  else run('DELETE FROM playlist_items WHERE playlist_id = ? AND video_id = ?', p.id, v.id);
  res.json({ on: !!req.body.on });
});
app.delete('/api/playlists/:id', auth, (req, res) => { run('DELETE FROM playlists WHERE id = ? AND user_id = ?', req.params.id, req.user.id); res.json({ ok: true }); });

// ---------------------------------------------------------------------------------------------
// Notifications and studio
// ---------------------------------------------------------------------------------------------
app.get('/api/notifications', auth, (req, res) => {
  const rows = all(`SELECT n.*, u.handle, u.display_name, u.avatar_asset, v.title vtitle, v.kind vkind, v.thumb_asset, s.title stitle, c.body cbody
    FROM notifications n LEFT JOIN users u ON u.id = n.actor_id LEFT JOIN videos v ON v.id = n.video_id LEFT JOIN streams s ON s.id = n.stream_id LEFT JOIN comments c ON c.id = n.comment_id
    WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 50`, req.user.id);
  res.json({ notifications: rows.map((n) => ({
    id: n.id, type: n.type, read: !!n.read, createdAt: n.created_at, videoId: n.video_id, videoKind: n.vkind, videoTitle: n.vtitle, streamId: n.stream_id, streamTitle: n.stitle, comment: n.cbody ? n.cbody.slice(0, 140) : null,
    thumb: n.thumb_asset ? `/media/thumb/${n.video_id}?v=${n.thumb_asset}` : null,
    actor: n.actor_id ? { handle: n.handle, name: n.display_name, avatar: n.avatar_asset ? `/media/avatar/${n.actor_id}?v=${n.avatar_asset}` : null } : null,
  })) });
});
app.post('/api/notifications/read', auth, (req, res) => { run('UPDATE notifications SET read = 1 WHERE user_id = ?', req.user.id); res.json({ ok: true }); });

app.get('/api/studio', auth, (req, res) => {
  const rows = all(`SELECT ${VCOLS} FROM videos v JOIN users u ON u.id = v.user_id WHERE v.user_id = ? ORDER BY v.created_at DESC`, req.user.id);
  const totals = one('SELECT COALESCE(SUM(views),0) views, COALESCE(SUM(likes),0) likes, COALESCE(SUM(comment_count),0) comments, COUNT(*) videos FROM videos WHERE user_id = ?', req.user.id);
  const newSubs = one('SELECT COUNT(*) n FROM subscriptions WHERE channel_id = ? AND created_at > ?', req.user.id, now() - 28 * 86400e3).n;
  const streams = all(`SELECT s.*, u.handle, u.display_name, u.avatar_asset FROM streams s JOIN users u ON u.id = s.user_id WHERE s.user_id = ? ORDER BY s.started_at DESC LIMIT 20`, req.user.id).map((s) => streamOut(s));
  res.json({
    totals: { ...totals, subscribers: subCount(req.user.id), newSubscribers28d: newSubs },
    videos: rows.map((v) => ({ ...videoOut(v), dislikes: v.dislikes, comments: v.comment_count, description: v.description, tags: v.tags, category: v.category })),
    streams,
  });
});

// ---------------------------------------------------------------------------------------------
// Live streams (see live.js)
// ---------------------------------------------------------------------------------------------
function liveNow(limit = 50) {
  return all(`SELECT s.*, u.handle, u.display_name, u.avatar_asset FROM streams s JOIN users u ON u.id = s.user_id WHERE s.status = 'live' ORDER BY s.started_at DESC LIMIT ?`, limit)
    .map((s) => streamOut(s)).sort((a, b) => b.viewers - a.viewers);
}
app.get('/api/live', (req, res) => res.json({ streams: liveNow(100) }));
live.mount(app, { db, one, all, run, auth, rate, HttpError, bad, wrap, str, notify, streamOut, CATEGORIES, newId, C, FF });

// ---------------------------------------------------------------------------------------------
// Media: CloudWatch opens the stored key and fetches the encrypted file from FastFlare for the viewer.
// ---------------------------------------------------------------------------------------------
const imgCache = new Map(); let imgBytes = 0; const IMG_MAX = 128 * 1024 * 1024;
async function sendAsset(req, res, asset, { image }) {
  const key = await C.openKey(asset.sealed_key);
  if (image) {
    const hit = imgCache.get(asset.id);
    if (hit) { imgCache.delete(asset.id); imgCache.set(asset.id, hit); return sendImage(res, hit); }
    const r = await FF.file(asset.bundle, asset.name, key);
    if (!r.ok) return res.status(r.status === 403 ? 502 : r.status).end();
    const buf = Buffer.from(await r.arrayBuffer());
    const item = { buf, type: r.headers.get('content-type') || asset.mime };
    imgCache.set(asset.id, item); imgBytes += buf.length;
    while (imgBytes > IMG_MAX) { const [k, v] = imgCache.entries().next().value; imgCache.delete(k); imgBytes -= v.buf.length; }
    return sendImage(res, item);
  }
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const h = { 'X-FF-Key': key };
  if (req.headers.range) h.Range = req.headers.range;
  const path = `/cdn/${encodeURIComponent(asset.bundle)}/${asset.name.split('/').map(encodeURIComponent).join('/')}?route=native`;
  let r;
  try { r = await fetch(FF.API + path, { headers: h, signal: ac.signal }); } catch (e) {
    if (ac.signal.aborted) return; // the viewer went away (seeking, closing the tab)
    return res.status(502).end();
  }
  res.status(r.status === 403 ? 502 : r.status);
  for (const k of ['content-type', 'content-length', 'content-range', 'etag', 'last-modified']) { const v = r.headers.get(k); if (v) res.setHeader(k, v); }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (!r.body || req.method === 'HEAD') return res.end();
  const { Readable } = require('node:stream');
  Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
}
function sendImage(res, item) {
  res.setHeader('Content-Type', item.type);
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(item.buf);
}
app.get('/media/video/:id', wrap(async (req, res) => {
  const v = one('SELECT v.visibility, v.user_id, a.* FROM videos v JOIN assets a ON a.id = v.video_asset WHERE v.id = ?', req.params.id);
  if (!v || !mediaAllowed(req, 'video', v)) return res.status(404).end();
  await sendAsset(req, res, v, { image: false });
}));
app.get('/media/thumb/:id', wrap(async (req, res) => {
  const v = one('SELECT v.visibility, v.user_id, a.* FROM videos v JOIN assets a ON a.id = v.thumb_asset WHERE v.id = ?', req.params.id);
  if (!v || !mediaAllowed(req, 'thumb', v)) return res.status(404).end();
  await sendAsset(req, res, v, { image: true });
}));
app.get('/media/:which(avatar|banner)/:uid', wrap(async (req, res) => {
  const col = req.params.which === 'avatar' ? 'avatar_asset' : 'banner_asset';
  const a = one(`SELECT a.* FROM users u JOIN assets a ON a.id = u.${col} WHERE u.id = ?`, req.params.uid);
  if (!a) return res.status(404).end();
  await sendAsset(req, res, a, { image: true });
}));

// ---------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------
const PUB = path.join(__dirname, '..', 'public');
app.use(express.static(PUB, { index: false, maxAge: '1h' }));
app.use('/api', (req, res, next) => next(new HttpError(404, 'not_found')));
// The app uses #/ routes; an old-style address like /watch/ID is sent to /#/watch/ID.
app.get('/', (req, res) => res.sendFile(path.join(PUB, 'index.html')));
app.get('*', (req, res) => res.redirect(302, '/#' + req.originalUrl));

app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, message: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
  console.error(err);
  if (res.headersSent) return res.destroy();
  res.status(500).json({ error: 'server_error', message: 'Something went wrong on our side.' });
});

setInterval(() => run('DELETE FROM sessions WHERE expires_at < ?', now()), 3600e3).unref();

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => console.log(`CloudWatch running on http://localhost:${PORT}  (FastFlare: ${FF.API})`));
