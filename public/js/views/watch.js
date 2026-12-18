import { state, get, post, del, appUrl } from '../api.js';
import { html, $, $$, icon, avatar, count, plural, ago, date, relatedItem, spinner, toast, modal, copy, richText, dur, confirmBox } from '../ui.js';
import { go, requireUser, here } from '../app.js';
import { subscribeButton, newPlaylist } from './feeds.js';

const set = (n, h) => { n.innerHTML = String(h); };

export async function watch(ctx) {
  const id = ctx.params[0], listId = ctx.query.get('list');
  set(ctx.app, spinner());
  const [{ video: v }, rel, pl] = await Promise.all([
    get('/api/videos/' + id), get(`/api/videos/${id}/related`).catch(() => ({ videos: [] })),
    listId ? get('/api/playlists/' + listId).catch(() => null) : null,
  ]);
  if (!ctx.alive()) return;
  if (v.kind === 'zap' && !listId) return go('/zaps/' + v.id, { replace: true });
  ctx.title(v.title);
  const theater = localStorage.getItem('cw-theater') === '1';
  set(ctx.app, html`
  <div class="watch ${theater ? 'theater' : ''}" id="watch">
    <div class="main">
      <div class="player-box" id="pbox"><video id="vid" controls playsinline preload="metadata" ${v.thumb ? html`poster="${v.thumb}"` : ''} src="${v.src}"></video>
        <div class="overlay hidden" id="ov"></div></div>
      <h1>${v.title}</h1>
      <div class="owner-bar">
        <div class="who"><a href="/@${v.channel.handle}">${avatar(v.channel, 'md')}</a><div><a href="/@${v.channel.handle}"><b>${v.channel.name}</b></a><span class="muted small" id="subn">${plural(v.channel.subscribers, 'subscriber')}</span></div>
          ${v.mine ? html`<a class="btn" href="/studio">${icon('edit')} Edit</a>` : html`<button class="btn ${v.subscribed ? '' : 'white'}" id="sub" style="margin-left:12px">${v.subscribed ? 'Subscribed' : 'Subscribe'}</button>`}</div>
        <div class="acts">
          <div class="pill-group"><button class="btn ${v.myReaction === 1 ? 'active' : ''}" id="like" title="I like this">${icon('like')} <span>${count(v.likes)}</span></button><button class="btn ${v.myReaction === -1 ? 'active' : ''}" id="dislike" title="I dislike this">${icon('dislike')}</button></div>
          <button class="btn" id="share">${icon('share')} Share</button>
          <button class="btn" id="save">${icon('playlist')} Save</button>
          <button class="btn" id="later" title="Watch later">${icon(v.watchLater ? 'check' : 'later')}</button>
          <button class="btn hide-sm" id="theater" title="Theater mode (t)">${icon('theater')}</button>
          <button class="btn" id="keyinfo" title="How this video is stored">${icon('key')}</button>
        </div>
      </div>
      <div class="desc" id="desc"><b><span id="views">${plural(v.views, 'view')}</span> · ${ago(v.createdAt)}</b> <span class="muted">· ${v.category}${v.visibility !== 'public' ? ' · ' + v.visibility : ''}</span>
        <div class="body pre">${v.description ? richText(v.description, true) : html`<span class="muted">No description.</span>`}</div>
        ${v.tags.length ? html`<div class="tags" style="margin-top:8px">${v.tags.map((t) => html`<a href="/search?q=${encodeURIComponent(t)}">#${t}</a>`)}</div>` : ''}
        <div class="muted small" style="margin-top:6px" id="more-desc">Show more</div></div>
      <div class="comments" id="comments"></div>
    </div>
    <aside class="related">
      ${pl ? html`<div class="card" style="padding:12px;margin-bottom:14px"><b>${pl.playlist.title}</b><div class="muted small" style="margin-bottom:8px">${pl.playlist.owner.name} · ${pl.videos.findIndex((x) => x.id === v.id) + 1}/${pl.videos.length}</div>
        <div style="max-height:360px;overflow:auto">${pl.videos.map((x) => html`<a href="/watch/${x.id}?list=${listId}" class="row" style="padding:6px;border-radius:8px;${x.id === v.id ? 'background:var(--bg3)' : ''}"><span class="thumb" style="width:100px;flex:none;border-radius:6px">${x.thumb ? html`<img src="${x.thumb}" alt="">` : ''}</span><span class="clamp2 small">${x.title}</span></a>`)}</div></div>` : ''}
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><b>Up next</b><label class="row small muted">Autoplay <input type="checkbox" id="autoplay" ${localStorage.getItem('cw-autoplay') !== '0' ? 'checked' : ''}></label></div>
      ${rel.videos.map(relatedItem)}
    </aside>
  </div>`);

  const vid = $('#vid'), ov = $('#ov');
  // ---- Player behaviour ----
  if (v.resumeAt && v.duration && v.resumeAt < v.duration - 10 && v.resumeAt > 5) vid.currentTime = v.resumeAt;
  else { const t = parseFloat(location.hash.replace(/^#t=/, '')) || parseFloat(ctx.query.get('t')); if (t) vid.currentTime = t; }
  vid.volume = Number(localStorage.getItem('cw-vol') || 1);
  vid.onvolumechange = () => localStorage.setItem('cw-vol', vid.volume);
  vid.play().catch(() => {
    vid.muted = true; vid.play().then(() => {
      ov.className = 'overlay'; set(ov, html`<div class="tap">${icon('mute')} Tap to unmute</div>`);
      $('.tap', ov).onclick = () => { vid.muted = false; ov.className = 'overlay hidden'; };
    }).catch(() => {});
  });
  vid.onerror = () => { ov.className = 'overlay'; set(ov, html`<div><b>This video can't be played.</b><div class="muted small">FastFlare may be unreachable, or your browser may not support its format (MP4 with H.264 plays everywhere).</div></div>`); };

  let watched = 0, last = 0, counted = false;
  vid.ontimeupdate = () => {
    const t = vid.currentTime;
    if (t > last && t - last < 2) watched += t - last;
    last = t;
    if (!counted && (watched >= 10 || (v.duration && watched >= v.duration * 0.5))) {
      counted = true;
      post(`/api/videos/${v.id}/view`).then((r) => { const n = $('#views'); if (n) n.textContent = plural(r.views, 'view'); }).catch(() => {});
    }
  };
  const saveProgress = () => { if (state.user && vid.currentTime > 0) post(`/api/videos/${v.id}/progress`, { position: vid.ended ? 0 : vid.currentTime }).catch(() => {}); };
  const timer = setInterval(() => { if (!vid.paused) saveProgress(); }, 10000);
  vid.onpause = saveProgress;
  vid.onended = () => {
    saveProgress();
    let next = null;
    if (pl) { const i = pl.videos.findIndex((x) => x.id === v.id); if (i >= 0 && pl.videos[i + 1]) next = `/watch/${pl.videos[i + 1].id}?list=${listId}`; }
    else if ($('#autoplay').checked && rel.videos[0]) next = `/watch/${rel.videos[0].id}`;
    if (!next) return;
    ov.className = 'overlay click'; let n = 5;
    const tick = () => set(ov, html`<div><div class="muted">Up next in ${n}</div><div class="row" style="margin-top:10px;justify-content:center"><button class="btn" id="cn">Cancel</button><button class="btn white" id="gn">Play now</button></div></div>`);
    tick();
    const iv = setInterval(() => { n--; if (n <= 0) { clearInterval(iv); go(next); } else { tick(); bind(); } }, 1000);
    const bind = () => { $('#cn').onclick = () => { clearInterval(iv); ov.className = 'overlay hidden'; }; $('#gn').onclick = () => { clearInterval(iv); go(next); }; };
    bind();
    ctx.onLeave(() => clearInterval(iv));
  };
  $('#autoplay').onchange = (e) => localStorage.setItem('cw-autoplay', e.target.checked ? '1' : '0');
  const keys = (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    const k = e.key.toLowerCase();
    if (k === 'k' || (k === ' ' && e.target === document.body)) { e.preventDefault(); vid.paused ? vid.play() : vid.pause(); }
    else if (k === 'j') vid.currentTime = Math.max(0, vid.currentTime - 10);
    else if (k === 'l') vid.currentTime = Math.min(vid.duration || 1e9, vid.currentTime + 10);
    else if (k === 'arrowleft' && e.target === document.body) vid.currentTime -= 5;
    else if (k === 'arrowright' && e.target === document.body) vid.currentTime += 5;
    else if (k === 'm') vid.muted = !vid.muted;
    else if (k === 'f') { document.fullscreenElement ? document.exitFullscreen() : $('#pbox').requestFullscreen().catch(() => {}); }
    else if (k === 't') $('#theater').click();
    else if (/^[0-9]$/.test(k) && vid.duration) vid.currentTime = vid.duration * Number(k) / 10;
  };
  document.addEventListener('keydown', keys);
  ctx.onLeave(() => { document.removeEventListener('keydown', keys); clearInterval(timer); saveProgress(); vid.pause(); vid.removeAttribute('src'); vid.load(); });

  // ---- Actions ----
  if (!v.mine) subscribeButton($('#sub'), { ...v.channel, subscribed: v.subscribed }, (n) => set($('#subn'), plural(n, 'subscriber')));
  const react = async (val) => {
    if (!requireUser('rate videos')) return;
    const value = v.myReaction === val ? 0 : val;
    try {
      const r = await post(`/api/videos/${v.id}/react`, { value });
      v.myReaction = r.myReaction;
      $('#like').classList.toggle('active', r.myReaction === 1); $('#dislike').classList.toggle('active', r.myReaction === -1);
      $('#like span').textContent = count(r.likes);
      if (value === 1) toast('Added to Liked videos');
    } catch (e) { toast(e.message, true); }
  };
  $('#like').onclick = () => react(1);
  $('#dislike').onclick = () => react(-1);
  $('#share').onclick = () => shareBox(appUrl(`/watch/${v.id}`), vid);
  $('#later').onclick = async () => {
    if (!requireUser('save videos')) return;
    const r = await post(`/api/videos/${v.id}/watch-later`, { on: !v.watchLater });
    v.watchLater = r.on; set($('#later'), icon(r.on ? 'check' : 'later'));
    toast(r.on ? 'Saved to Watch later' : 'Removed from Watch later');
  };
  $('#save').onclick = () => { if (requireUser('save videos')) saveBox(v.id); };
  $('#theater').onclick = () => { const on = $('#watch').classList.toggle('theater'); localStorage.setItem('cw-theater', on ? '1' : '0'); };
  $('#keyinfo').onclick = () => keyBox(v.id);
  const desc = $('#desc');
  desc.onclick = (e) => {
    const s = e.target.closest('[data-seek]');
    if (s) { e.preventDefault(); vid.currentTime = Number(s.dataset.seek); vid.play(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (e.target.closest('a')) return;
    if (!desc.classList.contains('open')) { desc.classList.add('open'); $('#more-desc').textContent = 'Show less'; }
    else if (e.target.id === 'more-desc') { desc.classList.remove('open'); $('#more-desc').textContent = 'Show more'; }
  };
  comments($('#comments'), v, { onSeek: (t) => { vid.currentTime = t; vid.play(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
}

export function shareBox(url, vid) {
  const m = modal(html`<h2>Share</h2><div class="row"><input readonly value="${url}" id="surl"><button class="btn primary" id="scopy">Copy</button></div>
    ${vid ? html`<label class="row small muted" style="margin-top:12px"><input type="checkbox" id="sat"> Start at ${dur(vid.currentTime)}</label>` : ''}
    <div class="actions">${navigator.share ? html`<button class="btn" id="snative">${icon('share')} More options</button>` : ''}<button class="btn ghost" data-close>Close</button></div>`);
  const val = () => ($('#sat', m.box) && $('#sat', m.box).checked ? `${url}${url.includes('?') ? '&' : '?'}t=${Math.floor(vid.currentTime)}` : url);
  if ($('#sat', m.box)) $('#sat', m.box).onchange = () => { $('#surl', m.box).value = val(); };
  $('#scopy', m.box).onclick = () => copy(val());
  if ($('#snative', m.box)) $('#snative', m.box).onclick = () => navigator.share({ url: val() }).catch(() => {});
}

async function saveBox(videoId) {
  const m = modal(html`<h2>Save to…</h2><div id="pls">${spinner()}</div><div class="actions"><button class="btn" id="npl">${icon('add')} New playlist</button><button class="btn ghost" data-close>Done</button></div>`);
  const load = async () => {
    const { playlists } = await get('/api/me/playlists?video=' + videoId);
    set($('#pls', m.box), playlists.length ? playlists.map((p) => html`<label class="row" style="padding:8px 0"><input type="checkbox" data-pl="${p.id}" ${p.has ? 'checked' : ''}> <span class="grow">${p.title}</span><span class="muted small">${p.visibility}</span></label>`) : html`<p class="muted">You have no playlists yet.</p>`);
    $$('[data-pl]', m.box).forEach((c) => (c.onchange = async () => {
      await post(`/api/playlists/${c.dataset.pl}/items`, { video: videoId, on: c.checked });
      toast(c.checked ? 'Added to playlist' : 'Removed from playlist');
    }));
  };
  $('#npl', m.box).onclick = async () => { m.close(); const p = await newPlaylist(); if (p) { await post(`/api/playlists/${p.id}/items`, { video: videoId, on: true }); toast(`Saved to ${p.title}`); } };
  load();
}

async function keyBox(id) {
  const m = modal(html`<h2>${icon('key')} How this video is stored</h2>${spinner()}`, { wide: true });
  const k = await get(`/api/videos/${id}/key`);
  set(m.box, html`<h2>${icon('key')} How this video is stored</h2>
    <p class="muted">The video file is encrypted by <b>FastFlare CDN</b> (AES-256-GCM, 1 MB segments) and kept in bundle <code>${k.bundle}</code>. FastFlare only keeps a fingerprint of its key.</p>
    <p class="muted">CloudWatch keeps the decryption key, but never in plain form: each key is sealed with a wrapping key derived by <b>Argon2id</b> from a server secret and a <b>random salt</b>, then encrypted with AES-256-GCM. The sealed record below is public. When you press play, CloudWatch opens the key on the server and streams the video from FastFlare to you.</p>
    <div class="keybox">${JSON.stringify(k.sealedKey, null, 2)}</div>
    <div class="actions"><button class="btn" data-close>Close</button></div>`);
  $$('[data-close]', m.box).forEach((b) => (b.onclick = m.close));
}

// ---------------------------------------------------------------------------------------------
// Comments (used on the watch page and in the Zaps panel)
// ---------------------------------------------------------------------------------------------
export function comments(box, v, { onSeek, compact = false } = {}) {
  canModerate = !!v.mine;
  let sort = 'top', page = 0;
  const me = state.user;
  set(box, html`
    ${compact ? '' : html`<div class="row" style="margin-bottom:6px"><h2 id="ccount">${plural(v.commentCount, 'Comment')}</h2>
      <select id="csort" style="width:auto;margin-left:16px"><option value="top">Top comments</option><option value="new">Newest first</option></select></div>`}
    ${me ? html`<form class="comment-form" id="cform">${avatar(me, 'md')}<div class="grow"><textarea placeholder="Add a comment…" maxlength="2000" required></textarea>
      <div class="fa hidden"><button type="button" class="btn ghost" data-cancel>Cancel</button><button class="btn primary">Comment</button></div></div></form>`
    : html`<p class="muted" style="margin:16px 0"><a class="link" href="/login?next=${encodeURIComponent(here())}">Sign in</a> to comment.</p>`}
    <div id="clist"></div><div class="center"><button class="btn hidden" id="cmore">Show more comments</button></div>`);
  const list = $('#clist', box);
  if (me) formBehaviour($('#cform', box), async (text) => {
    const r = await post(`/api/videos/${v.id}/comments`, { body: text });
    list.insertAdjacentHTML('afterbegin', String(commentHtml(r.comment)));
    v.commentCount++; const cc = $('#ccount', box); if (cc) cc.textContent = plural(v.commentCount, 'Comment');
  });
  const load = async (reset) => {
    if (reset) { page = 0; set(list, spinner()); }
    const d = await get(`/api/videos/${v.id}/comments?sort=${sort}&page=${page}`);
    if (reset) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', String(html`${d.comments.map(commentHtml)}`));
    if (reset && !d.comments.length) set(list, html`<p class="muted">No comments yet. Start the conversation.</p>`);
    $('#cmore', box).classList.toggle('hidden', !d.more);
    page++;
  };
  $('#cmore', box).onclick = () => load(false);
  if ($('#csort', box)) $('#csort', box).onchange = (e) => { sort = e.target.value; load(true); };
  load(true);

  list.onclick = async (e) => {
    const c = e.target.closest('.comment'); if (!c) return;
    const id = c.dataset.id;
    const seek = e.target.closest('[data-seek]');
    if (seek && onSeek) { e.preventDefault(); onSeek(Number(seek.dataset.seek)); return; }
    if (e.target.closest('[data-clike]')) {
      if (!requireUser('like comments')) return;
      const b = e.target.closest('[data-clike]'), on = !b.classList.contains('on');
      const r = await post(`/api/comments/${id}/like?${commentQs(v, c)}`, { on });
      b.classList.toggle('on', r.liked); set(b, html`${icon('like', r.liked ? 'ok' : '')}`); $('.lc', c).textContent = r.likes ? count(r.likes) : '';
    } else if (e.target.closest('[data-cdel]')) {
      if (!await confirmBox('Delete comment?', 'This can\'t be undone.')) return;
      await del(`/api/comments/${id}?${commentQs(v, c)}`); c.remove(); toast('Comment deleted');
    } else if (e.target.closest('[data-creply]')) {
      if (!requireUser('reply')) return;
      const slot = $('.reply-slot', c);
      if (slot.innerHTML) { slot.innerHTML = ''; return; }
      set(slot, html`<form class="comment-form" style="margin:8px 0">${avatar(me, 'sm')}<div class="grow"><textarea placeholder="Add a reply…" maxlength="2000" required></textarea><div class="fa"><button type="button" class="btn ghost sm" data-cancel>Cancel</button><button class="btn primary sm">Reply</button></div></div></form>`);
      const f = $('form', slot);
      formBehaviour(f, async (text) => {
        const r = await post(`/api/videos/${v.id}/comments`, { body: text, parentId: String(c.dataset.parent || id) });
        const target = c.dataset.parent ? c.parentElement : $('.replies', c);
        target.insertAdjacentHTML('beforeend', String(commentHtml(r.comment)));
        slot.innerHTML = '';
      }, () => { slot.innerHTML = ''; });
      $('textarea', f).focus();
    } else if (e.target.closest('[data-creplies]')) {
      const b = e.target.closest('[data-creplies]'), rbox = $('.replies', c);
      if (rbox.dataset.loaded) { rbox.classList.toggle('hidden'); return; }
      const d = await get(`/api/videos/${v.id}/comments?parent=${id}`);
      rbox.dataset.loaded = '1'; rbox.insertAdjacentHTML('beforeend', String(html`${d.comments.map(commentHtml)}`));
      b.textContent = 'Hide/show replies';
    }
  };
}
function formBehaviour(f, submit, cancel) {
  const ta = $('textarea', f), fa = $('.fa', f);
  ta.onfocus = () => fa.classList.remove('hidden');
  ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(240, ta.scrollHeight) + 'px'; };
  $('[data-cancel]', f).onclick = () => { ta.value = ''; ta.style.height = ''; if (cancel) cancel(); else fa.classList.add('hidden'); };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) f.requestSubmit(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim(); if (!text) return;
    const b = $('button:not([type=button])', f); b.disabled = true;
    try { await submit(text); ta.value = ''; ta.style.height = ''; if (!cancel) fa.classList.add('hidden'); } catch (er) { toast(er.message, true); }
    b.disabled = false;
  };
}
let canModerate = false;
// Which video (and parent comment) a comment belongs to; needed by the FastFlare Data backend.
const commentQs = (v, c) => new URLSearchParams({ video: v.id, ...(c.dataset.parent ? { parent: c.dataset.parent } : {}) }).toString();
function commentHtml(c) {
  return html`<div class="comment" data-id="${c.id}" ${c.parentId ? html`data-parent="${c.parentId}"` : ''}>
    <a href="/@${c.author.handle}">${avatar(c.author, c.parentId ? 'sm' : 'md')}</a>
    <div class="cb">
      <div class="ch"><a href="/@${c.author.handle}" class="${c.byCreator ? 'creator' : ''}"><b>@${c.author.handle}</b></a><span class="dim">${ago(c.createdAt)}</span></div>
      <div class="ctext">${richText(c.body, true)}</div>
      <div class="cacts">
        <button class="icon-btn ${c.liked ? 'on' : ''}" data-clike title="Like">${icon('like', c.liked ? 'ok' : '')}</button><span class="lc">${c.likes ? count(c.likes) : ''}</span>
        <button class="btn ghost sm" data-creply>Reply</button>
        ${c.mine || canModerate ? html`<button class="btn ghost sm" data-cdel>Delete</button>` : ''}
      </div>
      <div class="reply-slot"></div>
      ${!c.parentId && c.replies ? html`<button class="btn ghost sm link" data-creplies>${icon('down')} ${plural(c.replies, 'reply').replace('replys', 'replies')}</button>` : ''}
      <div class="replies"></div>
    </div></div>`;
}
void date;
