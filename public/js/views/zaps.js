import { state, get, post, appUrl } from '../api.js';
import { html, $, $$, icon, avatar, count, plural, emptyState, spinner, toast, el } from '../ui.js';
import { requireUser } from '../app.js';
import { comments, shareBox } from './watch.js';
import { subscribeButton } from './feeds.js';

const set = (n, h) => { n.innerHTML = String(h); };
let muted = false;

// Zaps: a full-height, snap-scrolling feed of short vertical videos. Only the Zap in view plays.
export async function feed(ctx) {
  const start = ctx.params[0];
  ctx.title('Zaps');
  document.body.classList.add('zaps-mode');
  set(ctx.app, html`<div class="zaps-feed" id="zf">${spinner()}</div>
    <div class="zap-nav"><button class="icon-btn" id="zprev" title="Previous (↑)">${icon('up')}</button><button class="icon-btn" id="znext" title="Next (↓)">${icon('down')}</button></div>`);
  const feedEl = $('#zf');
  const seen = [], items = new Map();
  let loading = false, more = true, current = null;

  const load = async () => {
    if (loading || !more) return;
    loading = true;
    const qs = new URLSearchParams();
    if (start && !seen.length) qs.set('start', start);
    if (seen.length) qs.set('seen', seen.join(','));
    try {
      const d = await get('/api/feed/zaps?' + qs);
      if (!ctx.alive()) return;
      if (!seen.length) feedEl.innerHTML = '';
      more = d.more;
      for (const z of d.zaps) {
        if (items.has(z.id)) continue;
        seen.push(z.id);
        const node = el(zapHtml(z));
        feedEl.append(node);
        items.set(z.id, { z, node });
        bindZap(node, z);
        io.observe(node);
      }
      if (!items.size) set(feedEl, html`<div style="padding-top:60px">${emptyState('zap', 'No Zaps yet', 'Zaps are short vertical videos, up to 3 minutes. Post the first one!', html`<a class="btn primary" href="/upload?zap=1">${icon('zap')} Upload a Zap</a>`)}</div>`);
    } catch (e) { toast(e.message, true); }
    loading = false;
  };

  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting && en.intersectionRatio >= 0.6) activate(en.target.dataset.id);
  }, { root: feedEl, threshold: [0.6] });

  function activate(id) {
    if (current === id) return;
    current = id;
    const ids = [...items.keys()], i = ids.indexOf(id);
    ids.forEach((k, j) => {
      const { node } = items.get(k), v = $('video', node);
      if (Math.abs(j - i) <= 1) { if (!v.getAttribute('src')) { v.src = v.dataset.src; v.preload = j === i ? 'auto' : 'metadata'; } }
      else if (v.getAttribute('src')) { v.pause(); v.removeAttribute('src'); v.load(); }
      if (k !== id) v.pause();
    });
    const { node, z } = items.get(id), v = $('video', node);
    v.muted = muted; v.currentTime = 0;
    v.play().catch(() => { muted = true; v.muted = true; syncMute(); v.play().catch(() => {}); });
    syncMute();
    history.replaceState(null, '', '#/zaps/' + id);
    document.title = z.title + ' - CloudWatch';
    if (ids.length - i <= 3) load();
  }
  function syncMute() { $$('[data-mute]', feedEl).forEach((b) => set(b, icon(muted ? 'mute' : 'vol'))); }
  const step = (d) => {
    const ids = [...items.keys()], i = ids.indexOf(current);
    const t = ids[Math.max(0, Math.min(ids.length - 1, i + d))];
    if (t) items.get(t).node.scrollIntoView({ behavior: 'smooth' });
  };
  $('#zprev').onclick = () => step(-1);
  $('#znext').onclick = () => step(1);
  const keys = (e) => {
    if (e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); step(-1); }
    else if (e.key === ' ') { e.preventDefault(); const v = current && $('video', items.get(current).node); if (v) v.paused ? v.play() : v.pause(); }
    else if (e.key === 'm') { muted = !muted; const v = current && $('video', items.get(current).node); if (v) v.muted = muted; syncMute(); }
  };
  document.addEventListener('keydown', keys);
  ctx.onLeave(() => {
    document.removeEventListener('keydown', keys); io.disconnect();
    for (const { node } of items.values()) { const v = $('video', node); v.pause(); v.removeAttribute('src'); v.load(); }
    const p = $('.zap-comments'); if (p) p.remove();
  });

  function bindZap(node, z) {
    const v = $('video', node), bar = $('.bar div', node);
    let watched = 0, last = 0, counted = false;
    v.onclick = () => {
      if (v.paused) v.play(); else v.pause();
      const pi = $('.pause-ind', node); pi.classList.toggle('hidden', !v.paused);
    };
    v.onplay = () => $('.pause-ind', node).classList.add('hidden');
    v.onloadedmetadata = () => { if (v.videoWidth > v.videoHeight) v.classList.add('contain'); };
    v.ontimeupdate = () => {
      if (v.duration) bar.style.width = (v.currentTime / v.duration * 100) + '%';
      const t = v.currentTime; if (t > last && t - last < 2) watched += t - last; last = t;
      if (!counted && (watched >= 3 || (v.duration && watched >= v.duration * 0.5))) {
        counted = true; post(`/api/videos/${z.id}/view`).catch(() => {});
      }
    };
    $('.bar', node).onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); if (v.duration) v.currentTime = (e.clientX - r.left) / r.width * v.duration; };
    $('[data-mute]', node).onclick = () => { muted = !muted; v.muted = muted; syncMute(); };
    const react = async (val) => {
      if (!requireUser('rate Zaps')) return;
      const value = z.myReaction === val ? 0 : val;
      const r = await post(`/api/videos/${z.id}/react`, { value });
      z.myReaction = r.myReaction;
      $('[data-like]', node).classList.toggle('on', r.myReaction === 1);
      $('[data-dislike]', node).classList.toggle('on', r.myReaction === -1);
      $('[data-likes]', node).textContent = count(r.likes);
    };
    $('[data-like]', node).onclick = () => react(1);
    $('[data-dislike]', node).onclick = () => react(-1);
    $('[data-share]', node).onclick = () => shareBox(appUrl(`/zaps/${z.id}`));
    $('[data-comments]', node).onclick = () => openComments(z);
    subscribeButton($('[data-sub]', node), { ...z.channel, subscribed: z.subscribed });
  }

  await load();
}

function openComments(z) {
  let p = $('.zap-comments');
  if (p) { const same = p.dataset.id === z.id; p.remove(); if (same) return; }
  p = el(html`<div class="zap-comments" data-id="${z.id}"><div class="zh"><h2 class="grow">Comments <span class="muted">${count(z.commentCount)}</span></h2><button class="icon-btn" data-x>${icon('close')}</button></div><div class="zb"></div></div>`);
  document.body.append(p);
  $('[data-x]', p).onclick = () => p.remove();
  comments($('.zb', p), { ...z, commentCount: z.commentCount }, { compact: true });
}

function zapHtml(z) {
  return html`<section class="zap" data-id="${z.id}">
    <div class="stage">
      <video data-src="${z.src}" loop playsinline preload="none" ${z.thumb ? html`poster="${z.thumb}"` : ''}></video>
      <div class="pause-ind hidden"><div>${icon('play')}</div></div>
      <div class="top-ctl"><button class="icon-btn" data-mute title="Sound (m)">${icon(muted ? 'mute' : 'vol')}</button></div>
      <div class="info">
        <div class="row"><a href="/@${z.channel.handle}" class="row">${avatar(z.channel, 'md')}<b>@${z.channel.handle}</b></a>
          ${z.mine ? '' : html`<button class="btn sm ${z.subscribed ? '' : 'white'}" data-sub>${z.subscribed ? 'Subscribed' : 'Subscribe'}</button>`}</div>
        <h3 class="clamp2">${z.title}</h3>
        ${z.description ? html`<div class="small muted clamp2">${z.description}</div>` : ''}
        <div class="small muted">${plural(z.views, 'view')}</div>
      </div>
      <div class="bar"><div></div></div>
    </div>
    <div class="side-acts">
      <div class="sa"><button class="icon-btn ${z.myReaction === 1 ? 'on' : ''}" data-like title="Like">${icon('like')}</button><span data-likes>${count(z.likes)}</span></div>
      <div class="sa"><button class="icon-btn ${z.myReaction === -1 ? 'on' : ''}" data-dislike title="Dislike">${icon('dislike')}</button><span>Dislike</span></div>
      <div class="sa"><button class="icon-btn" data-comments title="Comments">${icon('comment')}</button><span>${count(z.commentCount)}</span></div>
      <div class="sa"><button class="icon-btn" data-share title="Share">${icon('share')}</button><span>Share</span></div>
      <a class="sa" href="/@${z.channel.handle}/zaps">${avatar(z.channel, 'md')}</a>
    </div>
  </section>`;
}
void state;
