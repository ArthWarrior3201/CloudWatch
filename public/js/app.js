import { state, get, post, token, APP_BASE, BACKEND } from './api.js';
import { mediaReady } from './ff-media.js';
import { html, $, $$, icon, LOGO, avatar, ago, toast, raw, esc, emptyState } from './ui.js';
import * as feeds from './views/feeds.js';
import * as watch from './views/watch.js';
import * as zaps from './views/zaps.js';
import * as liveViews from './views/live.js';
import * as studio from './views/studio.js';
import * as account from './views/account.js';

const app = $('#app');
let cleanup = null;

// ---------------------------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------------------------
const routes = [
  [/^\/$/, feeds.home, 'home'],
  [/^\/trending$/, feeds.trending, 'trending'],
  [/^\/subscriptions$/, feeds.subscriptions, 'subscriptions'],
  [/^\/zaps(?:\/([\w.-]+))?$/, zaps.feed, 'zaps'],
  [/^\/live$/, liveViews.directory, 'live'],
  [/^\/live\/([\w.-]+)$/, liveViews.watchLive, 'live'],
  [/^\/golive$/, liveViews.goLive, 'golive'],
  [/^\/watch\/([\w.-]+)$/, watch.watch, 'watch'],
  [/^\/upload$/, studio.upload, 'upload'],
  [/^\/studio$/, studio.studio, 'studio'],
  [/^\/@([\w.-]+)(?:\/(videos|zaps|live|playlists|about))?$/, feeds.channel, 'channel'],
  [/^\/search$/, feeds.search, 'search'],
  [/^\/library$/, feeds.library, 'library'],
  [/^\/(history|liked|later)$/, feeds.libraryList, null],
  [/^\/playlist\/([\w.-]+)$/, feeds.playlist, 'playlist'],
  [/^\/settings$/, account.settings, 'settings'],
  [/^\/(login|signup)$/, account.authPage, 'auth'],
];

// Routes live after the "#" (e.g. #/watch/ID), so the app works as plain files on GitHub Pages,
// which has no server to send every address to index.html.
export function here() { return location.hash.replace(/^#/, '') || '/'; }
export function go(url, { replace = false } = {}) {
  if (replace) history.replaceState(null, '', '#' + url); else history.pushState(null, '', '#' + url);
  render();
}
// Back/forward between #/ routes fires hashchange (pushState doesn't, so go() renders itself).
window.addEventListener('hashchange', render);
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#/"]');
  if (!a || a.target || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const to = a.getAttribute('href').slice(1);
  if (to === here()) { window.scrollTo(0, 0); return; }
  go(to);
});

async function render() {
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  document.body.classList.remove('side-open', 'zaps-mode', 'no-side');
  $$('.modal-wrap').forEach((m) => m.remove());
  const u = new URL(here(), 'http://x');
  const path = decodeURIComponent(u.pathname).replace(/\/+$/, '') || '/';
  const query = u.searchParams;
  let match = null, handler = notFound, key = null;
  for (const [re, fn, k] of routes) { const m = path.match(re); if (m) { match = m; handler = fn; key = k || m[1]; break; } }
  markNav(path);
  if (path !== '/search') $('#search-q').value = '';
  app.innerHTML = '';
  window.scrollTo(0, 0);
  document.title = 'CloudWatch';
  const token = (render.n = (render.n || 0) + 1);
  const ctx = {
    app, params: match ? match.slice(1) : [], query, go,
    alive: () => token === render.n,
    onLeave: (fn) => { const prev = cleanup; cleanup = () => { fn(); prev && prev(); }; },
    title: (t) => { document.title = t ? `${t} - CloudWatch` : 'CloudWatch'; },
    needLogin,
  };
  try { await handler(ctx); } catch (e) {
    if (!ctx.alive()) return;
    console.error(e);
    app.innerHTML = String(emptyState('close', e.status === 404 ? 'Not found' : 'Something went wrong', e.message || 'Please try again.', html`<a class="btn" href="/">Go home</a>`));
  }
}
function notFound(ctx) {
  ctx.app.innerHTML = String(emptyState('search', 'This page isn\'t available', 'The link may be broken, or the page may have been removed.', html`<a class="btn" href="/">Go home</a>`));
}
export function needLogin(ctx, what = 'continue') {
  if (state.user) return false;
  ctx.app.innerHTML = String(emptyState('user', 'Sign in to ' + what, 'Accounts are free and need no email.', html`<a class="btn primary" href="/login?next=${encodeURIComponent(here())}">Sign in</a> <a class="btn" href="/signup?next=${encodeURIComponent(here())}">Create account</a>`));
  return true;
}
// Used by views for actions that need an account (like, subscribe, comment…).
export function requireUser(what = 'do that') {
  if (state.user) return true;
  toast(`Sign in to ${what}`);
  go('/login?next=' + encodeURIComponent(here()));
  return false;
}

// ---------------------------------------------------------------------------------------------
// Header and sidebar
// ---------------------------------------------------------------------------------------------
function header() {
  $('#menu-btn').innerHTML = String(icon('menu'));
  $('.logo').innerHTML = String(html`${LOGO}<span>Cloud<b>Watch</b></span>`);
  $('#search-form button').innerHTML = String(icon('search'));
  $('#menu-btn').onclick = () => {
    if (window.innerWidth <= 1100 || document.body.classList.contains('zaps-mode')) document.body.classList.toggle('side-open');
    else document.body.classList.toggle('no-side');
  };
  $('#backdrop').onclick = () => document.body.classList.remove('side-open');
  $('#search-form').onsubmit = (e) => {
    e.preventDefault();
    const q = $('#search-q').value.trim();
    if (q) go('/search?q=' + encodeURIComponent(q));
  };
  topRight();
}
export function topRight() {
  const box = $('#top-right'), u = state.user;
  if (!u) {
    box.innerHTML = String(html`<a class="btn ghost hide-sm" href="/zaps">${icon('zap')} Zaps</a><a class="btn primary" href="/login">${icon('user')} Sign in</a>`);
    return;
  }
  box.innerHTML = String(html`
    <div style="position:relative">
      <button class="icon-btn" id="create-btn" aria-label="Create">${icon('upload')}</button>
    </div>
    <div style="position:relative">
      <button class="icon-btn" id="bell-btn" aria-label="Notifications">${icon('bell')}${state.unread ? html`<span class="dot">${state.unread > 9 ? '9+' : state.unread}</span>` : ''}</button>
    </div>
    <div style="position:relative">
      <button class="icon-btn" id="me-btn" aria-label="Account">${avatar(u, 'sm')}</button>
    </div>`);
  $('#create-btn').onclick = (e) => dropdown(e.currentTarget, html`
    <a href="/upload">${icon('upload')} Upload video</a>
    <a href="/upload?zap=1">${icon('zap')} Upload a Zap</a>
    <a href="/golive">${icon('live')} Go live</a>`);
  $('#me-btn').onclick = (e) => dropdown(e.currentTarget, html`
    <div class="who">${avatar(u, 'md')}<div><b>${u.name}</b><div class="muted">@${u.handle}</div></div></div><hr>
    <a href="/@${u.handle}">${icon('user')} Your channel</a>
    <a href="/studio">${icon('studio')} CloudWatch Studio</a>
    <a href="/settings">${icon('gear')} Settings</a><hr>
    <button class="item" id="logout">${icon('logout')} Sign out</button>`, (m) => {
    $('#logout', m).onclick = async () => { try { await post('/api/auth/logout'); } catch {} token.set(''); state.user = null; state.unread = 0; topRight(); side(); go('/'); };
  });
  $('#bell-btn').onclick = (e) => notifications(e.currentTarget);
}
function dropdown(anchor, content, init, cls = '') {
  const parent = anchor.parentElement;
  const existing = $('.menu', parent);
  $$('.menu').forEach((m) => m.remove());
  if (existing) return null;
  const m = document.createElement('div');
  m.className = 'menu ' + cls; m.innerHTML = String(content);
  parent.append(m);
  const off = (e) => { if (!m.contains(e.target) || e.target.closest('a')) { m.remove(); document.removeEventListener('click', off, true); } };
  setTimeout(() => document.addEventListener('click', off, true));
  init && init(m);
  return m;
}
async function notifications(anchor) {
  const m = dropdown(anchor, html`<div class="nh"><b>Notifications</b></div><div class="spinner"></div>`, null, 'notif-menu');
  if (!m) return;
  const { notifications: list } = await get('/api/notifications');
  if (state.unread) { post('/api/notifications/read'); state.unread = 0; const d = $('#bell-btn .dot'); if (d) d.remove(); }
  const text = (n) => {
    const who = n.actor ? n.actor.name : 'Someone';
    switch (n.type) {
      case 'new_video': return [html`<b>${who}</b> uploaded: ${n.videoTitle}`, `/watch/${n.videoId}`];
      case 'new_zap': return [html`<b>${who}</b> posted a Zap: ${n.videoTitle}`, `/zaps/${n.videoId}`];
      case 'live': return [html`<b>${who}</b> is live: ${n.streamTitle || 'Live stream'}`, `/live/${n.streamId}`];
      case 'comment': return [html`<b>${who}</b> commented on ${n.videoTitle}: "${n.comment || ''}"`, n.videoKind === 'zap' ? `/zaps/${n.videoId}` : `/watch/${n.videoId}`];
      case 'reply': return [html`<b>${who}</b> replied to you: "${n.comment || ''}"`, n.videoKind === 'zap' ? `/zaps/${n.videoId}` : `/watch/${n.videoId}`];
      case 'subscriber': return [html`<b>${who}</b> subscribed to your channel`, n.actor ? `/@${n.actor.handle}` : '/'];
      default: return [html`${n.type}`, '/'];
    }
  };
  m.innerHTML = String(html`<div class="nh"><b>Notifications</b></div>${list.length ? list.map((n) => {
    const [t, href] = text(n);
    return html`<a class="notif ${n.read ? '' : 'unread'}" href="${href}">${avatar(n.actor, 'md')}<div class="grow"><div class="clamp2">${t}</div><div class="dim small">${ago(n.createdAt)}</div></div>${n.thumb ? html`<img class="nt" src="${n.thumb}" alt="">` : ''}</a>`;
  }) : html`<div class="empty small">${icon('bell')}<p>Notifications from channels you subscribe to show up here.</p></div>`}`);
}

let subsCache = null;
export async function side(refresh = true) {
  const u = state.user;
  const link = (href, ic, label, k) => html`<a href="${href}" data-k="${k}">${icon(ic)} ${label}</a>`;
  let subs = '';
  if (u) {
    if (refresh || !subsCache) { try { subsCache = (await get('/api/me/subscriptions')).channels; } catch { subsCache = []; } }
    subs = html`<hr><div class="head">Subscriptions</div>${subsCache.length ? subsCache.slice(0, 30).map((c) => html`<a class="sub-ch" href="/@${c.handle}">${avatar(c, 'sm')} <span class="ellipsis">${c.name}</span>${c.live ? html`<span class="live-dot" title="Live"></span>` : ''}</a>`) : html`<div class="muted small" style="padding:4px 12px">Channels you subscribe to appear here.</div>`}`;
  }
  $('#side').innerHTML = String(html`
    ${link('/', 'home', 'Home', 'home')}
    ${link('/zaps', 'zap', 'Zaps', 'zaps')}
    ${link('/subscriptions', 'subs', 'Subscriptions', 'subscriptions')}
    ${link('/live', 'live', 'Live', 'live')}
    ${link('/trending', 'fire', 'Trending', 'trending')}
    <hr>
    ${link('/library', 'library', 'You', 'library')}
    ${link('/history', 'history', 'History', 'history')}
    ${link('/later', 'later', 'Watch later', 'later')}
    ${link('/liked', 'like', 'Liked videos', 'liked')}
    ${u ? html`${link('/@' + u.handle, 'user', 'Your channel', 'mychannel')}${link('/studio', 'studio', 'Studio', 'studio')}` : ''}
    ${subs}
    <hr>
    ${u ? link('/golive', 'live', 'Go live', 'golive') : html`<div style="padding:8px 12px" class="muted small">Sign in to like videos, comment and subscribe.<br><br><a class="btn sm primary" href="/login">Sign in</a></div>`}
    <div class="foot">CloudWatch · free forever, no email needed.<br>Videos stored encrypted on FastFlare CDN.</div>`);
  markNav(new URL(here(), 'http://x').pathname);
}
function markNav(path) {
  $$('#side a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + path || (path === '/' && a.dataset.k === 'home') || (a.dataset.k === 'zaps' && path.startsWith('/zaps'))));
}

// Unread notification count, refreshed now and then.
async function poll() {
  if (!state.user) return;
  try { const me = await get('/api/me'); if (!me.user) { state.user = null; topRight(); return; } if (me.unread !== state.unread) { state.unread = me.unread; topRight(); } } catch {}
}

export async function refreshMe() {
  const me = await get('/api/me');
  state.user = me.user; state.unread = me.unread || 0;
  topRight();
}

(async function boot() {
  // An old-style address (/watch/ID) becomes #/watch/ID.
  const base = new URL(APP_BASE).pathname;
  if (!location.hash && location.pathname.length > base.length && location.pathname.startsWith(base)) {
    history.replaceState(null, '', base + '#/' + location.pathname.slice(base.length) + location.search);
  }
  header();
  // With no CloudWatch server, videos and pictures play straight from FastFlare through ff-sw.js.
  if (BACKEND === 'fastflare-data') await mediaReady().catch((e) => toast(e.message, true));
  try {
    const [me, cfg, cats] = await Promise.all([get('/api/me'), get('/api/config'), get('/api/categories')]);
    state.user = me.user; state.unread = me.unread || 0; state.config = cfg; state.categories = cats.categories;
  } catch (e) { toast(e.message, true); }
  topRight();
  side();
  render();
  setInterval(poll, 60000);
})();

export { side as refreshSide };
void raw; void esc;
