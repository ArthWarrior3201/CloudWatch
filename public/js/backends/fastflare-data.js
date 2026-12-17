// CloudWatch on FastFlare Data (no CloudWatch server). Selected with BACKEND: 'fastflare-data' in
// config.js. Every call the app makes is listed below; each one gets implemented on FastFlare Data
// once its API (data.html) is published. See docs/DATA-CONTRACT.md for what each needs.
//
// A handler gets ({ params, query, body, ff }) and returns the same JSON shape the CloudWatch server
// returns for that call, so no page has to change. Media are returned as FastFlare addresses that
// the service worker plays (see ffMediaUrl in ../ff-media.js).

const NOT_READY = () => { const e = new Error('This part of CloudWatch is waiting for FastFlare Data.'); e.status = 501; e.code = 'not_ready'; throw e; };

export const routes = [
  // Accounts
  ['POST', '/api/auth/signup', NOT_READY], ['POST', '/api/auth/login', NOT_READY], ['POST', '/api/auth/logout', NOT_READY],
  ['GET', '/api/me', NOT_READY], ['PATCH', '/api/me', NOT_READY], ['DELETE', '/api/me', NOT_READY], ['POST', '/api/me/password', NOT_READY],
  // Site settings (no FastFlare Data needed)
  ['GET', '/api/config', ({ ff }) => ({ fastflare: ff, maxZapSeconds: 180 })],
  ['GET', '/api/categories', () => ({ categories: ['Film & Animation', 'Music', 'Gaming', 'Education', 'Science & Technology', 'Sports', 'Travel & Events', 'Comedy', 'Entertainment', 'News & Politics', 'How-to & Style', 'People & Blogs', 'Pets & Animals', 'Autos & Vehicles', 'Other'] })],
  // Files: the browser uploads to FastFlare CDN, then records bundle + key here
  ['POST', '/api/assets', NOT_READY],
  // Videos and Zaps
  ['POST', '/api/videos', NOT_READY], ['GET', '/api/videos/:id', NOT_READY], ['PATCH', '/api/videos/:id', NOT_READY], ['DELETE', '/api/videos/:id', NOT_READY],
  ['GET', '/api/videos/:id/key', NOT_READY], ['GET', '/api/videos/:id/related', NOT_READY],
  ['POST', '/api/videos/:id/react', NOT_READY], ['POST', '/api/videos/:id/view', NOT_READY], ['POST', '/api/videos/:id/progress', NOT_READY], ['POST', '/api/videos/:id/watch-later', NOT_READY],
  // Comments
  ['GET', '/api/videos/:id/comments', NOT_READY], ['POST', '/api/videos/:id/comments', NOT_READY],
  ['DELETE', '/api/comments/:id', NOT_READY], ['POST', '/api/comments/:id/like', NOT_READY],
  // Channels and subscriptions
  ['GET', '/api/channels/:handle', NOT_READY], ['GET', '/api/channels/:handle/videos', NOT_READY], ['GET', '/api/channels/:handle/playlists', NOT_READY],
  ['GET', '/api/channels/:handle/streams', NOT_READY], ['POST', '/api/channels/:id/subscribe', NOT_READY], ['GET', '/api/me/subscriptions', NOT_READY],
  // Feeds, search, library
  ['GET', '/api/feed/home', NOT_READY], ['GET', '/api/feed/trending', NOT_READY], ['GET', '/api/feed/subscriptions', NOT_READY], ['GET', '/api/feed/zaps', NOT_READY],
  ['GET', '/api/search', NOT_READY], ['GET', '/api/me/library', NOT_READY], ['DELETE', '/api/me/history', NOT_READY],
  // Playlists
  ['GET', '/api/me/playlists', NOT_READY], ['POST', '/api/playlists', NOT_READY], ['GET', '/api/playlists/:id', NOT_READY],
  ['POST', '/api/playlists/:id/items', NOT_READY], ['DELETE', '/api/playlists/:id', NOT_READY],
  // Notifications and Studio
  ['GET', '/api/notifications', NOT_READY], ['POST', '/api/notifications/read', NOT_READY], ['GET', '/api/studio', NOT_READY],
  // Live: the broadcaster starts the stream on FastFlare Live CDN itself; Data keeps the record,
  // chat, likes and viewer counts. Playback goes straight to FastFlare (LivePlayer source).
  ['GET', '/api/live', NOT_READY], ['POST', '/api/streams', NOT_READY], ['GET', '/api/streams/:id', NOT_READY], ['PATCH', '/api/streams/:id', NOT_READY],
  ['POST', '/api/streams/:id/beat', NOT_READY], ['POST', '/api/streams/:id/end', NOT_READY], ['POST', '/api/streams/:id/like', NOT_READY],
  ['POST', '/api/streams/:id/chat', NOT_READY], ['DELETE', '/api/streams/:id/chat/:msg', NOT_READY],
];

const compiled = routes.map(([m, p, fn]) => {
  const names = [];
  const re = new RegExp('^' + p.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
  return { m, re, names, fn };
});

export async function handle(method, url, body, ff) {
  const u = new URL(url, 'http://x');
  for (const r of compiled) {
    if (r.m !== method) continue;
    const mm = u.pathname.match(r.re);
    if (!mm) continue;
    const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(mm[i + 1])]));
    return r.fn({ params, query: u.searchParams, body, ff });
  }
  const e = new Error('Unknown request ' + method + ' ' + u.pathname); e.status = 404; e.code = 'not_found'; throw e;
}
