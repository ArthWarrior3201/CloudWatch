import { state, get, post, patch, del, appUrl, apiUrl, authHeaders, token, BACKEND } from '../api.js';
import { html, $, $$, icon, avatar, count, plural, ago, since, size, liveCard, emptyState, spinner, toast, el, richText, confirmBox } from '../ui.js';
import { go, requireUser, here } from '../app.js';
import { LivePlayer } from '../live-player.js';
import { subscribeButton } from './feeds.js';
import { shareBox } from './watch.js';

const set = (n, h) => { n.innerHTML = String(h); };
const LIMITS = html`<div class="notice"><b>Good to know about live streams</b><ul>
  <li>Viewers can rewind to the start while you're live. When the stream ends it stays watchable as a replay for 30 days, then it's gone. Live chat isn't kept.</li>
  <li>Best in Chrome, Edge and Firefox. iPhone viewers can watch stored videos. For live streams on iPhone, it depends on the video format the broadcaster's browser records in.</li>
  <li>Live video goes through the FastFlare VM, so its upload speed limits how many people can watch at once.</li></ul></div>`;
const clock = (t) => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

// ---------------------------------------------------------------------------------------------
export async function directory(ctx) {
  ctx.title('Live');
  set(ctx.app, html`<div class="page-title">${icon('live')}<h1 class="grow">Live now</h1>${state.user ? html`<a class="btn live" href="/golive">${icon('live')} Go live</a>` : ''}</div>${spinner()}`);
  const load = async () => {
    const { streams } = await get('/api/live');
    if (!ctx.alive()) return;
    set(ctx.app, html`<div class="page-title">${icon('live')}<h1 class="grow">Live now</h1>${state.user ? html`<a class="btn live" href="/golive">${icon('live')} Go live</a>` : ''}</div>
      ${streams.length ? html`<div class="grid">${streams.map(liveCard)}</div>` : emptyState('live', 'Nobody is live right now', 'Start a stream from your camera or screen. It\'s free.', state.user ? html`<a class="btn live" href="/golive">Go live</a>` : html`<a class="btn primary" href="/login">Sign in to go live</a>`)}`);
  };
  await load();
  const t = setInterval(load, 20000);
  ctx.onLeave(() => clearInterval(t));
}

// ---------------------------------------------------------------------------------------------
// Watching a live stream (rewindable) or its replay
// ---------------------------------------------------------------------------------------------
export async function watchLive(ctx) {
  const id = ctx.params[0];
  set(ctx.app, spinner());
  const { stream: s } = await get('/api/streams/' + id);
  if (!ctx.alive()) return;
  ctx.title(s.title);
  const isLive = s.status === 'live';
  set(ctx.app, html`<div class="live-layout">
    <div>
      <div class="player-box" id="pbox"><video id="lv" playsinline></video><div class="overlay" id="ov"><div class="spinner"></div></div></div>
      <div class="row" style="margin-top:10px">
        <button class="icon-btn" id="pp">${icon('pause')}</button>
        <input type="range" id="seek" min="0" max="0" step="0.1" value="0" class="grow" aria-label="Seek">
        <span class="muted small" id="tm" style="white-space:nowrap">0:00</span>
        <button class="btn sm ${isLive ? 'live' : ''}" id="edge" title="Jump to live">${isLive ? 'LIVE' : 'REPLAY'}</button>
        <button class="icon-btn" id="mute">${icon('vol')}</button>
        <input type="range" id="vol" min="0" max="1" step="0.05" value="1" style="width:80px" class="hide-sm">
        <button class="icon-btn" id="fs" title="Full screen">${icon('full')}</button>
      </div>
      <h1 style="font-size:20px;margin:10px 0" id="ltitle">${s.title}</h1>
      <div class="owner-bar">
        <div class="who"><a href="/@${s.channel.handle}">${avatar(s.channel, 'md')}</a><div><a href="/@${s.channel.handle}"><b>${s.channel.name}</b></a><span class="muted small" id="subn">${plural(s.channel.subscribers, 'subscriber')}</span></div>
          ${s.mine ? (isLive ? html`<a class="btn" href="/golive">Stream controls</a>` : '') : html`<button class="btn ${s.subscribed ? '' : 'white'}" id="sub" style="margin-left:12px">${s.subscribed ? 'Subscribed' : 'Subscribe'}</button>`}</div>
        <div class="acts"><button class="btn ${s.liked ? 'active on' : ''}" id="like">${icon('like')} <span>${count(s.likes)}</span></button><button class="btn" id="share">${icon('share')} Share</button></div>
      </div>
      <div class="desc open"><b id="dhead">${isLive ? html`<span id="vc">${plural(s.viewers, 'watching')}</span> now · Started ${ago(s.startedAt)}` : html`Streamed ${ago(s.startedAt)} · peak ${plural(s.peakViewers, 'viewer')}`}</b> <span class="muted">· ${s.category}</span>
        <div class="body pre" id="ldesc">${s.description ? richText(s.description) : html`<span class="muted">No description.</span>`}</div></div>
      <div style="margin-top:16px">${LIMITS}</div>
    </div>
    ${chatPanel(s)}
  </div>`);
  const vid = $('#lv'), ov = $('#ov');
  const showMsg = (h) => { ov.className = 'overlay'; set(ov, h); };
  const toReplay = () => {
    const e = $('#edge'); if (!e) return;
    e.classList.remove('live'); e.textContent = 'REPLAY'; e.title = 'This stream has ended; you are watching the replay';
    const d = $('#dhead'); if (d) set(d, html`Streamed ${ago(s.startedAt)} · this is a replay`);
    const i = $('#chati'); if (i) { i.disabled = true; i.placeholder = 'The stream has ended'; }
  };
  if (!isLive) toReplay();
  let player = null;
  if (!s.replay) {
    showMsg(html`<div><h2>This replay has expired</h2><p class="muted">Live recordings are kept for 30 days.</p><a class="btn" href="/@${s.channel.handle}" style="pointer-events:auto">Visit ${s.channel.name}</a></div>`);
  } else {
    player = new LivePlayer(vid, s.id, {
      source: s.ff, // FastFlare Data: play straight from FastFlare Live CDN
      onStatus: (t) => { if (t) showMsg(html`<div>${t}</div>`); else ov.className = 'overlay hidden'; },
      onEnded: () => toReplay(),
      onNeedClick: (need) => {
        if (!need) return;
        showMsg(html`<div class="tap">${icon('mute')} Tap to unmute</div>`);
        $('.tap', ov).onclick = () => { vid.muted = false; ov.className = 'overlay hidden'; syncMute(); };
        syncMute();
      },
    });
    player.start().catch((e) => showMsg(html`<div><b>Can't play this stream</b><div class="muted small">${e.message}</div></div>`));
  }
  const syncMute = () => set($('#mute'), icon(vid.muted || vid.volume === 0 ? 'mute' : 'vol'));
  $('#edge').onclick = () => { if (player && !player.ended) player.goLive(); };
  $('#pp').onclick = () => { if (!player) return; if (vid.paused) { player.userPaused = false; vid.play().catch(() => {}); } else { player.userPaused = true; vid.pause(); } };
  vid.onplay = () => set($('#pp'), icon('pause')); vid.onpause = () => set($('#pp'), icon('play'));
  $('#mute').onclick = () => { vid.muted = !vid.muted; syncMute(); };
  $('#vol').oninput = (e) => { vid.volume = Number(e.target.value); vid.muted = false; syncMute(); };
  $('#fs').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('#pbox').requestFullscreen().catch(() => {}));
  const seek = $('#seek'); let dragging = false;
  seek.oninput = () => { dragging = true; $('#tm').textContent = `${clock(+seek.value)} / ${clock(player ? player.length() : 0)}`; };
  seek.onchange = () => { dragging = false; if (player && player.info) player.seek(+seek.value); };
  const ui = setInterval(() => {
    if (!player || !player.info || player.stopped) return;
    const len = player.length();
    seek.max = String(len);
    if (!dragging) { seek.value = String(vid.currentTime); $('#tm').textContent = `${clock(vid.currentTime)} / ${clock(len)}`; }
    if (!player.ended) $('#edge').classList.toggle('live', player.atEdge());
  }, 250);
  const keys = (e) => {
    if (!player || e.target.closest('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (k === 'k' || k === ' ') { e.preventDefault(); $('#pp').click(); }
    else if (k === 'j' || k === 'arrowleft') player.seek(vid.currentTime - (k === 'j' ? 10 : 5));
    else if (k === 'l' || k === 'arrowright') player.seek(vid.currentTime + (k === 'l' ? 10 : 5));
    else if (k === 'm') $('#mute').click();
    else if (k === 'f') $('#fs').click();
  };
  document.addEventListener('keydown', keys);
  if (!s.mine) subscribeButton($('#sub'), { ...s.channel, subscribed: s.subscribed }, (n) => set($('#subn'), plural(n, 'subscriber')));
  $('#like').onclick = async () => {
    if (!requireUser('like streams')) return;
    const r = await post(`/api/streams/${s.id}/like`, { on: !s.liked });
    s.liked = r.liked; $('#like').classList.toggle('on', r.liked); $('#like span').textContent = count(r.likes);
  };
  $('#share').onclick = () => shareBox(appUrl(`/live/${s.id}`));
  const es = bindChat(s, {
    viewers: (n) => { const vc = $('#vc'); if (vc) vc.textContent = plural(n, 'watching'); },
    likes: (n) => { $('#like span').textContent = count(n); },
    meta: (m) => { $('#ltitle').textContent = m.title; set($('#ldesc'), m.description ? richText(m.description) : ''); },
    ended: () => toReplay(),
  });
  ctx.onLeave(() => { clearInterval(ui); document.removeEventListener('keydown', keys); es.close(); if (player) player.stop(); });
}

function chatPanel(s) {
  return html`<aside class="chat"><div class="chead">${icon('comment')} Live chat <span class="grow"></span><span class="muted small" id="cvc"></span></div>
    <div class="msgs" id="msgs"><div class="muted small center" style="margin:auto">Chat messages appear here. Live chat isn't saved with the replay.</div></div>
    ${state.user ? html`<form id="chatf"><input id="chati" maxlength="300" placeholder="Say something…" autocomplete="off" ${s.status !== 'live' ? 'disabled' : ''}><button class="icon-btn" title="Send">${icon('send')}</button></form>`
    : html`<div style="padding:12px" class="muted small center"><a class="link" href="/login?next=${encodeURIComponent(here())}">Sign in</a> to chat.</div>`}</aside>`;
}
function bindChat(s, on) {
  const box = $('#msgs');
  let first = true;
  const add = (m) => {
    if (first) { box.innerHTML = ''; first = false; }
    const stick = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const canRm = state.user && (state.user.id === m.user.id || state.user.id === s.channel.id);
    box.append(el(html`<div class="msg ${m.owner ? 'owner' : ''}" data-m="${m.id}">${avatar(m.user, 'sm')}<div class="grow"><span class="who">${m.user.name}</span>${m.text}</div>${canRm ? html`<button class="rm" title="Remove">${icon('close')}</button>` : ''}</div>`));
    while (box.children.length > 300) box.firstElementChild.remove();
    if (stick) box.scrollTop = box.scrollHeight;
  };
  box.onclick = async (e) => {
    const b = e.target.closest('.rm'); if (!b) return;
    const id = b.closest('[data-m]').dataset.m;
    try { await del(`/api/streams/${s.id}/chat/${id}`); b.closest('[data-m]').remove(); } catch (er) { toast(er.message, true); }
  };
  const endedUi = () => { const i = $('#chati'); if (i) { i.disabled = true; i.placeholder = 'The stream has ended'; } on.ended && on.ended(); };
  const viewers = (n) => { $('#cvc').textContent = plural(n, 'viewer'); on.viewers && on.viewers(n); };
  const f = $('#chatf');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const i = $('#chati'), text = i.value.trim(); if (!text) return;
    i.value = '';
    try { await post(`/api/streams/${s.id}/chat`, { text }); } catch (er) { toast(er.message, true); i.value = text; }
  };
  // FastFlare Data: chat arrives by long-polling the chat list (see backends/fastflare-data.js).
  if (BACKEND === 'fastflare-data') {
    let ev = null, closed = false;
    import('../backends/fastflare-data.js').then(({ openStreamEvents }) => {
      if (closed) return;
      ev = openStreamEvents({ id: s.id, owner: s.channel.id, status: s.status, ff: s.ff }, {
        history: (ms) => ms.forEach(add), chat: add, viewers, likes: (n) => on.likes && on.likes(n), ended: endedUi,
      });
    });
    return { close() { closed = true; if (ev) ev.close(); } };
  }
  const es = new EventSource(apiUrl(`/api/streams/${s.id}/events`) + (s.pub ? `?pub=${encodeURIComponent(s.pub)}` : ''));
  es.addEventListener('history', (e) => JSON.parse(e.data).forEach(add));
  es.addEventListener('chat', (e) => add(JSON.parse(e.data)));
  es.addEventListener('chat-remove', (e) => { const n = $(`[data-m="${JSON.parse(e.data).id}"]`, box); if (n) n.remove(); });
  es.addEventListener('viewers', (e) => viewers(JSON.parse(e.data).viewers));
  es.addEventListener('likes', (e) => on.likes && on.likes(JSON.parse(e.data).likes));
  es.addEventListener('meta', (e) => on.meta && on.meta(JSON.parse(e.data)));
  es.addEventListener('ended', () => { es.close(); endedUi(); });
  return es;
}

// ---------------------------------------------------------------------------------------------
// Going live (the broadcaster's page)
// ---------------------------------------------------------------------------------------------
// H.264 MP4 plays on the most devices (iPhone included); WebM is the fallback.
const TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];
function pickType() {
  if (!window.MediaRecorder) return null;
  for (const t of TYPES) if (MediaRecorder.isTypeSupported(t)) return t;
  return '';
}
const QUALITY = { '480': [854, 480, 1200000], '720': [1280, 720, 2500000], '1080': [1920, 1080, 4500000] };

export async function goLive(ctx) {
  ctx.title('Go live');
  if (ctx.needLogin(ctx, 'go live')) return;
  const type = pickType();
  set(ctx.app, html`
  <div class="page-title">${icon('live')}<h1 class="grow">Go live</h1><span class="badge" id="badge">OFFLINE</span></div>
  <div class="studio-live">
    <div>
      <div class="player-box"><video id="pv" muted playsinline autoplay></video><div class="overlay" id="pov"><div class="muted">Choose a camera or your screen to start the preview.</div></div></div>
      <div class="levels"><div id="lvl"></div></div>
      <div class="stat-row" id="stats">
        <div class="stat"><b id="s-time">0:00</b><span>Live for</span></div>
        <div class="stat"><b id="s-view">0</b><span>Watching now</span></div>
        <div class="stat"><b id="s-like">0</b><span>Likes</span></div>
        <div class="stat"><b id="s-sent">0 KB</b><span>Sent to FastFlare</span></div>
        <div class="stat"><b id="s-q">0</b><span>Pieces waiting</span></div>
      </div>
      <div class="form-msg" id="gmsg"></div>
      ${LIMITS}
    </div>
    <div>
      <div class="card" id="setup">
        <div class="src-btns"><button class="btn" id="src-cam">${icon('camera')} Camera</button><button class="btn" id="src-scr">${icon('screen')} Share screen</button></div>
        <label class="field"><span>Camera</span><select id="cam-dev"></select></label>
        <label class="field"><span>Microphone</span><select id="mic-dev"></select></label>
        <label class="row small" style="margin-bottom:14px"><input type="checkbox" id="mic-on" checked> Include my microphone when sharing the screen</label>
        <label class="field"><span>Quality</span><select id="q"><option value="480">480p (slow connections)</option><option value="720" selected>720p (recommended)</option><option value="1080">1080p (fast upload needed)</option></select></label>
        <label class="field"><span>Title</span><input id="ttl" maxlength="100" placeholder="What are you streaming?"></label>
        <label class="field"><span>Description</span><textarea id="dsc" maxlength="2000"></textarea></label>
        <label class="field"><span>Category</span><select id="cat">${state.categories.map((c) => html`<option ${c === 'Gaming' ? 'selected' : ''}>${c}</option>`)}</select></label>
        <button class="btn live" id="go" style="width:100%" disabled>${icon('live')} Go live</button>
        <button class="btn danger hidden" id="end" style="width:100%">End stream</button>
        <div class="hidden" id="links" style="margin-top:14px"><label class="field"><span>Share this link</span><div class="row"><input readonly id="lnk"><button class="btn" id="lcopy">Copy</button></div></label></div>
        <p class="muted small">${type === null ? 'This browser cannot record video. Use Chrome, Edge or Firefox.' : `Recording format: ${(type || 'browser default').split(';')[0]}${/webm/.test(type) ? ' (iPhone viewers won\'t be able to watch this format; use Safari to broadcast MP4).' : ''}`}</p>
      </div>
      <div style="margin-top:20px">${html`<aside class="chat" style="height:440px;position:static"><div class="chead">${icon('comment')} Live chat <span class="grow"></span><span class="muted small" id="cvc"></span></div><div class="msgs" id="msgs"><div class="muted small center" style="margin:auto">Chat opens when you go live.</div></div><form id="chatf"><input id="chati" maxlength="300" placeholder="Chat as the broadcaster…" disabled><button class="icon-btn">${icon('send')}</button></form></aside>`}</div>
    </div>
  </div>`);

  let media = null, mixCtx = null, rec = null, L = null, es = null, meterRaf = 0;
  const msg = (t, bad) => { const m = $('#gmsg'); m.textContent = t || ''; m.className = 'form-msg ' + (bad ? 'err' : 'ok'); };

  async function listDevices() {
    try {
      const ds = await navigator.mediaDevices.enumerateDevices();
      const opt = (k, label) => ds.filter((d) => d.kind === k).map((d, i) => html`<option value="${d.deviceId}">${d.label || label + ' ' + (i + 1)}</option>`);
      const c = $('#cam-dev').value, m = $('#mic-dev').value;
      set($('#cam-dev'), opt('videoinput', 'Camera')); set($('#mic-dev'), opt('audioinput', 'Microphone'));
      if (c) $('#cam-dev').value = c; if (m) $('#mic-dev').value = m;
    } catch {}
  }
  listDevices();

  function stopMedia() {
    if (media) media.getTracks().forEach((t) => t.stop());
    if (media && media._parts) media._parts.forEach((p) => p.getTracks().forEach((t) => t.stop()));
    if (mixCtx) { mixCtx.close().catch(() => {}); mixCtx = null; }
    cancelAnimationFrame(meterRaf);
    media = null;
  }
  function meter(stream) {
    cancelAnimationFrame(meterRaf);
    const tr = stream.getAudioTracks()[0]; if (!tr) { $('#lvl').style.width = '0'; return; }
    const ac = mixCtx || (mixCtx = new AudioContext());
    const an = ac.createAnalyser(); an.fftSize = 512;
    ac.createMediaStreamSource(new MediaStream([tr])).connect(an);
    const buf = new Uint8Array(an.fftSize);
    const loop = () => { an.getByteTimeDomainData(buf); let p = 0; for (const x of buf) p = Math.max(p, Math.abs(x - 128)); $('#lvl').style.width = Math.min(100, p / 1.28 * 1.5) + '%'; meterRaf = requestAnimationFrame(loop); };
    loop();
  }
  async function useSource(kind) {
    if (L) return;
    const [w, h] = QUALITY[$('#q').value];
    let newMix = null;
    try {
      let stream;
      if (kind === 'cam') {
        const cam = $('#cam-dev').value, mic = $('#mic-dev').value;
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 }, ...(cam ? { deviceId: { exact: cam } } : {}) },
          audio: { echoCancellation: true, noiseSuppression: true, ...(mic ? { deviceId: { exact: mic } } : {}) },
        });
      } else {
        if (!navigator.mediaDevices.getDisplayMedia) throw Object.assign(new Error('This browser can\'t share its screen. Use Chrome, Edge or Firefox on a computer.'), { name: 'x' });
        const scr = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 }, width: { ideal: w }, height: { ideal: h } }, audio: true });
        let micStream = null;
        if ($('#mic-on').checked) { try { const mic = $('#mic-dev').value; micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, ...(mic ? { deviceId: { exact: mic } } : {}) } }); } catch {} }
        const audios = [...scr.getAudioTracks(), ...(micStream ? micStream.getAudioTracks() : [])];
        let audioTrack = audios[0] || null;
        if (audios.length > 1) {
          // Mix screen sound and microphone into one track.
          newMix = new AudioContext();
          const dest = newMix.createMediaStreamDestination();
          audios.forEach((t) => newMix.createMediaStreamSource(new MediaStream([t])).connect(dest));
          audioTrack = dest.stream.getAudioTracks()[0];
        }
        stream = new MediaStream([scr.getVideoTracks()[0], ...(audioTrack ? [audioTrack] : [])]);
        stream._parts = [scr, ...(micStream ? [micStream] : [])];
      }
      stopMedia();
      mixCtx = newMix;
      media = stream;
      $('#pv').srcObject = stream;
      $('#pov').className = 'overlay hidden';
      $('#go').disabled = type === null;
      msg(stream.getAudioTracks().length ? 'Ready. Add a title and press Go live.' : 'Ready (no sound). Add a title and press Go live.');
      stream.getVideoTracks()[0].onended = () => { if (L) stopLive('Screen sharing stopped, so the stream ended.'); };
      meter(stream);
      listDevices();
    } catch (e) {
      if (newMix) newMix.close().catch(() => {});
      msg(e.name === 'NotAllowedError' ? 'Permission was refused. Allow access and try again.' : e.message || 'That source isn\'t available on this device.', true);
    }
  }
  $('#src-cam').onclick = () => useSource('cam');
  $('#src-scr').onclick = () => useSource('scr');

  $('#go').onclick = async () => {
    const title = $('#ttl').value.trim();
    if (!title) { msg('Give your stream a title first.', true); $('#ttl').focus(); return; }
    if (!media) return;
    $('#go').disabled = true; msg('Starting…');
    let r;
    try { r = await post('/api/streams', { title, description: $('#dsc').value, category: $('#cat').value }); }
    catch (e) { $('#go').disabled = false; msg(e.message, true); return; }
    const [, , bps] = QUALITY[$('#q').value];
    const opts = { videoBitsPerSecond: bps, audioBitsPerSecond: 128000, videoKeyFrameIntervalDuration: 1000 };
    if (type) opts.mimeType = type;
    try { rec = new MediaRecorder(media, opts); } catch { delete opts.videoKeyFrameIntervalDuration; rec = new MediaRecorder(media, opts); }
    L = { ...r.publish, sid: r.stream.id, ownerKey: r.ownerKey, seq: 0, queue: [], sending: false, bytes: 0, start: Date.now() };
    rec.ondataavailable = (e) => { if (L && e.data && e.data.size) { L.queue.push(e.data); pump(); } };
    rec.onerror = () => stopLive('Recording stopped unexpectedly.');
    rec.start(1000);
    $('#badge').className = 'badge live'; $('#badge').textContent = 'LIVE';
    $('#go').classList.add('hidden'); $('#end').classList.remove('hidden');
    $('#src-cam').disabled = $('#src-scr').disabled = $('#q').disabled = true;
    $('#links').classList.remove('hidden'); $('#lnk').value = appUrl(`/live/${L.sid}`);
    msg('You are live! Share the link with your viewers.');
    $('#chati').disabled = false;
    es = bindChat({ id: L.sid, channel: { id: state.user.id }, status: 'live', pub: L.ownerKey, ff: { api: L.api, id: L.id, key: L.key } }, {
      viewers: (n) => { $('#s-view').textContent = count(n); },
      likes: (n) => { $('#s-like').textContent = count(n); },
    });
    L.beat = setInterval(beat, 10000);
    L.tick = setInterval(stats, 1000);
  };
  // Pieces go one at a time, in order, straight to FastFlare (it rejects gaps).
  function pump() {
    if (!L || L.sending || !L.queue.length) return;
    L.sending = true;
    const blob = L.queue.shift(), cur = L;
    let tries = 0;
    const attempt = () => {
      fetch(`${cur.api}/cdn/live/${cur.id}/${cur.seq}`, { method: 'PUT', headers: { 'X-FF-Publish': cur.token, 'X-FF-Key': cur.key, 'Content-Type': rec.mimeType || blob.type || 'video/webm' }, body: blob })
        .then(async (res) => {
          if (L !== cur) return;
          if (!res.ok) { const j = await res.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'upload_failed'), { status: res.status }); }
          cur.seq++; cur.bytes += blob.size; cur.sending = false;
          pump();
        }).catch((e) => {
          if (L !== cur) return;
          if (e.status === 409 || e.status === 403 || e.status === 404 || ++tries > 5) { stopLive('The connection to FastFlare was lost, so the stream ended.'); return; }
          setTimeout(attempt, 600 * tries);
        });
    };
    attempt();
  }
  async function beat() {
    if (!L) return;
    try { const r = await post(`/api/streams/${L.sid}/beat`); if (r.ended) stopLive('The stream was ended.'); else { $('#s-view').textContent = count(r.viewers); $('#s-like').textContent = count(r.likes); } } catch {}
  }
  function stats() {
    if (!L) return;
    $('#s-time').textContent = since(L.start);
    $('#s-sent').textContent = size(L.bytes);
    $('#s-q').textContent = L.queue.length;
    $('#s-q').parentElement.style.background = L.queue.length > 5 ? '#4a1820' : '';
    if (L.queue.length > 5) msg('Your upload is falling behind, so viewers will lag. Try a lower quality next time.', true);
    else if (L.queue.length <= 1 && $('#gmsg').classList.contains('err')) msg('You are live!');
  }
  function stopLive(text) {
    const cur = L;
    L = null;
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch {}
    if (cur) {
      clearInterval(cur.beat); clearInterval(cur.tick);
      // keepalive lets the server-mode request finish even if the page is closing.
      if (BACKEND === 'fastflare-data') post(`/api/streams/${cur.sid}/end`).catch(() => {});
      else fetch(apiUrl(`/api/streams/${cur.sid}/end`), { method: 'POST', headers: authHeaders(), keepalive: true }).catch(() => {});
      fetch(`${cur.api}/cdn/live/${cur.id}/end`, { method: 'POST', headers: { 'X-FF-Publish': cur.token }, keepalive: true }).catch(() => {});
    }
    if (es) { es.close(); es = null; }
    if (!ctx.alive()) return;
    $('#badge').className = 'badge'; $('#badge').textContent = 'ENDED';
    $('#end').classList.add('hidden'); $('#go').classList.remove('hidden'); $('#go').disabled = !media;
    $('#src-cam').disabled = $('#src-scr').disabled = $('#q').disabled = false;
    $('#chati').disabled = true;
    msg(text || 'Your stream has ended. Its replay stays watchable at the same link for 30 days.', !!text);
  }
  $('#end').onclick = async () => { if (await confirmBox('End your stream?', 'Viewers will see that the stream has ended.', 'End stream')) stopLive(); };
  $('#lcopy').onclick = () => navigator.clipboard.writeText($('#lnk').value).then(() => toast('Link copied'));
  const unload = (e) => { if (L) { e.preventDefault(); e.returnValue = ''; } };
  const hide = () => { if (L) stopLive(); };
  window.addEventListener('beforeunload', unload);
  window.addEventListener('pagehide', hide);
  ctx.onLeave(() => { window.removeEventListener('beforeunload', unload); window.removeEventListener('pagehide', hide); if (L) { stopLive(); toast('You left the Go live page, so your stream ended.'); } stopMedia(); });
  void patch; void go; void $$;
}
