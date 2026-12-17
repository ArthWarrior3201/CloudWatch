import { state, get, post, del, uploadToFastFlare, resizeImage, patch } from '../api.js';
import { html, $, $$, icon, avatar, count, plural, date, videoCard, zapCard, liveCard, listItem, emptyState, spinner, toast, el, confirmBox, richText } from '../ui.js';
import { go, requireUser, refreshSide } from '../app.js';

const set = (node, h) => { node.innerHTML = String(h); };

// Load more items when the bottom of the list comes into view.
export function infinite(ctx, container, loader) {
  let page = 0, busy = false, done = false;
  const sentinel = el('<div class="loadmore"></div>');
  container.after(sentinel);
  const more = async () => {
    if (busy || done || !ctx.alive()) return;
    busy = true;
    try {
      const { html: h, more: m } = await loader(page);
      if (!ctx.alive()) return;
      container.insertAdjacentHTML('beforeend', String(h));
      page++; done = !m;
    } catch (e) { toast(e.message, true); done = true; }
    busy = false;
    if (!done && sentinel.getBoundingClientRect().top < innerHeight + 600) more();
  };
  const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) more(); }, { rootMargin: '600px' });
  io.observe(sentinel);
  ctx.onLeave(() => io.disconnect());
  return more();
}

// ---------------------------------------------------------------------------------------------
export async function home(ctx) {
  const cat = ctx.query.get('category') || '';
  set(ctx.app, html`
    <div class="chips">${['All', ...state.categories.filter((c) => c !== 'Other')].map((c) => html`<a class="chip ${(c === 'All' && !cat) || c === cat ? 'on' : ''}" href="${c === 'All' ? '/' : '/?category=' + encodeURIComponent(c)}">${c}</a>`)}</div>
    <div id="top"></div><div class="grid" id="grid"></div>`);
  let first = true;
  await infinite(ctx, $('#grid'), async (page) => {
    const d = await get(`/api/feed/home?page=${page}${cat ? '&category=' + encodeURIComponent(cat) : ''}`);
    if (first) {
      first = false;
      let top = '';
      if (d.live.length) top = html`${top}<section class="shelf"><div class="shelf-head"><h2><span class="badge live">LIVE</span> Live now</h2><a class="btn sm ghost" href="/live">See all</a></div><div class="grid">${d.live.slice(0, 4).map(liveCard)}</div></section>`;
      if (d.zaps.length && !cat) top = html`${top}<section class="shelf"><div class="shelf-head"><h2>${icon('zap')} Zaps</h2><a class="btn sm ghost" href="/zaps">Watch Zaps</a></div><div class="zap-row">${d.zaps.map(zapCard)}</div></section>`;
      set($('#top'), top);
      if (!d.videos.length) set($('#top'), html`${top}${emptyState('library', cat ? 'Nothing in ' + cat + ' yet' : 'No videos yet', 'Be the first to upload something to CloudWatch.', html`<a class="btn primary" href="/upload">${icon('upload')} Upload a video</a>`)}`);
      else if (top) $('#grid').insertAdjacentHTML('beforebegin', '<div class="shelf-head"><h2>Videos</h2></div>');
    }
    return { html: d.videos.map((v) => videoCard(v)), more: d.more };
  });
}

export async function trending(ctx) {
  ctx.title('Trending');
  set(ctx.app, html`<div class="page-title">${icon('fire')}<h1>Trending</h1></div>${spinner()}`);
  const d = await get('/api/feed/trending');
  set(ctx.app, html`<div class="page-title">${icon('fire')}<h1>Trending</h1></div>
    ${d.videos.length ? html`<div class="list">${d.videos.map((v, i) => listItem(v, html`<div class="dim small" style="margin-top:6px">#${i + 1} on trending</div>`))}</div>` : emptyState('fire', 'Nothing trending yet', 'Videos from the last two weeks that people are watching show up here.')}`);
}

export async function subscriptions(ctx) {
  ctx.title('Subscriptions');
  if (ctx.needLogin(ctx, 'see your subscriptions')) return;
  set(ctx.app, html`<div class="page-title">${icon('subs')}<h1>Subscriptions</h1></div><div id="lv"></div><div class="grid" id="grid"></div>`);
  let first = true;
  await infinite(ctx, $('#grid'), async (page) => {
    const d = await get('/api/feed/subscriptions?page=' + page);
    if (first) {
      first = false;
      if (d.live.length) set($('#lv'), html`<section class="shelf"><div class="shelf-head"><h2><span class="badge live">LIVE</span> Live now</h2></div><div class="grid">${d.live.map(liveCard)}</div></section>`);
      if (!d.videos.length) $('#lv').insertAdjacentHTML('beforeend', String(emptyState('subs', 'Nothing here yet', 'Subscribe to channels and their new videos, Zaps and live streams appear here.', html`<a class="btn" href="/">Find something to watch</a>`)));
    }
    return { html: d.videos.map((v) => videoCard(v)), more: d.more };
  });
}

// ---------------------------------------------------------------------------------------------
export async function channel(ctx) {
  const [handle, tab = 'videos'] = ctx.params;
  set(ctx.app, spinner());
  const { channel: c } = await get('/api/channels/' + encodeURIComponent(handle));
  if (!ctx.alive()) return;
  ctx.title(c.name);
  set(ctx.app, html`
    <div class="banner">${c.banner ? html`<img src="${c.banner}" alt="">` : ''}</div>
    <div class="ch-head">
      ${avatar(c, 'xl')}
      <div class="grow">
        <h1>${c.name}</h1>
        <div class="muted">@${c.handle} · <span id="subn">${plural(c.subscribers, 'subscriber')}</span> · ${plural(c.videoCount, 'video')}${c.zapCount ? html` · ${plural(c.zapCount, 'Zap')}` : ''}</div>
        ${c.bio ? html`<div class="bio muted clamp2">${c.bio}</div>` : html`<div style="height:12px"></div>`}
        <div class="row">${c.mine ? html`<a class="btn" href="/settings">${icon('edit')} Customize channel</a><a class="btn" href="/studio">${icon('studio')} Manage videos</a>` : html`<button class="btn ${c.subscribed ? '' : 'white'}" id="sub">${c.subscribed ? 'Subscribed' : 'Subscribe'}</button>`}</div>
      </div>
    </div>
    ${c.live ? html`<a href="/live/${c.live.id}" class="card row" style="margin-bottom:18px;border-color:var(--live)"><span class="badge live">LIVE</span><b class="grow ellipsis">${c.live.title}</b><span class="muted">${plural(c.live.viewers, 'watching')}</span></a>` : ''}
    <div class="tabs">${[['videos', 'Videos'], ['zaps', 'Zaps'], ['live', 'Live'], ['playlists', 'Playlists'], ['about', 'About']].map(([k, l]) => html`<a href="/@${c.handle}${k === 'videos' ? '' : '/' + k}" class="${tab === k ? 'on' : ''}">${l}</a>`)}</div>
    <div id="tab"></div>`);
  if (!c.mine) subscribeButton($('#sub'), c, (n) => set($('#subn'), plural(n, 'subscriber')));
  const box = $('#tab');
  if (tab === 'about') {
    set(box, html`<div class="card" style="max-width:760px"><h2 style="margin-bottom:10px">About</h2>${c.bio ? html`<p class="pre">${richText(c.bio)}</p>` : html`<p class="muted">This channel has no description yet.</p>`}
      <hr style="border:0;border-top:1px solid var(--line);margin:16px 0"><p class="muted">Joined ${date(c.joined)}<br>${plural(c.totalViews, 'view')}<br>${plural(c.subscribers, 'subscriber')}</p></div>`);
  } else if (tab === 'live') {
    const { streams } = await get(`/api/channels/${c.handle}/streams`);
    set(box, streams.length ? html`<p class="muted" style="margin-bottom:16px">Live streams stay watchable as replays for 30 days.</p><div class="grid">${streams.map(liveCard)}</div>`
      : emptyState('live', 'No live streams', c.mine ? 'Go live and your stream shows up here, with its replay for 30 days.' : 'This channel has no live streams or replays right now.', c.mine ? html`<a class="btn live" href="/golive">Go live</a>` : ''));
  } else if (tab === 'playlists') {
    const { playlists } = await get(`/api/channels/${c.handle}/playlists`);
    set(box, playlists.length ? html`<div class="grid">${playlists.map(playlistCard)}</div>` : emptyState('playlist', 'No playlists', c.mine ? 'Save videos to a playlist from any watch page.' : 'This channel has no public playlists.'));
  } else {
    const kind = tab === 'zaps' ? 'zap' : 'video';
    const sort = ctx.query.get('sort') || 'new';
    set(box, html`<div class="chips" style="position:static">${[['new', 'Latest'], ['popular', 'Popular'], ['oldest', 'Oldest']].map(([k, l]) => html`<a class="chip ${sort === k ? 'on' : ''}" href="?sort=${k}">${l}</a>`)}</div><div class="${kind === 'zap' ? 'zgrid' : 'grid'}" id="grid"></div>`);
    let any = false;
    await infinite(ctx, $('#grid'), async (page) => {
      const d = await get(`/api/channels/${c.handle}/videos?kind=${kind}&page=${page}&sort=${sort}`);
      if (!page && !d.videos.length) set($('#grid'), html`<div style="grid-column:1/-1">${emptyState(kind === 'zap' ? 'zap' : 'library', kind === 'zap' ? 'No Zaps yet' : 'No videos yet', c.mine ? 'Upload your first one.' : 'This channel hasn\'t posted any yet.', c.mine ? html`<a class="btn primary" href="/upload${kind === 'zap' ? '?zap=1' : ''}">Upload</a>` : '')}</div>`);
      any = any || d.videos.length;
      return { html: d.videos.map((v) => (kind === 'zap' ? zapCard(v) : videoCard(v, { showChannel: false }))), more: d.more };
    });
  }
}
export function playlistCard(p) {
  return html`<div class="vcard"><a class="thumb" href="/playlist/${p.id}">${p.thumb ? html`<img src="${p.thumb}" alt="">` : html`<div class="noimg">${icon('playlist')}</div>`}<span class="dur">${icon('playlist')} ${p.count}</span></a>
    <div class="vmeta"><div class="grow"><a href="/playlist/${p.id}"><h3>${p.title}</h3></a><div class="sub">${p.visibility !== 'public' ? p.visibility + ' · ' : ''}${plural(p.count, 'video')}</div></div></div></div>`;
}

export function subscribeButton(btn, c, onCount) {
  if (!btn) return;
  btn.onclick = async () => {
    if (!requireUser('subscribe')) return;
    const on = !c.subscribed;
    btn.disabled = true;
    try {
      const r = await post(`/api/channels/${c.id}/subscribe`, { on });
      c.subscribed = r.subscribed;
      btn.textContent = r.subscribed ? 'Subscribed' : 'Subscribe';
      btn.classList.toggle('white', !r.subscribed);
      onCount && onCount(r.subscribers);
      toast(r.subscribed ? `Subscribed to ${c.name}` : 'Subscription removed');
      refreshSide();
    } catch (e) { toast(e.message, true); }
    btn.disabled = false;
  };
}

// ---------------------------------------------------------------------------------------------
export async function search(ctx) {
  const q = ctx.query.get('q') || '', type = ctx.query.get('type') || '', sort = ctx.query.get('sort') || '';
  $('#search-q').value = q;
  ctx.title(q);
  const qs = (o) => '/search?' + new URLSearchParams({ q, ...(type ? { type } : {}), ...(sort ? { sort } : {}), ...o }).toString();
  set(ctx.app, html`<div class="chips" style="position:static">
      ${[['', 'All'], ['video', 'Videos'], ['zap', 'Zaps']].map(([k, l]) => html`<a class="chip ${type === k ? 'on' : ''}" href="${qs({ type: k })}">${l}</a>`)}
      <span style="width:16px"></span>
      ${[['', 'Relevance'], ['date', 'Upload date'], ['views', 'View count']].map(([k, l]) => html`<a class="chip ${sort === k ? 'on' : ''}" href="${qs({ sort: k })}">${l}</a>`)}
    </div><div id="extra"></div><div class="list" id="list"></div>`);
  await infinite(ctx, $('#list'), async (page) => {
    const d = await get(`/api/search?q=${encodeURIComponent(q)}&page=${page}&type=${type}&sort=${sort}`);
    if (!page) {
      set($('#extra'), html`
        ${d.channels.map((c) => html`<div class="litem row" style="margin-bottom:20px"><a href="/@${c.handle}" style="width:360px;display:flex;justify-content:center" class="hide-sm">${avatar(c, 'xl')}</a>
          <div class="grow"><a href="/@${c.handle}"><h3 style="font-size:18px">${c.name}</h3></a><div class="muted small">@${c.handle} · ${plural(c.subscribers, 'subscriber')}</div><div class="muted small clamp2">${c.bio}</div></div></div>`)}
        ${d.live.length ? html`<div class="grid" style="margin-bottom:24px">${d.live.map(liveCard)}</div>` : ''}`);
      if (!d.videos.length && !d.channels.length && !d.live.length) set($('#extra'), emptyState('search', 'No results', `Nothing matched "${q}". Try different words.`));
    }
    return { html: d.videos.map((v) => listItem(v)), more: d.more };
  });
}

// ---------------------------------------------------------------------------------------------
const LISTS = { history: ['History', 'history'], liked: ['Liked videos', 'like'], later: ['Watch later', 'later'] };
export async function libraryList(ctx) {
  const which = ctx.params[0], [label, ic] = LISTS[which];
  ctx.title(label);
  if (ctx.needLogin(ctx, 'see ' + label.toLowerCase())) return;
  set(ctx.app, html`<div class="page-title">${icon(ic)}<h1 class="grow">${label}</h1>${which === 'history' ? html`<button class="btn" id="clear">${icon('trash')} Clear history</button>` : ''}</div><div class="grid" id="grid"></div>`);
  if (which === 'history') $('#clear').onclick = async () => {
    if (!await confirmBox('Clear watch history?', 'This removes every video from your history and resume points.', 'Clear')) return;
    await del('/api/me/history'); toast('History cleared'); go('/history', { replace: true });
  };
  await infinite(ctx, $('#grid'), async (page) => {
    const d = await get(`/api/me/library?list=${which}&page=${page}`);
    if (!page && !d.videos.length) set($('#grid'), html`<div style="grid-column:1/-1">${emptyState(ic, 'Nothing here yet', which === 'history' ? 'Videos you watch show up here.' : which === 'liked' ? 'Videos you like show up here.' : 'Save videos to watch later from any watch page.')}</div>`);
    return { html: d.videos.map((v) => videoCard(v)), more: d.more };
  });
}

export async function library(ctx) {
  ctx.title('You');
  if (ctx.needLogin(ctx, 'see your library')) return;
  set(ctx.app, spinner());
  const [h, l, w, p] = await Promise.all(['history', 'liked', 'later'].map((x) => get(`/api/me/library?list=${x}`)).concat(get('/api/me/playlists')));
  const u = state.user;
  const shelf = (title, ic, href, vids) => html`<section class="shelf"><div class="shelf-head"><h2>${icon(ic)} ${title}</h2><a class="btn sm ghost" href="${href}">See all</a></div>
    ${vids.length ? html`<div class="grid">${vids.slice(0, 4).map((v) => videoCard(v))}</div>` : html`<p class="muted">Nothing here yet.</p>`}</section>`;
  set(ctx.app, html`
    <div class="ch-head">${avatar(u, 'xl')}<div><h1>${u.name}</h1><div class="muted">@${u.handle}</div><div class="row" style="margin-top:10px"><a class="btn sm" href="/@${u.handle}">View channel</a><a class="btn sm" href="/studio">Studio</a></div></div></div>
    ${shelf('History', 'history', '/history', h.videos)}
    ${shelf('Watch later', 'later', '/later', w.videos)}
    <section class="shelf"><div class="shelf-head"><h2>${icon('playlist')} Playlists</h2><button class="btn sm ghost" id="newpl">${icon('add')} New playlist</button></div>
      ${p.playlists.length ? html`<div class="grid">${p.playlists.map(playlistCard)}</div>` : html`<p class="muted">You have no playlists yet.</p>`}</section>
    ${shelf('Liked videos', 'like', '/liked', l.videos)}`);
  $('#newpl').onclick = () => newPlaylist().then((pl) => pl && go('/playlist/' + pl.id));
}

export async function newPlaylist() {
  const { modal } = await import('../ui.js');
  return new Promise((resolve) => {
    let done = false;
    const m = modal(html`<h2>New playlist</h2><label class="field"><span>Title</span><input id="pt" maxlength="100"></label>
      <label class="field"><span>Visibility</span><select id="pv"><option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option></select></label>
      <div class="form-msg err" id="pm"></div><div class="actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="pc">Create</button></div>`, { onClose: () => !done && resolve(null) });
    $('#pc', m.box).onclick = async () => {
      try { const r = await post('/api/playlists', { title: $('#pt', m.box).value, visibility: $('#pv', m.box).value }); done = true; m.close(); resolve(r.playlist); }
      catch (e) { $('#pm', m.box).textContent = e.message; }
    };
  });
}

export async function playlist(ctx) {
  set(ctx.app, spinner());
  const { playlist: p, videos } = await get('/api/playlists/' + ctx.params[0]);
  ctx.title(p.title);
  set(ctx.app, html`<div class="page-title"><div class="grow"><h1>${p.title}</h1><div class="muted">${p.owner.name} · ${plural(videos.length, 'video')} · ${p.visibility}</div></div>
    ${videos.length ? html`<a class="btn white" href="/watch/${videos[0].id}?list=${p.id}">${icon('play')} Play all</a>` : ''}
    ${p.mine ? html`<button class="btn danger" id="pdel">${icon('trash')} Delete</button>` : ''}</div>
    ${videos.length ? html`<div class="list">${videos.map((v) => listItem(v, p.mine ? html`<button class="btn sm ghost" data-rm="${v.id}" style="margin-top:6px">${icon('close')} Remove</button>` : ''))}</div>` : emptyState('playlist', 'This playlist is empty', 'Add videos with the Save button on any watch page.')}`);
  if (p.mine) {
    $('#pdel').onclick = async () => { if (await confirmBox('Delete playlist?', 'The videos stay; only the playlist is deleted.')) { await del('/api/playlists/' + p.id); toast('Playlist deleted'); go('/library'); } };
    $$('[data-rm]').forEach((b) => (b.onclick = async () => { await post(`/api/playlists/${p.id}/items`, { video: b.dataset.rm, on: false }); b.closest('.litem').remove(); }));
  }
}
void uploadToFastFlare; void resizeImage; void patch; void count;
