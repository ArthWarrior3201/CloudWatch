// Small UI toolkit: escaped HTML templates, icons, formatting, cards, toasts and dialogs.

export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));
export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function val(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(val).join('');
  return esc(v);
}
// html`<b>${userText}</b>` escapes every value; nest html`` results or wrap trusted markup in raw().
// App links are written as href="/watch/ID" and come out as href="#/watch/ID" (hash routes, so the
// app runs as plain files on GitHub Pages). Escaped user text can't contain href=", so only our own
// markup is touched.
const APP_LINK = /href="\/(?![/]|media\/|api\/)/g;
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += val(values[i]) + strings[i + 1];
  return new Raw(out.replace(APP_LINK, 'href="#/'));
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function frag(h) { const t = document.createElement('template'); t.innerHTML = String(h); return t.content; }
export function el(h) { return frag(h).firstElementChild; }

const P = {
  menu: 'M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z',
  search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
  zap: 'M7 2v11h3v9l7-12h-4l4-8z',
  subs: 'M20 8H4V6h16v2zm-2-6H6v2h12V2zm4 10v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zm-6 4-6-3.27v6.53L16 16z',
  live: 'M7.76 16.24C6.67 15.16 6 13.66 6 12s.67-3.16 1.76-4.24l1.42 1.42C8.45 9.9 8 10.9 8 12c0 1.1.45 2.1 1.17 2.83l-1.41 1.41zm8.48 0C17.33 15.16 18 13.66 18 12s-.67-3.16-1.76-4.24l-1.42 1.42C15.55 9.9 16 10.9 16 12c0 1.1-.45 2.1-1.17 2.83l1.41 1.41zM12 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm8 2c0 2.21-.9 4.21-2.35 5.65l1.42 1.42C20.88 17.26 22 14.76 22 12s-1.12-5.26-2.93-7.07l-1.42 1.42A7.94 7.94 0 0 1 20 12zM6.35 6.35 4.93 4.93C3.12 6.74 2 9.24 2 12s1.12 5.26 2.93 7.07l1.42-1.42C4.9 16.21 4 14.21 4 12s.9-4.21 2.35-5.65z',
  fire: 'M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z',
  history: 'M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z',
  like: 'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z',
  dislike: 'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z',
  later: 'M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm.5-13H11v6l5.2 3.2.8-1.3-4.5-2.7V7z',
  playlist: 'M3 10h11v2H3zm0-4h11v2H3zm0 8h7v2H3zm13-1v8l6-4z',
  library: 'M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z',
  upload: 'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4zM14 13h-3v3H9v-3H6v-2h3V8h2v3h3v2z',
  cloudup: 'M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM14 13v4h-4v-4H7l5-5 5 5h-3z',
  bell: 'M12 22c1.1 0 2-.9 2-2h-4a2 2 0 0 0 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z',
  share: 'M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11A2.99 2.99 0 0 0 21 5a3 3 0 1 0-5.91.7L8.04 9.81A2.99 2.99 0 0 0 3 12a3 3 0 0 0 5.04 2.19l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z',
  comment: 'M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18z',
  more: 'M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  up: 'M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z',
  down: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z',
  vol: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
  mute: 'M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z',
  play: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  user: 'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z',
  gear: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  logout: 'M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h8v-2H4V5z',
  studio: 'M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z',
  camera: 'M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z',
  screen: 'M20 18c1.1 0 1.99-.9 1.99-2L22 6c0-1.11-.9-2-2-2H4c-1.11 0-2 .89-2 2v10a2 2 0 0 0 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z',
  theater: 'M19 7H5c-1.1 0-2 .9-2 2v6c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V9c0-1.1-.9-2-2-2zm0 8H5V9h14v6z',
  key: 'M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
  trash: 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  check: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  send: 'M2.01 21 23 12 2.01 3 2 10l15 2-15 2z',
  full: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
  lock: 'M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z',
  link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
  globe: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z',
  mic: 'M12 14c1.66 0 2.99-1.34 2.99-3L15 5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5.3-3c0 3-2.54 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c3.28-.48 6-3.3 6-6.72h-1.7z',
};
export function icon(name, cls = '') { return raw(`<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[name] || ''}"/></svg>`); }
export const LOGO = raw(`<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7aa8ff"/><stop offset="1" stop-color="#4f6bff"/></linearGradient></defs><path fill="url(#lg)" d="M48 52H18C9.7 52 3 45.3 3 37c0-7.4 5.4-13.6 12.5-14.8C18 14 25.6 8 34.5 8 45 8 53.6 16.2 54.4 26.5 59.4 28.6 63 33.5 63 39.2 63 46.3 56.4 52 48 52z"/><path fill="#fff" d="M27 22v24l19-12z"/></svg>`);

// ---- Formatting ----
export function count(n) {
  n = Number(n) || 0;
  if (n < 1000) return String(n);
  const u = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']].find(([d]) => n >= d);
  const v = n / u[0];
  return (v < 10 ? Math.floor(v * 10) / 10 : Math.floor(v)) + u[1];
}
export const plural = (n, w) => `${count(n)} ${w}${n === 1 ? '' : 's'}`;
export function ago(t) {
  const s = Math.max(1, (Date.now() - t) / 1000);
  const steps = [[31536000, 'year'], [2592000, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
  for (const [d, w] of steps) if (s >= d) { const n = Math.floor(s / d); return `${n} ${w}${n > 1 ? 's' : ''} ago`; }
  return 'just now';
}
export function dur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}
export function since(t) { return dur((Date.now() - t) / 1000); }
export function date(t) { return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); }
export function size(n) { return n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB'; }
// Links and timestamps in descriptions and comments (text is escaped first).
export function richText(s, onTime) {
  let h = esc(s);
  h = h.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)"'\]]/g, (u) => `<a class="link" href="${u}" target="_blank" rel="noopener nofollow ugc">${u}</a>`);
  if (onTime) h = h.replace(/(^|\s)((?:\d{1,2}:)?\d{1,2}:\d{2})(?=\s|$)/g, (m, pre, ts) => `${pre}<a class="link" data-seek="${ts.split(':').reduce((a, b) => a * 60 + Number(b), 0)}">${ts}</a>`);
  h = h.replace(/(^|\s)#([\p{L}\p{N}_]{2,30})/gu, (m, pre, tag) => `${pre}<a class="link" href="/search?q=${encodeURIComponent('#' + tag)}">#${tag}</a>`);
  return raw(h);
}

// ---- Pieces ----
const COLORS = ['#e2574c', '#e8833a', '#d4a017', '#3cae5c', '#2a9d8f', '#3b82f6', '#6d5bd0', '#c2410c', '#be185d', '#0e7490'];
export function avatar(ch, size = '') {
  if (!ch) return '';
  if (ch.avatar) return html`<span class="avatar ${size}"><img src="${ch.avatar}" alt="" loading="lazy"></span>`;
  const name = ch.name || ch.handle || '?';
  let h = 0; for (const c of String(ch.handle || name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return html`<span class="avatar ${size}" style="background:${COLORS[h % COLORS.length]}">${[...name][0]}</span>`;
}
export function thumbImg(v) {
  return v.thumb ? html`<img src="${v.thumb}" alt="" loading="lazy">` : html`<div class="noimg">${icon(v.kind === 'zap' ? 'zap' : 'play')}</div>`;
}
export function visIcon(vis) { return vis === 'private' ? icon('lock') : vis === 'unlisted' ? icon('link') : ''; }
export function videoCard(v, { showChannel = true } = {}) {
  const url = v.kind === 'zap' ? `/zaps/${v.id}` : `/watch/${v.id}`;
  return html`<div class="vcard">
    <a href="${url}" class="thumb">${thumbImg(v)}
      ${v.kind === 'zap' ? html`<span class="tl badge zap">${icon('zap')} ZAP</span>` : ''}
      <span class="dur">${dur(v.duration)}</span>
      ${v.position && v.duration ? html`<span class="resume" style="width:${Math.min(100, v.position / v.duration * 100)}%"></span>` : ''}
    </a>
    <div class="vmeta">
      ${showChannel ? html`<a href="/@${v.channel.handle}">${avatar(v.channel, 'md')}</a>` : ''}
      <div class="grow">
        <a href="${url}"><h3 class="clamp2" title="${v.title}">${v.title}</h3></a>
        <div class="sub">${showChannel ? html`<a href="/@${v.channel.handle}">${v.channel.name}</a><br>` : ''}${plural(v.views, 'view')} · ${ago(v.createdAt)} ${v.visibility && v.visibility !== 'public' ? html` · ${visIcon(v.visibility)}` : ''}</div>
      </div>
    </div>
  </div>`;
}
export function listItem(v, extra = '') {
  const url = v.kind === 'zap' ? `/zaps/${v.id}` : `/watch/${v.id}`;
  return html`<div class="litem">
    <a href="${url}" class="thumb">${thumbImg(v)}<span class="dur">${dur(v.duration)}</span>
      ${v.position && v.duration ? html`<span class="resume" style="width:${Math.min(100, v.position / v.duration * 100)}%"></span>` : ''}</a>
    <div class="grow">
      <a href="${url}"><h3 class="clamp2">${v.title}</h3></a>
      <div class="sub muted small">${plural(v.views, 'view')} · ${ago(v.createdAt)}</div>
      <a href="/@${v.channel.handle}" class="row muted small" style="margin:8px 0">${avatar(v.channel, 'sm')} ${v.channel.name}</a>
      ${v.description ? html`<div class="muted small clamp2">${v.description}</div>` : ''}
      ${extra}
    </div>
  </div>`;
}
export function relatedItem(v) {
  return html`<div class="litem">
    <a href="/watch/${v.id}" class="thumb">${thumbImg(v)}<span class="dur">${dur(v.duration)}</span></a>
    <div class="grow"><a href="/watch/${v.id}"><h3 class="clamp2">${v.title}</h3></a>
      <div class="sub"><a href="/@${v.channel.handle}">${v.channel.name}</a><br>${plural(v.views, 'view')} · ${ago(v.createdAt)}</div></div>
  </div>`;
}
export function zapCard(v) {
  return html`<a class="zcard" href="/zaps/${v.id}"><div class="zthumb">${thumbImg(v)}</div><h3 class="clamp2">${v.title}</h3><div class="muted small">${plural(v.views, 'view')}</div></a>`;
}
export function liveCard(s) {
  return html`<div class="vcard live-tile">
    <a href="/live/${s.id}" class="thumb">${s.channel.avatar ? html`<img src="${s.channel.avatar}" alt="" style="filter:blur(18px) brightness(.55);transform:scale(1.2)">` : html`<span class="big">LIVE</span>`}
      ${s.status === 'live' ? html`<span class="tl badge live">LIVE</span><span class="dur">${plural(s.viewers, 'watching')}</span>` : html`<span class="tl badge">REPLAY</span><span class="dur">${s.endedAt ? dur((s.endedAt - s.startedAt) / 1000) : ''}</span>`}</a>
    <div class="vmeta"><a href="/@${s.channel.handle}">${avatar(s.channel, 'md')}</a>
      <div class="grow"><a href="/live/${s.id}"><h3 class="clamp2">${s.title}</h3></a>
        <div class="sub"><a href="/@${s.channel.handle}">${s.channel.name}</a><br>${s.status === 'live' ? 'Started' : 'Streamed'} ${ago(s.startedAt)}</div></div></div>
  </div>`;
}
export function emptyState(ic, title, text, action = '') {
  return html`<div class="empty">${icon(ic)}<h2>${title}</h2><p>${text}</p>${action}</div>`;
}
export const spinner = () => html`<div class="spinner"></div>`;

// ---- Toasts and dialogs ----
export function toast(msg, bad = false) {
  const t = el(html`<div class="toast ${bad ? 'bad' : ''}">${msg}</div>`);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 3500);
}
export function modal(content, { wide = false, onClose } = {}) {
  const wrap = el(html`<div class="modal-wrap"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${content}</div></div>`);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', key); onClose && onClose(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  document.addEventListener('keydown', key);
  document.body.append(wrap);
  const box = wrap.firstElementChild;
  $$('[data-close]', box).forEach((b) => (b.onclick = close));
  const first = $('input, textarea, select', box); if (first) setTimeout(() => first.focus(), 30);
  return { box, close };
}
export function confirmBox(title, text, okLabel = 'Delete', danger = true) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(html`<h2>${title}</h2><p class="muted">${text}</p><div class="actions"><button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${okLabel}</button></div>`,
      { onClose: () => { if (!done) resolve(false); } });
    $('[data-ok]', m.box).onclick = () => { done = true; m.close(); resolve(true); };
  });
}
export function copy(text) {
  navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard'), () => toast('Could not copy', true));
}
