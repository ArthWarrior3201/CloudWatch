// Live playback: fetch the stream's one-second pieces from CloudWatch in order and feed them to a
// MediaSource. Same method as FastFlare's own Live CDN player: piece 0 carries the header, then we join
// near the live edge at the first WebM cluster / MP4 fragment of a recent piece.

function syncAt(b, mp4, from = 0) {
  for (let i = from; i + 4 <= b.length; i++) {
    if (!mp4 && b[i] === 0x1F && b[i + 1] === 0x43 && b[i + 2] === 0xB6 && b[i + 3] === 0x75) return i;
    if (mp4 && b[i] === 0x6D && b[i + 1] === 0x6F && b[i + 2] === 0x6F && b[i + 3] === 0x66 && i >= 4) return i - 4;
  }
  return -1;
}

export class LivePlayer {
  constructor(video, streamId, { onStatus = () => {}, onEnded = () => {}, onNeedClick = () => {} } = {}) {
    Object.assign(this, { v: video, id: streamId, onStatus, onEnded, onNeedClick });
    this.stopped = false; this.pending = []; this.appended = 0; this.synced = false;
    this.base = `/api/streams/${streamId}`;
  }
  get(seq) { return fetch(`${this.base}/seg/${seq}`, { cache: 'no-store', credentials: 'same-origin' }); }

  async start() {
    const info = await fetch(`${this.base}/state`, { cache: 'no-store' }).then((r) => r.json());
    if (info.ended) { this.onEnded(); return; }
    if (info.last == null || info.last < 0) {
      this.onStatus('Waiting for the broadcast to start sending video…');
      this.retry = setTimeout(() => !this.stopped && this.start().catch(() => {}), 2000);
      return;
    }
    const MS = window.ManagedMediaSource || window.MediaSource;
    const mime = info.mime, mp4 = /mp4/i.test(mime);
    this.mp4 = mp4;
    if (!MS || !MS.isTypeSupported(mime)) {
      const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
      throw new Error(`This browser can't play this live stream (${mime.split(';')[0]}). ${ios && !mp4 ? 'On iPhone, live streams play when the broadcaster uses Safari.' : 'Try Chrome, Edge or Firefox.'}`);
    }
    const ms = new MS();
    if (window.ManagedMediaSource && MS === window.ManagedMediaSource) this.v.disableRemotePlayback = true;
    this.v.srcObject = null;
    this.url = URL.createObjectURL(ms);
    this.v.src = this.url;
    await new Promise((resolve, reject) => {
      ms.addEventListener('sourceopen', async () => {
        try { this.sb = ms.addSourceBuffer(mime); } catch { reject(new Error('This browser can\'t play this live stream.')); return; }
        this.sb.mode = 'segments';
        this.sb.addEventListener('updateend', () => { this.feed(); this.trim(false); if (this.appended && this.v.paused && !this.stopped && !this.userPaused) this.play(); this.edge(false); });
        try {
          const r = await this.get(0);
          if (!r.ok) throw new Error('The broadcast is not available.');
          const b0 = await r.arrayBuffer(), cut = syncAt(new Uint8Array(b0), mp4);
          if (info.last <= 2 || cut < 0) { this.pending.push(b0); this.synced = true; this.appended++; this.seq = 1; }
          else { this.pending.push(b0.slice(0, cut)); this.seq = Math.max(1, info.last - 1); }
          this.feed(); this.loop();
          this.onStatus('');
          resolve();
        } catch (e) { reject(e); }
      }, { once: true });
    });
  }
  feed() {
    if (this.stopped || !this.sb || this.sb.updating || !this.pending.length) return;
    try { this.sb.appendBuffer(this.pending.shift()); } catch (e) {
      if (e.name === 'QuotaExceededError') this.trim(true);
      else { this.onStatus('Playback error. Reconnecting…'); this.restart(); }
    }
  }
  trim(force) {
    try { const v = this.v; if (v.buffered.length && (force || v.currentTime - v.buffered.start(0) > 40) && !this.sb.updating) this.sb.remove(0, Math.max(0, v.currentTime - 10)); } catch {}
  }
  // Keep viewers close to live: if more than 5 s behind, jump to ~1.2 s from the newest frame.
  edge(force) {
    const v = this.v;
    if (!v.buffered.length || this.userPaused) return;
    const end = v.buffered.end(v.buffered.length - 1);
    if (force || end - v.currentTime > 5 || v.currentTime < v.buffered.start(0)) v.currentTime = Math.max(v.buffered.start(0), end - 1.2);
  }
  latency() { const v = this.v; return v.buffered.length ? Math.max(0, v.buffered.end(v.buffered.length - 1) - v.currentTime) : 0; }
  async loop() {
    while (!this.stopped) {
      let r;
      try { r = await this.get(this.seq); } catch { await sleep(1500); continue; }
      if (this.stopped) return;
      if (r.status === 200) {
        const b = await r.arrayBuffer();
        if (!this.synced) {
          const at = syncAt(new Uint8Array(b), this.mp4);
          if (at >= 0) { this.pending.push(at ? b.slice(at) : b); this.synced = true; this.appended++; }
        } else { this.pending.push(b); this.appended++; }
        this.feed(); this.seq++;
        continue;
      }
      if (r.status === 425) { await sleep(350); continue; }
      let j = {}; try { j = await r.json(); } catch {}
      if (r.status === 410 && j.error === 'gone') {
        // We fell more than ~90 s behind: jump forward to the newest piece.
        try { const i = await fetch(`${this.base}/state`, { cache: 'no-store' }).then((x) => x.json()); if (i.ended) break; this.seq = i.last; } catch {}
        continue;
      }
      if (r.status === 404 || r.status === 410) break;
      await sleep(1500);
    }
    if (!this.stopped) { this.stopped = true; this.onEnded(); }
  }
  play() {
    const v = this.v;
    v.play().then(() => this.onNeedClick(false)).catch(() => {
      v.muted = true; this.onNeedClick(true);
      v.play().catch(() => {});
    });
  }
  async restart() {
    this.stop();
    Object.assign(this, { stopped: false, pending: [], appended: 0, synced: false, sb: null });
    try { await this.start(); } catch (e) { this.onStatus(e.message); }
  }
  stop() {
    this.stopped = true; clearTimeout(this.retry);
    try { this.v.pause(); this.v.removeAttribute('src'); this.v.load(); } catch {}
    if (this.url) URL.revokeObjectURL(this.url);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
