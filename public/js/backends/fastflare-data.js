// CloudWatch on FastFlare Data: no CloudWatch server. Selected with BACKEND: 'fastflare-data' in
// config.js. Each route below answers one call the app makes, with the same JSON shape as the
// CloudWatch server, so no page has to change. The data layout is in docs/DATA-CONTRACT.md §9.
//
// Trust rule: anyone with the public key can add items to any list, but FastFlare Data stamps each
// item with its author (`by`). So for owner-only data (profiles, videos, edits, playlists…) only
// items whose `by.id` is the owner are used.

import { createClient, DataError } from './ffdata-client.js';
import { ffMediaUrl } from '../ff-media.js';

const cfg = window.CLOUDWATCH || {};
const FF = String(cfg.FASTFLARE_API || 'https://129-225-87-247.sslip.io').replace(/\/+$/, '');
const TOKEN_KEY = 'cw-token';
const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
const db = createClient({ api: FF, store: cfg.DATA_STORE || '', key: cfg.DATA_PUBLIC_KEY || '', getToken });

const CATEGORIES = ['Film & Animation', 'Music', 'Gaming', 'Education', 'Science & Technology', 'Sports', 'Travel & Events', 'Comedy', 'Entertainment', 'News & Politics', 'How-to & Style', 'People & Blogs', 'Pets & Animals', 'Autos & Vehicles', 'Other'];
const HANDLE_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{2,29}$/;
const now = () => Date.now();
const DAY = 86400e3;

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------
class HttpError extends Error { constructor(status, code, message) { super(message || code); this.status = status; this.code = code; } }
const bad = (code, msg) => new HttpError(400, code, msg);
const notFound = (msg = 'This isn\'t available.') => new HttpError(404, 'not_found', msg);
const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
const int = (v, d, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const chunk = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
// Video and stream ids are "<owner id>.<item id>": the owner is part of the id, so it can't be faked.
const makeId = (uid, itemId) => `${uid}.${itemId}`;
const splitId = (id) => { const i = String(id).lastIndexOf('.'); if (i < 1) throw notFound(); return [id.slice(0, i), id.slice(i + 1)]; };
const ownBy = (uid) => (it) => it.by && it.by.id === uid;

// Short in-memory cache (per page load) for things read again and again.
const cache = new Map();
async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > now()) return hit.p;
  const p = fn(); cache.set(key, { p, until: now() + ms });
  p.catch(() => cache.delete(key));
  return p;
}
const forget = (prefix) => { for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k); };

// Read a whole (small) list, newest first, up to `max` items.
async function readAll(name, max = 500) {
  const out = []; let before;
  while (out.length < max) {
    const page = await db.list(name, { limit: Math.min(100, max - out.length), before });
    out.push(...page);
    if (page.length < Math.min(100, max - out.length + page.length) || !page.length) break;
    before = page[page.length - 1].id;
  }
  return out;
}
// Newest on/off state per key from a user's own event list (subscriptions, likes, watch later…).
function latestState(items, uid, keyOf) {
  const seen = new Map();
  for (const it of items) { if (!ownBy(uid)(it)) continue; const k = keyOf(it.value); if (k && !seen.has(k)) seen.set(k, it); }
  return seen;
}
// Batch reads in chunks (counts, sets, lists).
async function batch({ counts = [], sets = [], lists = [] }) {
  const res = { counts: {}, sets: {}, lists: {} };
  const jobs = [];
  for (const c of chunk(counts, 40)) jobs.push(db.get({ counts: c }).then((r) => Object.assign(res.counts, r.counts)));
  for (const s of chunk(sets, 40)) jobs.push(db.get({ sets: s }).then((r) => Object.assign(res.sets, r.sets)));
  for (const l of chunk(lists, 20)) jobs.push(db.get({ lists: l }).then((r) => Object.assign(res.lists, r.lists)));
  await Promise.all(jobs);
  return res;
}

// ---------------------------------------------------------------------------------------------
// Users and channels
// ---------------------------------------------------------------------------------------------
let meP = null;
async function me() {
  if (!getToken()) return null;
  if (!meP) meP = db.me().catch(() => null);
  return meP;
}
async function requireMe(what = 'do that') {
  const u = await me();
  if (!u) throw new HttpError(401, 'login_required', `Sign in to ${what}.`);
  return u;
}
const mediaOf = (f) => (f ? ffMediaUrl(f) : null);

async function profile(uid) {
  return cached('prof:' + uid, 30000, async () => {
    const items = await db.list(`cw/u/${uid}/profile`, { limit: 20 });
    const p = items.find(ownBy(uid));
    const by = p ? p.by : (items[0] && items[0].by) || null;
    return { uid, handle: (p && p.value.handle) || (by && by.username) || uid, name: (p && p.value.name) || (by && by.name) || 'Channel',
      bio: (p && p.value.bio) || '', avatar: (p && p.value.avatar) || null, banner: (p && p.value.banner) || null, joined: (p && p.value.joined) || (p && p.at) || 0 };
  });
}
function channelOut(p) { return { id: p.uid, handle: p.handle, name: p.name, avatar: mediaOf(p.avatar) }; }
async function uidOfHandle(handle) {
  const h = String(handle).replace(/^@/, '').toLowerCase();
  return cached('handle:' + h, 60000, async () => {
    const items = await db.list(`cw/handles/${h}`, { limit: 20 });
    const it = items.reverse().find((x) => x.by && String(x.by.username).toLowerCase() === h);
    return it ? it.by.id : null;
  });
}
async function channelFull(uid, viewer) {
  const [p, vids, subs] = await Promise.all([profile(uid), channelVideos(uid), db.set(`cw/ch/${uid}/subs`, viewer ? viewer.id : undefined)]);
  const pub = vids.filter((v) => v.visibility === 'public');
  const counts = await batch({ counts: pub.map((v) => `cw/v/${v.id}/views`) });
  return { ...channelOut(p), bio: p.bio, banner: mediaOf(p.banner), subscribers: subs.size, joined: p.joined,
    videoCount: pub.filter((v) => v.kind === 'video').length, zapCount: pub.filter((v) => v.kind === 'zap').length,
    totalViews: pub.reduce((n, v) => n + (counts.counts[`cw/v/${v.id}/views`] || 0), 0), subscribed: viewer ? subs.member : false };
}

// ---------------------------------------------------------------------------------------------
// Videos
// ---------------------------------------------------------------------------------------------
// A channel's videos, with each one's newest edit applied (deleted ones dropped).
async function channelVideos(uid) {
  return cached('vids:' + uid, 15000, async () => {
    const items = (await readAll(`cw/u/${uid}/videos`, 500)).filter(ownBy(uid)).filter((it) => it.value && it.value.file);
    const edits = await batch({ lists: items.map((it) => ({ name: `cw/v/${makeId(uid, it.id)}/edits`, limit: 10 })) });
    const out = [];
    for (const it of items) {
      const id = makeId(uid, it.id);
      const e = (edits.lists[`cw/v/${id}/edits`] || []).find(ownBy(uid));
      const v = { ...it.value, ...(e ? e.value : {}), id, owner: uid, createdAt: it.value.t || it.at };
      if (!v.deleted) out.push(v);
    }
    return out;
  });
}
async function getVideo(id) {
  const [uid] = splitId(id);
  const v = (await channelVideos(uid)).find((x) => x.id === id);
  if (!v) throw notFound('This video isn\'t available.');
  return v;
}
async function withStats(vids) {
  const b = await batch({ counts: vids.map((v) => `cw/v/${v.id}/views`), sets: vids.map((v) => `cw/v/${v.id}/likes`) });
  return vids.map((v) => ({ ...v, views: b.counts[`cw/v/${v.id}/views`] || 0, likes: (b.sets[`cw/v/${v.id}/likes`] || {}).size || 0 }));
}
async function videoOut(v) {
  const p = await profile(v.owner);
  return { id: v.id, kind: v.kind, title: v.title, duration: v.duration || 0, views: v.views || 0, likes: v.likes || 0, createdAt: v.createdAt,
    visibility: v.visibility, width: v.width || 0, height: v.height || 0, thumb: mediaOf(v.thumb), channel: channelOut(p) };
}
const videosOut = (vs) => Promise.all(vs.map(videoOut));
// The public feed: cards in cw/index/{videos,zaps} point at the real record (owner + id), which is re-read.
async function publicVideos(kind, max = 300) {
  return cached(`index:${kind}:${max}`, 15000, async () => {
    const cards = await readAll(`cw/index/${kind === 'zap' ? 'zaps' : 'videos'}`, max);
    const owners = [...new Set(cards.filter((c) => c.by && c.value.ref && c.value.ref.startsWith(c.by.id + '.')).map((c) => c.by.id))];
    const all = (await Promise.all(owners.map(channelVideos))).flat();
    const byId = new Map(all.map((v) => [v.id, v]));
    const out = [], seen = new Set();
    for (const c of cards) {
      const v = byId.get(c.value.ref);
      if (v && !seen.has(v.id) && v.visibility === 'public' && v.kind === kind) { seen.add(v.id); out.push(v); }
    }
    return withStats(out);
  });
}
function ranked(rows, half = 72) {
  const t = now();
  return rows.map((v) => {
    const hours = (t - v.createdAt) / 3600e3;
    return [(Math.log10(1 + v.views) * 2 + Math.log10(1 + v.likes * 4) + 1) * Math.pow(0.5, hours / half) + Math.random() * 0.15, v];
  }).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}
function canSee(v, user) { return v.visibility !== 'private' || (user && user.id === v.owner); }

// ---------------------------------------------------------------------------------------------
// Live streams
// ---------------------------------------------------------------------------------------------
const publishTokens = new Map(); // stream id -> FastFlare publish token (only on the broadcaster's page)
async function ffLiveInfo(ff) {
  return cached('ffinfo:' + ff.id, 3000, async () => {
    const r = await fetch(`${ff.api}/cdn/live/${ff.id}`, { headers: { 'X-FF-Key': ff.key }, cache: 'no-store', credentials: 'omit' });
    if (r.status === 404) return { ended: true, gone: true };
    if (!r.ok) return { ended: false };
    return r.json();
  });
}
async function channelStreams(uid) {
  return cached('streams:' + uid, 10000, async () => {
    const items = (await db.list(`cw/u/${uid}/streams`, { limit: 60 })).filter(ownBy(uid)).filter((it) => it.value && it.value.ff);
    const st = await batch({ lists: items.map((it) => ({ name: `cw/s/${makeId(uid, it.id)}/status`, limit: 5 })) });
    return Promise.all(items.map(async (it) => {
      const id = makeId(uid, it.id);
      const mark = (st.lists[`cw/s/${id}/status`] || []).find(ownBy(uid));
      const started = it.value.t || it.at;
      let ended = !!mark || now() - started > 12 * 3600e3, info = null;
      if (!ended) { info = await ffLiveInfo(it.value.ff).catch(() => null); ended = !!(info && info.ended); }
      return { id, owner: uid, ...it.value, startedAt: started, endedAt: mark ? (mark.value.t || mark.at) : (ended ? started : null), status: ended ? 'ended' : 'live' };
    }));
  });
}
async function getStream(id) {
  const [uid] = splitId(id);
  const s = (await channelStreams(uid)).find((x) => x.id === id);
  if (!s) throw notFound('This stream doesn\'t exist.');
  return s;
}
async function streamOut(s) {
  const [p, b] = await Promise.all([profile(s.owner), batch({ sets: [`cw/s/${s.id}/likes`, `cw/s/${s.id}/viewers`] })]);
  return { id: s.id, title: s.title, description: s.description || '', category: s.category || 'Other', status: s.status,
    startedAt: s.startedAt, endedAt: s.endedAt, likes: (b.sets[`cw/s/${s.id}/likes`] || {}).size || 0, peakViewers: 0,
    viewers: s.status === 'live' ? (b.sets[`cw/s/${s.id}/viewers`] || {}).size || 0 : 0,
    replay: s.status === 'live' || now() - s.startedAt < 30 * DAY, channel: channelOut(p), ff: s.ff };
}
async function liveNow(limit = 50) {
  const cards = await db.list('cw/index/streams', { limit: 100 });
  const owners = [...new Set(cards.filter((c) => c.by && now() - (c.value.t || c.at) < 12 * 3600e3).map((c) => c.by.id))];
  const all = (await Promise.all(owners.map(channelStreams))).flat().filter((s) => s.status === 'live');
  return (await Promise.all(all.slice(0, limit).map(streamOut))).sort((a, b) => b.viewers - a.viewers);
}

// ---------------------------------------------------------------------------------------------
// Per-user lists (newest on/off item wins)
// ---------------------------------------------------------------------------------------------
async function mySubs(uid) {
  return cached('subs:' + uid, 15000, async () => {
    const st = latestState(await readAll(`cw/u/${uid}/subs`, 400), uid, (v) => v.ch);
    return [...st.values()].filter((it) => it.value.on).map((it) => it.value.ch);
  });
}
async function myFlags(uid, list) {
  const st = latestState(await readAll(`cw/u/${uid}/${list}`, 400), uid, (v) => v.vid);
  return [...st.values()].filter((it) => it.value.on).map((it) => ({ vid: it.value.vid, at: it.value.t || it.at }));
}
const historyKey = (uid) => 'cw-history-' + (uid || 'anon');
function readHistory(uid) { try { return JSON.parse(localStorage.getItem(historyKey(uid)) || '[]'); } catch { return []; } }
function writeHistory(uid, h) { try { localStorage.setItem(historyKey(uid), JSON.stringify(h.slice(0, 300))); } catch {} }
async function videosByIds(ids) {
  const owners = [...new Set(ids.map((id) => { try { return splitId(id)[0]; } catch { return null; } }).filter(Boolean))];
  const all = new Map((await Promise.all(owners.map(channelVideos))).flat().map((v) => [v.id, v]));
  return ids.map((id) => all.get(id)).filter(Boolean);
}
const anonViewer = () => { try { let v = localStorage.getItem('cw-viewer'); if (!v) { v = 'a' + Math.random().toString(36).slice(2, 14); localStorage.setItem('cw-viewer', v); } return v; } catch { return 'anon'; } };

// ---------------------------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------------------------
async function commentsOut(items, v, user, parentId) {
  const ids = items.map((c) => c.id);
  const b = await batch({ sets: ids.map((id) => (user ? { name: `cw/c/${v.id}/${id}/likes`, member: user.id } : `cw/c/${v.id}/${id}/likes`)),
    counts: parentId ? [] : ids.map((id) => `cw/c/${v.id}/${id}/nreplies`) });
  return Promise.all(items.map(async (c) => {
    const p = await profile(c.by.id);
    const likes = b.sets[`cw/c/${v.id}/${c.id}/likes`] || {};
    return { id: c.id, body: c.value.text || '', likes: likes.size || 0, replies: parentId ? 0 : (b.counts[`cw/c/${v.id}/${c.id}/nreplies`] || 0),
      createdAt: c.value.t || c.at, parentId: parentId || null, liked: !!likes.member, mine: !!(user && user.id === c.by.id), byCreator: c.by.id === v.owner,
      author: { id: c.by.id, handle: p.handle, name: p.name, avatar: mediaOf(p.avatar) } };
  }));
}

// ---------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------
export const routes = [
  // ---- Accounts ----
  ['POST', '/api/auth/signup', async ({ body }) => {
    const handle = str(body.handle, 30).replace(/^@/, ''), name = str(body.name, 50) || handle;
    if (!HANDLE_RE.test(handle)) throw bad('bad_handle', 'Handles are 3 to 30 letters, numbers, dots, dashes or underscores.');
    if (String(body.password || '').length < 8) throw bad('weak_password', 'Use a password of at least 8 characters.');
    const { user, token } = await db.signup(handle, String(body.password), name);
    localStorage.setItem(TOKEN_KEY, token); meP = Promise.resolve(user);
    // Claim the handle, then publish the profile and list the channel.
    await db.add(`cw/handles/${handle.toLowerCase()}`, { t: now() });
    await db.add(`cw/u/${user.id}/profile`, { handle, name, bio: '', joined: now(), t: now() });
    await db.add('cw/index/channels', { handle, name, t: now() });
    forget('');
    return { token, user: await channelFull(user.id, user) };
  }],
  ['POST', '/api/auth/login', async ({ body }) => {
    const { user, token } = await db.signin(str(body.handle, 30).replace(/^@/, ''), String(body.password || ''));
    localStorage.setItem(TOKEN_KEY, token); meP = Promise.resolve(user); forget('');
    return { token, user: await channelFull(user.id, user) };
  }],
  ['POST', '/api/auth/logout', async () => { await db.signout(); localStorage.removeItem(TOKEN_KEY); meP = null; forget(''); return { ok: true }; }],
  ['GET', '/api/me', async () => {
    const u = await me();
    if (!u) return { user: null };
    const read = Number(localStorage.getItem('cw-notif-read-' + u.id) || 0);
    const notifs = await db.list(`cw/u/${u.id}/notifs`, { limit: 50 });
    return { user: await channelFull(u.id, u), unread: notifs.filter((n) => n.by && n.by.id !== u.id && (n.value.t || n.at) > read).length };
  }],
  ['PATCH', '/api/me', async ({ body }) => {
    const u = await requireMe(), p = await profile(u.id);
    const next = { handle: p.handle, name: body.name !== undefined ? str(body.name, 50) : p.name, bio: body.bio !== undefined ? str(body.bio, 1000) : p.bio,
      avatar: body.avatarAsset !== undefined ? body.avatarAsset : p.avatar, banner: body.bannerAsset !== undefined ? body.bannerAsset : p.banner, joined: p.joined, t: now() };
    if (!next.name) throw bad('name_required', 'Your channel needs a name.');
    await db.add(`cw/u/${u.id}/profile`, next);
    forget('prof:' + u.id);
    return { user: await channelFull(u.id, u) };
  }],
  ['POST', '/api/me/password', () => { throw new HttpError(501, 'not_supported', 'Changing your password isn\'t available on FastFlare Data yet.'); }],
  ['DELETE', '/api/me', () => { throw new HttpError(501, 'not_supported', 'Deleting an account isn\'t available on FastFlare Data yet. Delete your videos from Studio.'); }],

  // ---- Settings ----
  ['GET', '/api/config', () => ({ fastflare: FF, maxZapSeconds: 180 })],
  ['GET', '/api/categories', () => ({ categories: CATEGORIES })],

  // ---- Files: the browser uploaded to FastFlare CDN; check the key works and hand back the file ----
  ['POST', '/api/assets', async ({ body }) => {
    await requireMe('upload');
    const bundle = str(body.bundle, 64), key = str(body.key, 200);
    const r = await fetch(`${FF}/cdn/${encodeURIComponent(bundle)}?list=1`, { headers: { 'X-FF-Key': key }, cache: 'no-store', credentials: 'omit' });
    if (!r.ok) throw bad('asset_unverified', 'FastFlare did not accept that upload\'s key.');
    const f = ((await r.json()).files || [])[0];
    if (!f) throw bad('asset_empty');
    const mime = String(f.type || (body.kind === 'video' ? 'video/mp4' : 'image/jpeg'));
    if (body.kind === 'image' && !/^image\//.test(mime)) throw bad('not_image', 'Use a PNG, JPEG, WebP or GIF image.');
    return { asset: { bundle, name: f.name, key, size: f.size, mime }, size: f.size, mime };
  }],

  // ---- Videos ----
  ['POST', '/api/videos', async ({ body }) => {
    const u = await requireMe('upload');
    if (!body.videoAsset || !body.videoAsset.bundle) throw bad('bad_asset', 'Upload a video first.');
    const kind = body.kind === 'zap' ? 'zap' : 'video', duration = Math.max(0, Number(body.duration) || 0);
    if (kind === 'zap' && duration > 180.5) throw bad('zap_too_long', 'Zaps can be up to 3 minutes long.');
    const title = str(body.title, 100); if (!title) throw bad('title_required', 'Add a title.');
    const rec = { file: body.videoAsset, thumb: body.thumbAsset || null, kind, title, description: str(body.description, 5000),
      tags: (Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(',')).map((t) => String(t).trim().replace(/^#/, '').slice(0, 30)).filter(Boolean).slice(0, 15).join(','),
      category: CATEGORIES.includes(body.category) ? body.category : 'Other', visibility: ['public', 'unlisted', 'private'].includes(body.visibility) ? body.visibility : 'public',
      duration, width: int(body.width, 0, 0, 16384), height: int(body.height, 0, 0, 16384), t: now() };
    const it = await db.add(`cw/u/${u.id}/videos`, rec);
    const id = makeId(u.id, it.id);
    if (rec.visibility === 'public') await db.add(`cw/index/${kind === 'zap' ? 'zaps' : 'videos'}`, { ref: id, t: now() });
    forget('vids:' + u.id); forget('index:');
    return { id };
  }],
  ['GET', '/api/videos/:id', async ({ params }) => {
    const user = await me(), v = await getVideo(params.id);
    if (!canSee(v, user)) throw notFound('This video isn\'t available.');
    const b = await batch({ counts: [`cw/v/${v.id}/views`, `cw/v/${v.id}/ncomments`],
      sets: [user ? { name: `cw/v/${v.id}/likes`, member: user.id } : `cw/v/${v.id}/likes`, user ? { name: `cw/v/${v.id}/dislikes`, member: user.id } : `cw/v/${v.id}/dislikes`,
        user ? { name: `cw/ch/${v.owner}/subs`, member: user.id } : `cw/ch/${v.owner}/subs`] });
    const likes = b.sets[`cw/v/${v.id}/likes`], dislikes = b.sets[`cw/v/${v.id}/dislikes`], subs = b.sets[`cw/ch/${v.owner}/subs`];
    const o = await videoOut({ ...v, views: b.counts[`cw/v/${v.id}/views`], likes: likes.size });
    Object.assign(o, { description: v.description || '', tags: v.tags ? v.tags.split(',') : [], category: v.category || 'Other', dislikes: dislikes.size,
      commentCount: Math.max(0, b.counts[`cw/v/${v.id}/ncomments`] || 0), src: mediaOf(v.file), mine: !!(user && user.id === v.owner) });
    o.channel.subscribers = subs.size;
    if (user) {
      o.myReaction = likes.member ? 1 : dislikes.member ? -1 : 0; o.subscribed = subs.member;
      o.watchLater = (await myFlags(user.id, 'later')).some((x) => x.vid === v.id);
      const h = readHistory(user.id).find((x) => x.vid === v.id); o.resumeAt = h ? h.position : 0;
    }
    return { video: o };
  }],
  ['GET', '/api/videos/:id/key', async ({ params }) => {
    const v = await getVideo(params.id);
    return { bundle: v.file.bundle, cdn: FF, sealedKey: { note: 'On FastFlare Data the FastFlare key is stored with the video record and given to viewers, who play the file straight from FastFlare CDN.', bundle: v.file.bundle, file: v.file.name } };
  }],
  ['GET', '/api/videos/:id/related', async ({ params }) => {
    const v = await getVideo(params.id).catch(() => null);
    if (!v) return { videos: [] };
    const tags = new Set((v.tags || '').split(',').filter(Boolean).map((t) => t.toLowerCase()));
    const rows = (await publicVideos('video')).filter((r) => r.id !== v.id);
    const scored = ranked(rows, 500).map((r, i) => {
      let s = -i * 0.02;
      if (r.owner === v.owner) s += 1.2; if (r.category === v.category) s += 0.6;
      for (const t of (r.tags || '').split(',')) if (tags.has(t.toLowerCase())) s += 0.8;
      return [s, r];
    }).sort((a, b) => b[0] - a[0]).slice(0, 20).map((x) => x[1]);
    return { videos: await videosOut(scored) };
  }],
  ['PATCH', '/api/videos/:id', async ({ params, body }) => {
    const u = await requireMe(), v = await getVideo(params.id);
    if (v.owner !== u.id) throw notFound();
    const e = { t: now() };
    if (body.title !== undefined) { e.title = str(body.title, 100); if (!e.title) throw bad('title_required', 'Add a title.'); }
    if (body.description !== undefined) e.description = str(body.description, 5000);
    if (body.tags !== undefined) e.tags = String(body.tags).split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean).slice(0, 15).join(',');
    if (body.category !== undefined) e.category = CATEGORIES.includes(body.category) ? body.category : 'Other';
    if (body.visibility !== undefined) e.visibility = ['public', 'unlisted', 'private'].includes(body.visibility) ? body.visibility : 'public';
    if (body.thumbAsset !== undefined) e.thumb = body.thumbAsset;
    const { id: _ignored, owner, createdAt, views, likes, ...prev } = v; void _ignored; void owner; void createdAt; void views; void likes;
    await db.add(`cw/v/${v.id}/edits`, { ...prev, ...e });
    if (e.visibility === 'public' && v.visibility !== 'public') await db.add(`cw/index/${v.kind === 'zap' ? 'zaps' : 'videos'}`, { ref: v.id, t: now() });
    forget('vids:' + u.id); forget('index:');
    return { ok: true };
  }],
  ['DELETE', '/api/videos/:id', async ({ params }) => {
    const u = await requireMe(), v = await getVideo(params.id);
    if (v.owner !== u.id) throw notFound();
    await db.add(`cw/v/${v.id}/edits`, { deleted: true, t: now() });
    await db.remove(`cw/u/${u.id}/videos`, splitId(v.id)[1]).catch(() => {});
    forget('vids:' + u.id); forget('index:');
    return { ok: true };
  }],
  ['POST', '/api/videos/:id/react', async ({ params, body }) => {
    const u = await requireMe('rate videos'), v = await getVideo(params.id);
    const val = [1, -1, 0].includes(body.value) ? body.value : 0;
    await Promise.all([db.join(`cw/v/${v.id}/likes`, val === 1), db.join(`cw/v/${v.id}/dislikes`, val === -1)]);
    db.add(`cw/u/${u.id}/liked`, { vid: v.id, on: val === 1, t: now() }).catch(() => {});
    const b = await batch({ sets: [`cw/v/${v.id}/likes`, `cw/v/${v.id}/dislikes`] });
    return { myReaction: val, likes: b.sets[`cw/v/${v.id}/likes`].size, dislikes: b.sets[`cw/v/${v.id}/dislikes`].size };
  }],
  // Each signed-in user (or this browser, when signed out) counts once per video.
  ['POST', '/api/videos/:id/view', async ({ params }) => {
    const u = await me();
    const views = await db.bump(`cw/v/${params.id}/views`, 1, u ? { once: true } : { once: true, viewer: anonViewer() });
    return { counted: true, views };
  }],
  ['POST', '/api/videos/:id/progress', async ({ params, body }) => {
    const u = await me();
    const h = readHistory(u && u.id).filter((x) => x.vid !== params.id);
    h.unshift({ vid: params.id, position: Math.max(0, Number(body.position) || 0), t: now() });
    writeHistory(u && u.id, h);
    return { ok: true };
  }],
  ['POST', '/api/videos/:id/watch-later', async ({ params, body }) => {
    const u = await requireMe('save videos');
    await db.add(`cw/u/${u.id}/later`, { vid: params.id, on: !!body.on, t: now() });
    return { on: !!body.on };
  }],

  // ---- Comments ----
  ['GET', '/api/videos/:id/comments', async ({ params, query }) => {
    const user = await me(), v = await getVideo(params.id);
    const parent = query.get('parent');
    const name = parent ? `cw/c/${v.id}/${parent}/replies` : `cw/v/${v.id}/comments`;
    const page = int(query.get('page'), 0, 0, 100);
    let items = (await readAll(name, (page + 1) * 20 + 1)).filter((c) => c.by);
    if (parent) items.reverse();
    const pageItems = items.slice(page * 20, page * 20 + 20);
    let out = await commentsOut(pageItems, v, user, parent);
    if (!parent && query.get('sort') !== 'new') out = out.sort((a, b) => (b.likes * 3 + b.replies) - (a.likes * 3 + a.replies) || b.createdAt - a.createdAt);
    return { comments: out, more: items.length > (page + 1) * 20 };
  }],
  ['POST', '/api/videos/:id/comments', async ({ params, body }) => {
    const u = await requireMe('comment'), v = await getVideo(params.id);
    const text = str(body.body, 2000); if (!text) throw bad('empty', 'Write something first.');
    const parent = body.parentId ? String(body.parentId) : null;
    const name = parent ? `cw/c/${v.id}/${parent}/replies` : `cw/v/${v.id}/comments`;
    const it = await db.add(name, { text, t: now() });
    db.bump(`cw/v/${v.id}/ncomments`, 1).catch(() => {});
    if (parent) db.bump(`cw/c/${v.id}/${parent}/nreplies`, 1).catch(() => {});
    if (v.owner !== u.id) db.add(`cw/u/${v.owner}/notifs`, { type: parent ? 'reply' : 'comment', vid: v.id, kind: v.kind, title: v.title, text: text.slice(0, 140), t: now() }).catch(() => {});
    const item = { ...it, value: { text, t: now() }, by: it.by || { id: u.id, username: u.username, name: u.name } };
    return { comment: (await commentsOut([item], v, u, parent))[0] };
  }],
  ['DELETE', '/api/comments/:id', async ({ params, query }) => {
    // The page passes ?video=…&parent=… (see watch.js); only the author can delete on FastFlare Data.
    await requireMe();
    const vid = query.get('video'), parent = query.get('parent');
    if (!vid) throw bad('bad_request');
    const name = parent ? `cw/c/${vid}/${parent}/replies` : `cw/v/${vid}/comments`;
    try { await db.remove(name, params.id); } catch (e) { if (e.status === 403) throw new HttpError(403, 'forbidden', 'Only the person who wrote a comment can delete it.'); throw e; }
    db.bump(`cw/v/${vid}/ncomments`, -1).catch(() => {});
    if (parent) db.bump(`cw/c/${vid}/${parent}/nreplies`, -1).catch(() => {});
    return { ok: true };
  }],
  ['POST', '/api/comments/:id/like', async ({ params, body, query }) => {
    await requireMe('like comments');
    const vid = query.get('video'); if (!vid) throw bad('bad_request');
    const s = await db.join(`cw/c/${vid}/${params.id}/likes`, !!body.on);
    return { liked: !!body.on, likes: s.size };
  }],

  // ---- Channels and subscriptions ----
  ['GET', '/api/channels/:handle', async ({ params }) => {
    const user = await me(), uid = await uidOfHandle(params.handle);
    if (!uid) throw notFound('This channel doesn\'t exist.');
    const c = await channelFull(uid, user);
    c.mine = !!(user && user.id === uid);
    const live = (await channelStreams(uid)).find((s) => s.status === 'live');
    c.live = live ? await streamOut(live) : null;
    return { channel: c };
  }],
  ['GET', '/api/channels/:handle/videos', async ({ params, query }) => {
    const user = await me(), uid = await uidOfHandle(params.handle);
    if (!uid) throw notFound();
    const kind = query.get('kind') === 'zap' ? 'zap' : 'video', page = int(query.get('page'), 0, 0, 1000), sort = query.get('sort');
    let rows = (await channelVideos(uid)).filter((v) => v.kind === kind && (v.visibility === 'public' || (user && user.id === uid)));
    rows = await withStats(rows);
    rows.sort(sort === 'popular' ? (a, b) => b.views - a.views : sort === 'oldest' ? (a, b) => a.createdAt - b.createdAt : (a, b) => b.createdAt - a.createdAt);
    return { videos: await videosOut(rows.slice(page * 24, page * 24 + 24)), more: rows.length > (page + 1) * 24 };
  }],
  ['GET', '/api/channels/:handle/playlists', async ({ params }) => {
    const user = await me(), uid = await uidOfHandle(params.handle);
    if (!uid) throw notFound();
    const pls = (await playlistsOf(uid)).filter((p) => p.visibility === 'public' || (user && user.id === uid));
    return { playlists: await Promise.all(pls.map(playlistOut)) };
  }],
  ['GET', '/api/channels/:handle/streams', async ({ params }) => {
    const uid = await uidOfHandle(params.handle);
    if (!uid) throw notFound();
    const ss = (await channelStreams(uid)).filter((s) => s.status === 'live' || now() - s.startedAt < 30 * DAY);
    return { streams: await Promise.all(ss.map(streamOut)) };
  }],
  ['POST', '/api/channels/:id/subscribe', async ({ params, body }) => {
    const u = await requireMe('subscribe');
    if (params.id === u.id) throw bad('self', 'You can\'t subscribe to yourself.');
    const s = await db.join(`cw/ch/${params.id}/subs`, !!body.on);
    await db.add(`cw/u/${u.id}/subs`, { ch: params.id, on: !!body.on, t: now() });
    if (body.on) db.add(`cw/u/${params.id}/notifs`, { type: 'subscriber', t: now() }).catch(() => {});
    forget('subs:' + u.id);
    return { subscribed: !!body.on, subscribers: s.size };
  }],
  ['GET', '/api/me/subscriptions', async () => {
    const u = await requireMe();
    const ps = await Promise.all((await mySubs(u.id)).map(profile));
    return { channels: ps.sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ ...channelOut(p), live: false })) };
  }],

  // ---- Feeds and search ----
  ['GET', '/api/feed/home', async ({ query }) => {
    const page = int(query.get('page'), 0, 0, 50), cat = query.get('category');
    let rows = await publicVideos('video');
    if (cat && CATEGORIES.includes(cat)) rows = rows.filter((v) => v.category === cat);
    const list = ranked(rows, 240).slice(page * 24, page * 24 + 25);
    const zaps = page === 0 ? ranked(await publicVideos('zap')).slice(0, 12) : [];
    return { videos: await videosOut(list.slice(0, 24)), more: list.length > 24, zaps: await videosOut(zaps), live: page === 0 ? await liveNow(8).catch(() => []) : [] };
  }],
  ['GET', '/api/feed/trending', async () => {
    const rows = (await publicVideos('video')).filter((v) => now() - v.createdAt < 14 * DAY);
    return { videos: await videosOut(ranked(rows, 48).slice(0, 50)) };
  }],
  ['GET', '/api/feed/subscriptions', async ({ query }) => {
    const u = await requireMe(), page = int(query.get('page'), 0, 0, 1000);
    const subs = await mySubs(u.id);
    const rows = (await withStats((await Promise.all(subs.map(channelVideos))).flat().filter((v) => v.visibility === 'public'))).sort((a, b) => b.createdAt - a.createdAt);
    const live = page === 0 ? await Promise.all((await Promise.all(subs.map(channelStreams))).flat().filter((s) => s.status === 'live').map(streamOut)) : [];
    return { videos: await videosOut(rows.slice(page * 24, page * 24 + 24)), more: rows.length > (page + 1) * 24, live };
  }],
  ['GET', '/api/feed/zaps', async ({ query }) => {
    const user = await me();
    const seen = new Set(String(query.get('seen') || '').split(',').filter(Boolean));
    let list = ranked((await publicVideos('zap')).filter((v) => !seen.has(v.id)), 120);
    const start = query.get('start');
    if (start && !seen.size) { const s = await getVideo(start).catch(() => null); if (s && s.kind === 'zap' && canSee(s, user)) list = [s, ...list.filter((v) => v.id !== s.id)]; }
    const pageRows = list.slice(0, 10);
    const b = await batch({ counts: pageRows.map((v) => `cw/v/${v.id}/ncomments`), sets: pageRows.flatMap((v) => (user
      ? [{ name: `cw/v/${v.id}/likes`, member: user.id }, { name: `cw/v/${v.id}/dislikes`, member: user.id }, { name: `cw/ch/${v.owner}/subs`, member: user.id }]
      : [`cw/v/${v.id}/likes`, `cw/v/${v.id}/dislikes`])) });
    const zaps = await Promise.all(pageRows.map(async (v) => {
      const o = await videoOut(v), l = b.sets[`cw/v/${v.id}/likes`] || {}, d = b.sets[`cw/v/${v.id}/dislikes`] || {};
      Object.assign(o, { src: mediaOf(v.file), description: v.description || '', commentCount: Math.max(0, b.counts[`cw/v/${v.id}/ncomments`] || 0), dislikes: d.size || 0, mine: !!(user && user.id === v.owner) });
      if (user) { o.myReaction = l.member ? 1 : d.member ? -1 : 0; o.subscribed = !!(b.sets[`cw/ch/${v.owner}/subs`] || {}).member; }
      return o;
    }));
    return { zaps, more: list.length > 10 };
  }],
  ['GET', '/api/search', async ({ query }) => {
    const raw = str(query.get('q'), 100);
    if (!raw) return { videos: [], channels: [], live: [] };
    const terms = raw.toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];
    const type = query.get('type'), sort = query.get('sort'), page = int(query.get('page'), 0, 0, 100);
    const pool = type === 'zap' ? await publicVideos('zap') : type === 'video' ? await publicVideos('video') : [...await publicVideos('video'), ...await publicVideos('zap')];
    const owners = new Map(await Promise.all([...new Set(pool.map((v) => v.owner))].map(async (o) => [o, await profile(o)])));
    const scored = [];
    for (const v of pool) {
      const p = owners.get(v.owner);
      const fields = [[v.title, 10], [v.tags, 4], [v.description, 2], [p.name + ' ' + p.handle, 3]].map(([t, w]) => [String(t || '').toLowerCase(), w]);
      let s = 0;
      for (const term of terms) { let hit = 0; for (const [t, w] of fields) if (t.includes(term)) hit = Math.max(hit, w); if (!hit) { s = 0; break; } s += hit; }
      if (s) scored.push([s, v]);
    }
    scored.sort(sort === 'date' ? (a, b) => b[1].createdAt - a[1].createdAt : sort === 'views' ? (a, b) => b[1].views - a[1].views : (a, b) => b[0] - a[0] || b[1].views - a[1].views);
    const rows = scored.map((x) => x[1]);
    const videos = (await videosOut(rows.slice(page * 24, page * 24 + 24))).map((o, i) => ({ ...o, description: String(rows[page * 24 + i].description || '').slice(0, 200) }));
    let channels = [];
    if (!page) {
      const cards = await db.list('cw/index/channels', { limit: 100 });
      const ids = [...new Set(cards.filter((c) => c.by).map((c) => c.by.id))];
      const ps = await Promise.all(ids.map(profile));
      const q = raw.toLowerCase().replace(/^@/, '');
      channels = await Promise.all(ps.filter((p) => p.handle.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 5).map((p) => channelFull(p.uid)));
    }
    return { videos, more: rows.length > (page + 1) * 24, channels, live: [] };
  }],
  ['GET', '/api/me/library', async ({ query }) => {
    const u = await requireMe(), which = query.get('list'), page = int(query.get('page'), 0, 0, 1000);
    let entries;
    if (which === 'history') entries = readHistory(u.id).map((h) => ({ vid: h.vid, position: h.position }));
    else if (which === 'liked' || which === 'later') entries = await myFlags(u.id, which);
    else throw bad('bad_list');
    const slice = entries.slice(page * 24, page * 24 + 24);
    const vids = await withStats((await videosByIds(slice.map((e) => e.vid))).filter((v) => canSee(v, u)));
    const pos = new Map(slice.map((e) => [e.vid, e.position]));
    return { videos: (await videosOut(vids)).map((o) => ({ ...o, position: pos.get(o.id) })), more: entries.length > (page + 1) * 24 };
  }],
  ['DELETE', '/api/me/history', async () => { const u = await me(); writeHistory(u && u.id, []); return { ok: true }; }],

  // ---- Playlists ----
  ['GET', '/api/me/playlists', async ({ query }) => {
    const u = await requireMe(), vid = query.get('video');
    const pls = await playlistsOf(u.id);
    return { playlists: await Promise.all(pls.map(async (p) => ({ ...(await playlistOut(p)), has: vid ? (await playlistVideoIds(p)).includes(vid) : undefined }))) };
  }],
  ['POST', '/api/playlists', async ({ body }) => {
    const u = await requireMe(), title = str(body.title, 100);
    if (!title) throw bad('title_required', 'Name the playlist.');
    const visibility = ['public', 'unlisted', 'private'].includes(body.visibility) ? body.visibility : 'public';
    const it = await db.add(`cw/u/${u.id}/playlists`, { op: 'create', title, visibility, t: now() });
    const p = { id: makeId(u.id, it.id), owner: u.id, title, visibility };
    forget('pls:' + u.id);
    return { playlist: await playlistOut(p) };
  }],
  ['GET', '/api/playlists/:id', async ({ params }) => {
    const user = await me(), [uid] = splitId(params.id);
    const p = (await playlistsOf(uid)).find((x) => x.id === params.id);
    if (!p || (p.visibility === 'private' && (!user || user.id !== uid))) throw notFound('This playlist isn\'t available.');
    const owner = await profile(uid);
    const vids = await withStats((await videosByIds(await playlistVideoIds(p))).filter((v) => canSee(v, user)));
    return { playlist: { ...(await playlistOut(p)), owner: { handle: owner.handle, name: owner.name }, mine: !!(user && user.id === uid) }, videos: await videosOut(vids) };
  }],
  ['POST', '/api/playlists/:id/items', async ({ params, body }) => {
    const u = await requireMe();
    if (splitId(params.id)[0] !== u.id) throw notFound();
    await db.add(`cw/pl/${params.id}/items`, { vid: String(body.video), on: !!body.on, t: now() });
    return { on: !!body.on };
  }],
  ['DELETE', '/api/playlists/:id', async ({ params }) => {
    const u = await requireMe();
    if (splitId(params.id)[0] !== u.id) throw notFound();
    await db.add(`cw/u/${u.id}/playlists`, { op: 'delete', pl: params.id, t: now() });
    forget('pls:' + u.id);
    return { ok: true };
  }],

  // ---- Notifications and Studio ----
  ['GET', '/api/notifications', async () => {
    const u = await requireMe();
    const read = Number(localStorage.getItem('cw-notif-read-' + u.id) || 0);
    const items = (await db.list(`cw/u/${u.id}/notifs`, { limit: 50 })).filter((n) => n.by && n.by.id !== u.id);
    const out = await Promise.all(items.map(async (n) => {
      const p = await profile(n.by.id), t = n.value.t || n.at;
      return { id: n.id, type: n.value.type, read: t <= read, createdAt: t, videoId: n.value.vid || null, videoKind: n.value.kind || null, videoTitle: n.value.title || null,
        streamId: null, streamTitle: null, comment: n.value.text || null, thumb: null, actor: channelOut(p) };
    }));
    // New uploads and live streams from subscriptions (last 14 days) are worked out here.
    const subs = await mySubs(u.id);
    const vids = (await Promise.all(subs.map(channelVideos))).flat().filter((v) => v.visibility === 'public' && now() - v.createdAt < 14 * DAY);
    for (const v of vids) out.push({ id: 'v' + v.id, type: v.kind === 'zap' ? 'new_zap' : 'new_video', read: v.createdAt <= read, createdAt: v.createdAt, videoId: v.id, videoKind: v.kind, videoTitle: v.title, thumb: mediaOf(v.thumb), actor: channelOut(await profile(v.owner)) });
    const streams = (await Promise.all(subs.map(channelStreams))).flat().filter((s) => s.status === 'live');
    for (const s of streams) out.push({ id: 's' + s.id, type: 'live', read: s.startedAt <= read, createdAt: s.startedAt, streamId: s.id, streamTitle: s.title, actor: channelOut(await profile(s.owner)) });
    return { notifications: out.sort((a, b) => b.createdAt - a.createdAt).slice(0, 60) };
  }],
  ['POST', '/api/notifications/read', async () => { const u = await requireMe(); localStorage.setItem('cw-notif-read-' + u.id, String(now())); return { ok: true }; }],
  ['GET', '/api/studio', async () => {
    const u = await requireMe('open Studio');
    const vids = await channelVideos(u.id);
    const b = await batch({ counts: vids.flatMap((v) => [`cw/v/${v.id}/views`, `cw/v/${v.id}/ncomments`]), sets: vids.flatMap((v) => [`cw/v/${v.id}/likes`, `cw/v/${v.id}/dislikes`]) });
    const rows = await Promise.all(vids.map(async (v) => {
      const views = b.counts[`cw/v/${v.id}/views`] || 0, likes = (b.sets[`cw/v/${v.id}/likes`] || {}).size || 0;
      return { ...(await videoOut({ ...v, views, likes })), dislikes: (b.sets[`cw/v/${v.id}/dislikes`] || {}).size || 0, comments: Math.max(0, b.counts[`cw/v/${v.id}/ncomments`] || 0), description: v.description || '', tags: v.tags || '', category: v.category || 'Other' };
    }));
    const subs = await db.set(`cw/ch/${u.id}/subs`);
    return { totals: { views: rows.reduce((n, r) => n + r.views, 0), likes: rows.reduce((n, r) => n + r.likes, 0), comments: rows.reduce((n, r) => n + r.comments, 0), videos: rows.length, subscribers: subs.size, newSubscribers28d: 0 },
      videos: rows.sort((a, b) => b.createdAt - a.createdAt), streams: await Promise.all((await channelStreams(u.id)).map(streamOut)) };
  }],

  // ---- Live ----
  ['GET', '/api/live', async () => ({ streams: await liveNow(100) })],
  ['POST', '/api/streams', async ({ body }) => {
    const u = await requireMe('go live'), title = str(body.title, 100);
    if (!title) throw bad('title_required', 'Give your stream a title.');
    const r = await fetch(`${FF}/cdn/live/start`, { method: 'POST', credentials: 'omit' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new HttpError(503, j.error || 'fastflare_unavailable', j.error === 'too_many_streams' ? 'FastFlare has too many live streams right now. Try again shortly.' : 'Could not start a stream on FastFlare. Try again.');
    const ff = { api: FF, id: j.id, key: j.key };
    const it = await db.add(`cw/u/${u.id}/streams`, { title, description: str(body.description, 2000), category: CATEGORIES.includes(body.category) ? body.category : 'Other', ff, t: now() });
    const id = makeId(u.id, it.id);
    await db.add('cw/index/streams', { ref: id, t: now() });
    publishTokens.set(id, j.publish);
    forget('streams:' + u.id);
    const s = { id, owner: u.id, title, description: str(body.description, 2000), category: body.category, ff, startedAt: now(), endedAt: null, status: 'live' };
    return { stream: await streamOut(s), ownerKey: '', publish: { api: FF, id: j.id, key: j.key, token: j.publish } };
  }],
  ['GET', '/api/streams/:id', async ({ params }) => {
    const user = await me(), s = await getStream(params.id);
    const o = await streamOut(s);
    const subs = await db.set(`cw/ch/${s.owner}/subs`, user ? user.id : undefined);
    o.channel.subscribers = subs.size; o.mine = !!(user && user.id === s.owner);
    if (user) { o.liked = (await db.set(`cw/s/${s.id}/likes`, user.id)).member; o.subscribed = subs.member; }
    return { stream: o };
  }],
  ['PATCH', '/api/streams/:id', () => { throw new HttpError(501, 'not_supported', 'Editing a stream isn\'t available on FastFlare Data yet.'); }],
  ['POST', '/api/streams/:id/beat', async ({ params }) => {
    const b = await batch({ sets: [`cw/s/${params.id}/likes`, `cw/s/${params.id}/viewers`] });
    return { ended: false, viewers: b.sets[`cw/s/${params.id}/viewers`].size, likes: b.sets[`cw/s/${params.id}/likes`].size };
  }],
  ['POST', '/api/streams/:id/end', async ({ params }) => {
    const u = await requireMe();
    if (splitId(params.id)[0] !== u.id) throw notFound();
    await db.add(`cw/s/${params.id}/status`, { ended: true, t: now() });
    forget('streams:' + u.id);
    return { ok: true };
  }],
  ['POST', '/api/streams/:id/like', async ({ params, body }) => {
    await requireMe('like streams');
    const s = await db.join(`cw/s/${params.id}/likes`, !!body.on);
    return { liked: !!body.on, likes: s.size };
  }],
  ['POST', '/api/streams/:id/chat', async ({ params, body }) => {
    await requireMe('chat');
    const text = str(body.text, 300); if (!text) throw bad('empty');
    await db.add(`cw/s/${params.id}/chat`, { text, t: now() });
    return { ok: true };
  }],
  ['DELETE', '/api/streams/:id/chat/:msg', async ({ params }) => {
    await requireMe();
    await db.remove(`cw/s/${params.id}/chat`, params.msg);
    return { ok: true };
  }],
];

// ---- Playlist helpers ----
async function playlistsOf(uid) {
  return cached('pls:' + uid, 15000, async () => {
    const items = (await readAll(`cw/u/${uid}/playlists`, 300)).filter(ownBy(uid));
    const deleted = new Set(items.filter((i) => i.value.op === 'delete').map((i) => i.value.pl));
    return items.filter((i) => i.value.op === 'create').map((i) => ({ id: makeId(uid, i.id), owner: uid, title: i.value.title, visibility: i.value.visibility })).filter((p) => !deleted.has(p.id));
  });
}
async function playlistVideoIds(p) {
  const st = latestState(await readAll(`cw/pl/${p.id}/items`, 500), p.owner, (v) => v.vid);
  return [...st.values()].filter((i) => i.value.on).sort((a, b) => (a.value.t || 0) - (b.value.t || 0)).map((i) => i.value.vid);
}
async function playlistOut(p) {
  const ids = await playlistVideoIds(p);
  const first = ids.length ? (await videosByIds([ids[0]]))[0] : null;
  return { id: p.id, title: p.title, visibility: p.visibility, count: ids.length, thumb: first ? mediaOf(first.thumb) : null, firstVideo: first ? first.id : null };
}

// ---------------------------------------------------------------------------------------------
// Live chat, viewers and likes for an open stream page (stands in for the server's event stream).
// handlers: { history(msgs), chat(msg), viewers(n), likes(n), ended() }. Returns { close }.
// ---------------------------------------------------------------------------------------------
export function openStreamEvents(stream, handlers) {
  let closed = false, last = '';
  const ac = new AbortController();
  const toMsg = async (it) => {
    const p = await profile(it.by.id);
    return { id: it.id, text: it.value.text || '', at: it.value.t || it.at, owner: it.by.id === stream.owner, user: channelOut(p) };
  };
  (async () => {
    // Count this page as a viewer while it's open.
    const u = await me();
    const counts = stream.status === 'live' && !(u && u.id === stream.owner); // the broadcaster isn't a viewer
    if (counts) db.join(`cw/s/${stream.id}/viewers`, true, u ? undefined : anonViewer()).catch(() => {});
    try {
      const recent = (await db.list(`cw/s/${stream.id}/chat`, { limit: 60 })).filter((x) => x.by).reverse();
      if (recent.length) last = recent[recent.length - 1].id;
      handlers.history && handlers.history(await Promise.all(recent.map(toMsg)));
    } catch {}
    while (!closed) {
      try {
        const items = await db.waitFor(`cw/s/${stream.id}/chat`, last, 25, ac.signal);
        for (const it of items) { last = it.id; if (it.by && handlers.chat) handlers.chat(await toMsg(it)); }
      } catch { if (!closed) await new Promise((r) => setTimeout(r, 3000)); }
    }
  })();
  const poll = setInterval(async () => {
    try {
      const b = await batch({ sets: [`cw/s/${stream.id}/viewers`, `cw/s/${stream.id}/likes`] });
      handlers.viewers && handlers.viewers(b.sets[`cw/s/${stream.id}/viewers`].size);
      handlers.likes && handlers.likes(b.sets[`cw/s/${stream.id}/likes`].size);
      if (stream.ff) { const i = await ffLiveInfo(stream.ff); if (i.ended && handlers.ended) { handlers.ended(); clearInterval(poll); } }
    } catch {}
  }, 8000);
  return {
    close() {
      closed = true; ac.abort(); clearInterval(poll);
      me().then((u) => { if (!(u && u.id === stream.owner)) return db.join(`cw/s/${stream.id}/viewers`, false, u ? undefined : anonViewer()); }).catch(() => {});
    },
  };
}

// ---------------------------------------------------------------------------------------------
const compiled = routes.map(([m, p, fn]) => {
  const names = [];
  const re = new RegExp('^' + p.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
  return { m, re, names, fn };
});

export async function handle(method, url, body, ff) {
  void ff;
  if (!cfg.DATA_STORE || !cfg.DATA_PUBLIC_KEY) throw new HttpError(503, 'not_configured', 'CloudWatch isn\'t connected to a FastFlare Data store yet (DATA_STORE and DATA_PUBLIC_KEY in config.js).');
  const u = new URL(url, 'http://x');
  for (const r of compiled) {
    if (r.m !== method) continue;
    const mm = u.pathname.match(r.re);
    if (!mm) continue;
    const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(mm[i + 1])]));
    try { return await r.fn({ params, query: u.searchParams, body: body || {} }); }
    catch (e) {
      if (e instanceof HttpError) throw e;
      if (e instanceof DataError) throw new HttpError(e.status || 502, e.code, e.message);
      throw e;
    }
  }
  throw new HttpError(404, 'not_found', 'Unknown request ' + method + ' ' + u.pathname);
}
