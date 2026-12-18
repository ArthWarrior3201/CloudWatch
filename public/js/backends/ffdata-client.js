// Small client for FastFlare Data (https://arthwarrior3201.github.io/FastFlare/data.html).
// Every request sends the store's public key (X-FF-Key) and, when signed in, the user's token
// (X-FF-User). The norm* helpers below turn the server's answers into one shape, so if a field
// name differs from what's expected, this is the only place to change.

export class DataError extends Error {
  constructor(status, code, message) { super(message || code || 'FastFlare Data error'); this.status = status; this.code = code; }
}

const MESSAGES = {
  slow_down: 'Too many requests from your network. Please wait a moment and try again.',
  handle_taken: 'That handle is taken.', username_taken: 'That handle is taken.', taken: 'That handle is taken.',
  wrong_password: 'That handle and password don\'t match.', no_such_user: 'That handle and password don\'t match.', signed_out: 'Sign in to do that.',
  bad_login: 'That handle and password don\'t match.', invalid_login: 'That handle and password don\'t match.',
  weak_password: 'Use a password of at least 8 characters.',
  users_only: 'Sign in to do that.', login_required: 'Sign in to do that.',
};

export function createClient({ api, store, key, getToken }) {
  const base = `${String(api).replace(/\/+$/, '')}/data/${encodeURIComponent(store)}`;
  const enc = (name) => String(name).split('/').map(encodeURIComponent).join('/');

  async function req(method, path, body, { timeout = 20000, user = true } = {}) {
    const h = { 'X-FF-Key': key };
    const t = user && getToken && getToken();
    if (t) h['X-FF-User'] = t;
    const opt = { method, headers: h, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(timeout) };
    if (body !== undefined) { h['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    let r;
    try { r = await fetch(base + path, opt); } catch (e) {
      if (e && e.name === 'TimeoutError') throw new DataError(0, 'timeout', 'FastFlare Data took too long to answer.');
      throw new DataError(0, 'offline', 'Could not reach FastFlare Data. Check your connection.');
    }
    const type = r.headers.get('content-type') || '';
    let j = null;
    if (/json/.test(type)) { try { j = await r.json(); } catch { j = null; } }
    else if (r.status !== 204) { j = await r.text().catch(() => null); }
    if (!r.ok) {
      const code = j && j.error;
      if (r.status === 404 && method === 'GET') return null; // missing value/list: treat as empty
      throw new DataError(r.status, code, (j && j.message) || MESSAGES[code] || `FastFlare Data refused the request (${code || r.status}).`);
    }
    return j;
  }

  // ---- shape helpers ----
  const normUser = (u) => (u ? { id: String(u.id ?? u.user ?? u.uid ?? ''), username: u.username ?? u.handle ?? '', name: u.name ?? u.username ?? '' } : null);
  const normItem = (it) => {
    if (!it) return null;
    const value = it.value !== undefined ? it.value : it.data !== undefined ? it.data : it.item;
    return { id: String(it.id ?? it.item ?? ''), value: value ?? {}, by: normUser(it.by), at: it.t ?? it.at ?? it.time ?? (value && value.t) ?? 0 };
  };
  const normItems = (j) => (Array.isArray(j) ? j : (j && (j.items || j.list)) || []).map(normItem).filter(Boolean);
  const normCount = (j) => (j == null ? 0 : typeof j === 'number' ? j : Number(j.value ?? j.count ?? j.n ?? 0) || 0);
  const normSet = (j) => (j == null ? { size: 0, member: false } : {
    size: Number(j.size ?? j.count ?? j.members ?? j.value ?? 0) || 0,
    member: !!(j.member === true || j.isMember || j.in || j.has),
  });

  return {
    base,
    // Accounts
    async signup(username, password, name) { const j = await req('POST', '/users/signup', { username, password, name }, { user: false }); return { user: normUser(j.user || j), token: j.token }; },
    async signin(username, password) { const j = await req('POST', '/users/signin', { username, password }, { user: false }); return { user: normUser(j.user || j), token: j.token }; },
    async me() { try { const j = await req('GET', '/users/me'); return j ? normUser(j.user || j) : null; } catch (e) { if (e.status === 401 || e.status === 403) return null; throw e; } },
    async signout() { try { await req('POST', '/users/signout'); } catch {} },
    // Values (read only with the public key)
    async kv(name) { return req('GET', '/kv/' + enc(name)); },
    // Lists
    async list(name, { limit = 50, before } = {}) {
      const q = new URLSearchParams({ limit: String(limit) }); if (before) q.set('before', before);
      return normItems(await req('GET', `/list/${enc(name)}?${q}`));
    },
    async add(name, value) { const j = await req('POST', '/list/' + enc(name), value); return normItem(j && (j.item || (j.id ? { ...j, value } : j))) || { id: String(j && j.id), value }; },
    async remove(name, id) { return req('DELETE', `/list/${enc(name)}/${encodeURIComponent(id)}`); },
    // Items newer than `after`, oldest first; waits up to `wait` seconds for one to arrive.
    async waitFor(name, after, wait = 25, signal) {
      const q = new URLSearchParams({ wait: String(wait) }); if (after) q.set('after', after);
      const h = { 'X-FF-Key': key }; const t = getToken && getToken(); if (t) h['X-FF-User'] = t;
      const r = await fetch(`${base}/list/${enc(name)}?${q}`, { headers: h, cache: 'no-store', credentials: 'omit', signal });
      if (!r.ok) throw new DataError(r.status, 'wait_failed');
      return normItems(await r.json());
    },
    // Counters
    async count(name) { return normCount(await req('GET', '/count/' + enc(name))); },
    async bump(name, by = 1, extra = {}) { return normCount(await req('POST', '/count/' + enc(name), { by, ...extra })); },
    // Sets
    async set(name, member) { const q = member ? `?member=${encodeURIComponent(member)}` : ''; return normSet(await req('GET', `/set/${enc(name)}${q}`)); },
    async join(name, on = true, member) { const b = { on }; if (member) b.member = member; return normSet(await req('POST', '/set/' + enc(name), b)); },
    // Several reads at once: { kv: [names], counts: [names], sets: [names or {name, member}], lists: [{ name, limit }] }
    async get(q) {
      // Set membership ("has") is reported for the signed-in user, so sets are asked for by name only.
      q = { ...q, sets: (q.sets || []).map((x) => (typeof x === 'string' ? x : x.name)) };
      const j = (await req('POST', '/get', q)) || {};
      const pick = (field, name, i) => { const f = j[field]; if (!f) return undefined; return Array.isArray(f) ? f[i] : f[name]; };
      return {
        kv: Object.fromEntries((q.kv || []).map((n, i) => [n, pick('kv', n, i) ?? null])),
        counts: Object.fromEntries((q.counts || []).map((n, i) => [n, normCount(pick('counts', n, i))])),
        sets: Object.fromEntries((q.sets || []).map((s, i) => { const n = typeof s === 'string' ? s : s.name; return [n, normSet(pick('sets', n, i))]; })),
        lists: Object.fromEntries((q.lists || []).map((l, i) => [l.name, normItems(pick('lists', l.name, i))])),
      };
    },
  };
}
