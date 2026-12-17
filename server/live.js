'use strict';
// Live streaming on FastFlare Live CDN.
//
// Broadcaster: CloudWatch starts the stream on FastFlare and keeps its key and publish token sealed.
//   The broadcaster's browser records one-second pieces (MediaRecorder) and PUTs them straight to
//   FastFlare, so its upload doesn't pass through CloudWatch twice.
// Viewers: ask CloudWatch for piece N. CloudWatch fetches each piece from FastFlare once, keeps it in
//   memory for ~100 s, and hands the same bytes to every viewer, so FastFlare's VM sends each piece
//   to CloudWatch once instead of once per viewer.
// Recordings: FastFlare keeps every piece of a stream for 30 days, so viewers can rewind to the start
//   while it's live, and the stream stays watchable as a replay (same pieces) after it ends.
// Chat, viewer counts, likes and "stream ended" go to everyone over Server-Sent Events.

const state = new Map(); // stream id -> { key, ffId, viewers: Map(viewerKey -> connections), clients: Set(res), chat: [], info, infoAt, infoP, segs: Map, inflight: Map }
let ctx = null;
const SEG_KEEP_MS = 100 * 1000;
const SEG_CACHE_MAX = 256 * 1024 * 1024; // all streams together
const RECORDING_MS = 30 * 24 * 3600 * 1000; // how long FastFlare keeps live recordings
let segBytes = 0;
const BEAT_TIMEOUT_MS = 30 * 1000;

function st(id) {
  let s = state.get(id);
  if (!s) { s = { viewers: new Map(), clients: new Set(), chat: [], segs: new Map(), inflight: new Map(), info: null, infoAt: 0, infoP: null, notYet: new Map() }; state.set(id, s); }
  return s;
}
function viewerCount(id) { const s = state.get(id); return s ? s.viewers.size : 0; }
function broadcast(id, event, data) {
  const s = state.get(id); if (!s) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of s.clients) res.write(msg);
}
function sendViewers(id) {
  const n = viewerCount(id);
  broadcast(id, 'viewers', { viewers: n });
  ctx.run('UPDATE streams SET peak_viewers = MAX(peak_viewers, ?) WHERE id = ?', n, id);
}

async function streamKey(row) {
  const s = st(row.id);
  if (!s.key) { s.key = await ctx.C.openKey(row.sealed_key); s.ffId = row.ff_id; }
  return s;
}

async function endStream(id) {
  const row = ctx.one('SELECT * FROM streams WHERE id = ?', id);
  if (!row || row.status !== 'live') return;
  ctx.run("UPDATE streams SET status = 'ended', ended_at = ? WHERE id = ?", Date.now(), id);
  broadcast(id, 'ended', {});
  try { ctx.FF.liveEnd(row.ff_id, await ctx.C.openKey(row.sealed_publish)); } catch {}
  const s = state.get(id);
  if (s) { s.info = null; for (const res of s.clients) res.end(); s.clients.clear(); s.viewers.clear(); s.chat = []; }
}

// FastFlare's view of the stream (mime type, newest piece), shared by all viewers for half a second.
async function ffInfo(row) {
  const s = await streamKey(row);
  // A finished stream never changes, so its info is kept; a live one is shared for half a second.
  if (s.info && (s.info.ended || Date.now() - s.infoAt < 500)) return s.info;
  if (!s.infoP) {
    s.infoP = ctx.FF.liveInfo(s.ffId, s.key).then((i) => { s.info = i; s.infoAt = Date.now(); return i; }).finally(() => { s.infoP = null; });
  }
  return s.infoP;
}

async function segment(row, seq) {
  const s = await streamKey(row);
  const hit = s.segs.get(seq);
  if (hit) return hit;
  // Many viewers polling for a piece that doesn't exist yet: answer "not yet" from memory for 250 ms.
  const ny = s.notYet.get(seq);
  if (ny && Date.now() - ny < 250) return { status: 425 };
  if (s.inflight.has(seq)) return s.inflight.get(seq);
  const p = (async () => {
    const r = await ctx.FF.liveSegment(s.ffId, seq, s.key);
    if (r.status === 200) {
      const seg = { status: 200, buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'application/octet-stream', at: Date.now() };
      s.segs.set(seq, seg); segBytes += seg.buf.length;
      s.notYet.delete(seq);
      return seg;
    }
    let j = {}; try { j = await r.json(); } catch {}
    if (r.status === 425) s.notYet.set(seq, Date.now());
    return { status: r.status, error: j.error };
  })().finally(() => s.inflight.delete(seq));
  s.inflight.set(seq, p);
  return p;
}

setInterval(() => {
  const t = Date.now();
  for (const s of state.values()) {
    for (const [k, v] of s.segs) if (t - v.at > SEG_KEEP_MS) { s.segs.delete(k); segBytes -= v.buf.length; }
    for (const [k, v] of s.notYet) if (t - v > 5000) s.notYet.delete(k);
  }
  // Over the memory budget: drop the oldest pieces first.
  if (segBytes > SEG_CACHE_MAX) {
    const all = [];
    for (const s of state.values()) for (const [k, v] of s.segs) all.push([v.at, s, k, v.buf.length]);
    all.sort((a, b) => a[0] - b[0]);
    for (const [, s, k, n] of all) { if (segBytes <= SEG_CACHE_MAX * 0.8) break; s.segs.delete(k); segBytes -= n; }
  }
  // Forget idle replays.
  for (const [id, s] of state) if (!s.clients.size && !s.segs.size && !s.inflight.size && s.info && s.info.ended && t - s.infoAt > 600000) state.delete(id);
  if (!ctx) return;
  for (const r of ctx.all("SELECT id FROM streams WHERE status = 'live' AND last_beat < ?", t - BEAT_TIMEOUT_MS)) endStream(r.id);
}, 5000).unref();

function mount(app, c) {
  ctx = c;
  const { one, all, run, auth, rate, HttpError, bad, wrap, str, notify, streamOut, CATEGORIES, newId, C, FF } = c;
  const SCOLS = 's.*, u.handle, u.display_name, u.avatar_asset';
  const getStream = (id) => one(`SELECT ${SCOLS} FROM streams s JOIN users u ON u.id = s.user_id WHERE s.id = ?`, String(id));

  // Streams left "live" across a restart keep going: the broadcaster's heartbeat continues, and if it
  // doesn't, the sweeper above ends them after 30 s. Give them a fresh 30 s to check in.
  run("UPDATE streams SET last_beat = ? WHERE status = 'live'", Date.now());
  const playable = (s) => s && (s.status === 'live' || (s.ended_at && Date.now() - s.ended_at < RECORDING_MS));

  app.post('/api/streams', auth, rate('golive', 20, 3600e3), wrap(async (req, res) => {
    const title = str(req.body.title, 100);
    if (!title) throw bad('title_required', 'Give your stream a title.');
    for (const r of all("SELECT id FROM streams WHERE user_id = ? AND status = 'live'", req.user.id)) await endStream(r.id);
    let ff;
    try { ff = await FF.liveStart(); } catch (e) {
      const msg = e.code === 'too_many_streams' ? 'FastFlare has too many live streams right now. Try again shortly.' : 'Could not start a stream on FastFlare. Try again.';
      throw new HttpError(503, e.code || 'fastflare_unavailable', msg);
    }
    const id = newId(12);
    const category = CATEGORIES.includes(req.body.category) ? req.body.category : 'Other';
    run(`INSERT INTO streams (id, user_id, ff_id, sealed_key, sealed_publish, title, description, category, started_at, last_beat) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, req.user.id, ff.id, await C.sealKey(ff.key), await C.sealKey(ff.publish), title, str(req.body.description, 2000), category, Date.now(), Date.now());
    const s = st(id); s.key = ff.key; s.ffId = ff.id;
    notify(all('SELECT subscriber_id FROM subscriptions WHERE channel_id = ?', req.user.id).map((r) => r.subscriber_id), 'live', req.user.id, { stream: id });
    // Only the broadcaster ever receives the publish token.
    res.status(201).json({ stream: streamOut(getStream(id), 0), ownerKey: C.sign('owner:' + id), publish: { api: FF.API, id: ff.id, key: ff.key, token: ff.publish } });
  }));

  const ownLive = (req) => {
    const s = one('SELECT * FROM streams WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
    if (!s) throw new HttpError(404, 'not_found');
    return s;
  };
  app.post('/api/streams/:id/beat', auth, wrap(async (req, res) => {
    const s = ownLive(req);
    if (s.status !== 'live') return res.json({ ended: true });
    run('UPDATE streams SET last_beat = ? WHERE id = ?', Date.now(), s.id);
    res.json({ ended: false, viewers: viewerCount(s.id), likes: s.likes });
  }));
  app.post('/api/streams/:id/end', auth, wrap(async (req, res) => { const s = ownLive(req); await endStream(s.id); res.json({ ok: true }); }));
  app.patch('/api/streams/:id', auth, wrap(async (req, res) => {
    const s = ownLive(req);
    const title = req.body.title !== undefined ? str(req.body.title, 100) : s.title;
    if (!title) throw bad('title_required');
    const description = req.body.description !== undefined ? str(req.body.description, 2000) : s.description;
    run('UPDATE streams SET title = ?, description = ? WHERE id = ?', title, description, s.id);
    broadcast(s.id, 'meta', { title, description });
    res.json({ ok: true });
  }));

  app.get('/api/streams/:id', wrap(async (req, res) => {
    const s = getStream(req.params.id);
    if (!s) throw new HttpError(404, 'not_found', 'This stream doesn\'t exist.');
    const o = streamOut(s);
    o.channel.subscribers = one('SELECT COUNT(*) n FROM subscriptions WHERE channel_id = ?', s.user_id).n;
    o.mine = !!(req.user && req.user.id === s.user_id);
    if (req.user) {
      o.liked = !!one('SELECT 1 FROM stream_likes WHERE stream_id = ? AND user_id = ?', s.id, req.user.id);
      o.subscribed = !!one('SELECT 1 FROM subscriptions WHERE subscriber_id = ? AND channel_id = ?', req.user.id, s.user_id);
    }
    res.json({ stream: o });
  }));

  // Playback state for the player: { mime, first, last, ended }.
  app.get('/api/streams/:id/state', wrap(async (req, res) => {
    const s = getStream(req.params.id);
    if (!s) throw new HttpError(404, 'not_found');
    if (!playable(s)) return res.json({ ended: true, gone: true });
    try {
      const i = await ffInfo(s);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ mime: i.mime, first: i.first, last: i.last, times: i.times || [], ended: !!i.ended || s.status !== 'live' });
    } catch (e) {
      if (e.status === 404) { endStream(s.id); return res.json({ ended: true, gone: true }); }
      throw new HttpError(502, 'fastflare_unavailable', 'The video server is not answering.');
    }
  }));

  app.get('/api/streams/:id/seg/:seq', wrap(async (req, res) => {
    const seq = parseInt(req.params.seq, 10);
    if (!(seq >= 0)) throw bad('bad_seq');
    const s = getStream(req.params.id);
    if (!playable(s)) return res.status(404).json({ error: 'gone' });
    const seg = await segment(s, seq);
    res.setHeader('Cache-Control', 'no-store');
    if (seg.status === 200) { res.setHeader('Content-Type', seg.type); return res.end(seg.buf); }
    res.status(seg.status).json({ error: seg.error || (seg.status === 425 ? 'not_yet' : 'unavailable') });
  }));

  // Chat, viewer count and likes, as Server-Sent Events. Each open page counts as one viewer.
  app.get('/api/streams/:id/events', (req, res) => {
    const s = getStream(req.params.id);
    if (!s) return res.status(404).end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const S = st(s.id);
    res.write(`event: history\ndata: ${JSON.stringify(S.chat.slice(-60))}\n\n`);
    if (s.status !== 'live') { res.write('event: ended\ndata: {}\n\n'); return res.end(); }
    // EventSource can't send the sign-in header; the broadcaster's page proves itself with ownerKey.
    const isOwner = (req.user && req.user.id === s.user_id) || (typeof req.query.pub === 'string' && C.verifySig('owner:' + s.id, req.query.pub));
    const vk = req.user ? 'u' + req.user.id : 'ip' + C.sha256(String(req.ip)).slice(0, 20);
    S.clients.add(res);
    if (!isOwner) { S.viewers.set(vk, (S.viewers.get(vk) || 0) + 1); sendViewers(s.id); }
    else res.write(`event: viewers\ndata: ${JSON.stringify({ viewers: viewerCount(s.id) })}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      S.clients.delete(res);
      if (!isOwner) { const n = (S.viewers.get(vk) || 1) - 1; if (n <= 0) S.viewers.delete(vk); else S.viewers.set(vk, n); sendViewers(s.id); }
    });
  });

  app.post('/api/streams/:id/chat', auth, rate('chat', 20, 30e3), (req, res, next) => {
    const s = getStream(req.params.id);
    if (!s || s.status !== 'live') return next(new HttpError(404, 'ended', 'This stream has ended.'));
    const text = str(req.body.text, 300);
    if (!text) return next(bad('empty'));
    const S = st(s.id);
    const msg = { id: newId(10), text, at: Date.now(), owner: req.user.id === s.user_id, user: { id: req.user.id, handle: req.user.handle, name: req.user.display_name, avatar: req.user.avatar_asset ? `/media/avatar/${req.user.id}?v=${req.user.avatar_asset}` : null } };
    S.chat.push(msg); if (S.chat.length > 200) S.chat.shift();
    broadcast(s.id, 'chat', msg);
    res.status(201).json({ ok: true });
  });
  app.delete('/api/streams/:id/chat/:msg', auth, (req, res, next) => {
    const s = getStream(req.params.id);
    if (!s) return next(new HttpError(404, 'not_found'));
    const S = st(s.id), i = S.chat.findIndex((m) => m.id === req.params.msg);
    if (i < 0) return res.json({ ok: true });
    if (S.chat[i].user.id !== req.user.id && s.user_id !== req.user.id) return next(new HttpError(403, 'forbidden'));
    S.chat.splice(i, 1);
    broadcast(s.id, 'chat-remove', { id: req.params.msg });
    res.json({ ok: true });
  });

  app.post('/api/streams/:id/like', auth, (req, res, next) => {
    const s = getStream(req.params.id);
    if (!s) return next(new HttpError(404, 'not_found'));
    if (req.body.on) run('INSERT OR IGNORE INTO stream_likes (stream_id, user_id) VALUES (?,?)', s.id, req.user.id);
    else run('DELETE FROM stream_likes WHERE stream_id = ? AND user_id = ?', s.id, req.user.id);
    run('UPDATE streams SET likes = (SELECT COUNT(*) FROM stream_likes WHERE stream_id = ?1) WHERE id = ?1', s.id);
    const likes = one('SELECT likes FROM streams WHERE id = ?', s.id).likes;
    broadcast(s.id, 'likes', { likes });
    res.json({ liked: !!req.body.on, likes });
  });
}

module.exports = { mount, endStream, viewerCount };
