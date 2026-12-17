import { apiUrl } from './api.js';
// Live and replay playback for FastFlare Live CDN streams (fetched through CloudWatch).
// FastFlare keeps every one-second piece of a stream (for 30 days), so viewers can rewind to the
// start while it's live, and watch the whole thing as a recording once it ends. Same method as
// FastFlare's own player: piece 0 carries the header; to start anywhere else we send the header,
// then pieces from the first WebM cluster / MP4 fragment onwards.

function syncAt(b, mp4) {
  for (let i = 0; i + 4 <= b.length; i++) {
    if (!mp4 && b[i] === 0x1F && b[i + 1] === 0x43 && b[i + 2] === 0xB6 && b[i + 3] === 0x75) return i;
    if (mp4 && b[i] === 0x6D && b[i + 1] === 0x6F && b[i + 2] === 0x6F && b[i + 3] === 0x66 && i >= 4) return i - 4;
  }
  return -1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class LivePlayer {
  // cb: onStatus(text), onEnded(), onNeedClick(bool), onInfo(info)
  // cb.source = { api, id, key }: read the pieces straight from FastFlare Live CDN with the stream's
  // key (no CloudWatch server). Without it, pieces come through the CloudWatch API.
  constructor(video, streamId, cb = {}) {
    this.v = video; this.id = streamId; this.cb = cb;
    const src = cb.source;
    this.direct = !!(src && src.api && src.id && src.key);
    this.base = this.direct ? `${src.api.replace(/\/+$/, '')}/cdn/live/${src.id}` : apiUrl(`/api/streams/${streamId}`);
    this.headers = this.direct ? { 'X-FF-Key': src.key } : {};
    this.gen = 0; this.stopped = false; this.pending = []; this.synced = false; this.seekTo = null; this.seq = 1;
  }
  get(seq) {
    return fetch(this.direct ? `${this.base}/${seq}` : `${this.base}/seg/${seq}`, { headers: this.headers, cache: 'no-store', credentials: 'omit' });
  }
  async getInfo() {
    const r = await fetch(this.direct ? this.base : `${this.base}/state`, { headers: this.headers, cache: 'no-store', credentials: 'omit' });
    const j = await r.json().catch(() => ({}));
    // FastFlare answers 404 once a recording is past its 30 days (or never existed).
    if (this.direct && r.status === 404) return { ended: true, gone: true };
    if (!r.ok) throw new Error(j.message || (j.error === 'invalid_key' ? 'The stream key was refused.' : 'This stream is not available.'));
    return j;
  }
  get ended() { return !!(this.info && this.info.ended); }
  total() { const t = this.info && this.info.times; return t && t.length ? t[t.length - 1] / 1000 : 0; }
  bufEnd() { const v = this.v; return v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0; }
  length() { return Math.max(this.total(), this.bufEnd()); }
  atEdge() { return !this.ended && !!this.info && this.seq >= this.info.last - 1 && this.bufEnd() - this.v.currentTime < 4; }
  latency() { return Math.max(0, this.bufEnd() - this.v.currentTime); }

  async start() {
    const info = await this.getInfo();
    this.info = info;
    if (info.gone) { this.cb.onStatus && this.cb.onStatus('This recording has expired. FastFlare keeps live recordings for 30 days.'); return; }
    if (info.last == null || info.last < 0) {
      if (info.ended) { this.cb.onStatus && this.cb.onStatus('This broadcast ended before sending any video.'); return; }
      this.cb.onStatus && this.cb.onStatus('Waiting for the broadcast to start sending video…');
      this.retry = setTimeout(() => !this.stopped && this.start().catch((e) => this.cb.onStatus && this.cb.onStatus(e.message)), 2000);
      return;
    }
    const MS = window.ManagedMediaSource || window.MediaSource;
    const mime = info.mime; this.mp4 = /mp4/i.test(mime);
    if (!MS || !MS.isTypeSupported(mime)) {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      throw new Error(`This browser can't play this stream (${mime.split(';')[0]}). ${ios && !this.mp4 ? 'On iPhone, live streams play when the broadcaster uses Safari.' : 'Try Chrome, Edge or Firefox.'}`);
    }
    const ms = this.ms = new MS();
    if (window.ManagedMediaSource && MS === window.ManagedMediaSource) this.v.disableRemotePlayback = true;
    this.v.srcObject = null;
    this.url = URL.createObjectURL(ms);
    this.v.src = this.url;
    this.cb.onInfo && this.cb.onInfo(info);
    // Refresh the stream's length (and notice when it ends) every 3 s while live.
    this.poll = setInterval(async () => {
      if (this.ended || this.stopped) return;
      try { this.info = await this.getInfo(); this.cb.onInfo && this.cb.onInfo(this.info); if (this.ended) this.cb.onEnded && this.cb.onEnded(true); } catch {}
    }, 3000);
    this.ui = setInterval(() => this.trim(false), 1000);

    await new Promise((resolve, reject) => {
      ms.addEventListener('sourceopen', async () => {
        try { this.sb = ms.addSourceBuffer(mime); } catch { reject(new Error('This browser can\'t play this stream.')); return; }
        this.sb.mode = 'segments';
        this.sb.addEventListener('updateend', () => {
          const v = this.v;
          if (this.seekTo !== null && v.buffered.length) {
            const s0 = v.buffered.start(0);
            if (this.seekTo === undefined) this.seekTo = null;
            // Piece times are when FastFlare received each piece, which can run ahead of the video's own
            // clock if the broadcaster's upload fell behind: never jump past what's loaded.
            else { v.currentTime = Math.min(Math.max(this.seekTo, s0), Math.max(s0, this.bufEnd() - 0.25)); this.seekTo = null; }
          }
          if (!this.ended && this.seekTo === null && v.buffered.length && v.currentTime < v.buffered.start(0)) v.currentTime = v.buffered.start(0);
          this.feed();
          if (v.paused && this.synced && !this.userPaused && !this.stopped) this.play();
        });
        try {
          const r = await this.get(0);
          if (!r.ok) throw new Error('The broadcast is not available.');
          const b0 = await r.arrayBuffer(), cut = syncAt(new Uint8Array(b0), this.mp4);
          this.whole = b0; this.header = cut > 0 ? b0.slice(0, cut) : b0;
          if (info.ended) this.loadFrom(1, 0);
          else if (info.last <= 2 || cut < 0) this.loadFrom(1, undefined); // join at the live edge
          else this.loadFrom(Math.max(1, info.last - 1), undefined);
          this.cb.onStatus && this.cb.onStatus('');
          resolve();
        } catch (e) { reject(e); }
      }, { once: true });
    });
  }
  feed() {
    if (this.stopped || !this.sb || this.sb.updating || !this.pending.length) return;
    try { this.sb.appendBuffer(this.pending.shift()); } catch (e) {
      if (e.name === 'QuotaExceededError') { this.trim(true); setTimeout(() => this.feed(), 300); }
      else { this.cb.onStatus && this.cb.onStatus('Playback error. Reload the page to reconnect.'); this.stop(); }
    }
  }
  trim(force) {
    try { const v = this.v; if (!this.sb.updating && v.buffered.length && (force || v.currentTime - v.buffered.start(0) > 60)) this.sb.remove(0, Math.max(0.1, v.currentTime - 20)); } catch {}
  }
  // Start (or restart after a seek) from piece `seq`.
  loadFrom(seq, at) {
    const g = ++this.gen;
    this.pending = []; this.synced = false; this.seq = seq; this.seekTo = at;
    const go = () => {
      if (g !== this.gen || this.stopped) return;
      if (this.sb.updating) { setTimeout(go, 50); return; }
      try { if (this.ms.readyState === 'open') this.sb.abort(); } catch {}
      try { if (this.v.buffered.length) this.sb.remove(0, Infinity); } catch {}
      const after = () => {
        if (g !== this.gen) return;
        if (seq <= 1) { this.pending.push(this.whole); this.synced = true; this.seq = 1; } else this.pending.push(this.header);
        this.feed(); this.pull(g);
      };
      if (this.sb.updating) this.sb.addEventListener('updateend', after, { once: true }); else after();
    };
    go();
  }
  // Fetch pieces in order: up to the newest while live; up to 30 s ahead of the playhead otherwise.
  async pull(g) {
    while (g === this.gen && !this.stopped) {
      if (this.ended && this.seq > this.info.last) {
        // Everything is fetched: once the last piece is appended, mark the end so the video can finish.
        if (this.pending.length || this.sb.updating) { await sleep(200); continue; }
        try { if (this.ms.readyState === 'open') this.ms.endOfStream(); } catch {}
        return;
      }
      if (this.synced && this.bufEnd() - this.v.currentTime > 30) { await sleep(500); continue; }
      const seq = this.seq;
      let r;
      try { r = await this.get(seq); } catch { await sleep(1500); continue; }
      if (g !== this.gen) return;
      if (r.status === 200) {
        const b = await r.arrayBuffer();
        if (g !== this.gen) return;
        if (!this.synced) {
          const at = syncAt(new Uint8Array(b), this.mp4);
          if (at >= 0) { this.pending.push(at ? b.slice(at) : b); this.synced = true; }
        } else this.pending.push(b);
        this.seq = seq + 1; this.feed();
        continue;
      }
      if (r.status === 425) { await sleep(300); continue; }
      if (r.status === 410 || r.status === 404) {
        try { this.info = await this.getInfo(); this.cb.onInfo && this.cb.onInfo(this.info); } catch {}
        if (this.ended) { this.cb.onEnded && this.cb.onEnded(true); continue; }
        await sleep(1000); continue;
      }
      await sleep(1500);
    }
  }
  // Seek to t seconds: within what's loaded just move; otherwise reload from the piece at that time.
  seek(t) {
    const v = this.v;
    t = Math.max(0, Math.min(t, this.total()));
    for (let i = 0; i < v.buffered.length; i++) if (t >= v.buffered.start(i) && t <= v.buffered.end(i) - 0.3) { v.currentTime = t; return; }
    const times = this.info.times || [];
    let seq = 1;
    while (seq < times.length - 1 && times[seq] / 1000 < t) seq++;
    this.loadFrom(Math.max(1, seq - 2), t);
  }
  goLive() {
    if (this.ended || !this.info) return;
    this.userPaused = false;
    if (this.bufEnd() > 0 && this.seq >= this.info.last - 1) { this.v.currentTime = Math.max(this.v.buffered.start(0), this.bufEnd() - 1.5); }
    else this.loadFrom(Math.max(1, this.info.last - 1), null);
    this.play();
  }
  play() {
    const v = this.v;
    v.play().then(() => this.cb.onNeedClick && this.cb.onNeedClick(false)).catch(() => {
      v.muted = true; this.cb.onNeedClick && this.cb.onNeedClick(true);
      v.play().catch(() => {});
    });
  }
  stop() {
    this.stopped = true; this.gen++;
    clearTimeout(this.retry); clearInterval(this.poll); clearInterval(this.ui);
    try { this.v.pause(); this.v.removeAttribute('src'); this.v.load(); } catch {}
    if (this.url) URL.revokeObjectURL(this.url);
  }
}
