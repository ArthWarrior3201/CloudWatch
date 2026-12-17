import { state, get, post, patch, del, uploadToFastFlare, resizeImage } from '../api.js';
import { html, $, $$, icon, count, plural, date, dur, size, ago, spinner, toast, modal, confirmBox, emptyState, visIcon } from '../ui.js';
import { go } from '../app.js';

const set = (n, h) => { n.innerHTML = String(h); };
const VIDEO_RE = /\.(mp4|m4v|webm|mov|mkv|ogv)$/i;

// ---------------------------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------------------------
export async function upload(ctx) {
  ctx.title('Upload');
  if (ctx.needLogin(ctx, 'upload')) return;
  let kind = ctx.query.get('zap') ? 'zap' : 'video';
  set(ctx.app, html`<div class="page-title">${icon('cloudup')}<h1>Upload</h1></div>
    <div class="drop" id="drop" tabindex="0">${icon('cloudup')}<h2>Drag and drop a video, or click to choose</h2>
      <p class="muted">MP4 (H.264) plays everywhere. WebM, MOV and MKV work in most browsers.<br>Files go straight to FastFlare CDN, where they're encrypted. Zaps are vertical videos up to 3 minutes.</p>
      <button class="btn primary">Select file</button><input type="file" id="pick" accept="video/*,.mkv,.mov" hidden></div>
    <div id="form" class="hidden"></div>`);
  const pick = $('#pick'), drop = $('#drop');
  drop.onclick = () => pick.click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); } };
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => choose(e.dataTransfer.files[0]));
  pick.onchange = () => choose(pick.files[0]);

  let job = null;
  ctx.onLeave(() => { if (job && !job.done) { job.abort(); toast('Upload cancelled'); } if (job && job.url) URL.revokeObjectURL(job.url); });
  const warn = (e) => { if (job && !job.done) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', warn);
  ctx.onLeave(() => window.removeEventListener('beforeunload', warn));

  async function choose(file) {
    if (!file) return;
    if (!VIDEO_RE.test(file.name) && !/^video\//.test(file.type)) { toast('Choose a video file (MP4, WebM, MOV or MKV).', true); return; }
    drop.classList.add('hidden');
    const url = URL.createObjectURL(file);
    job = { file, url, asset: null, done: false, thumbs: [], thumb: 0, meta: { duration: 0, width: 0, height: 0 } };
    const form = $('#form'); form.classList.remove('hidden');
    set(form, html`<div class="upload-grid">
      <div class="card">
        <div class="kind-pick"><button data-kind="video" class="${kind === 'video' ? 'on' : ''}"><b>${icon('library')} Video</b><span class="muted small">Any length, any shape</span></button>
          <button data-kind="zap" class="${kind === 'zap' ? 'on' : ''}"><b>${icon('zap')} Zap</b><span class="muted small">Vertical, up to 3 minutes</span></button></div>
        <div class="form-msg err" id="kmsg"></div>
        <label class="field"><span>Title (required)</span><input id="t" maxlength="100" value="${file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')}"></label>
        <label class="field"><span>Description</span><textarea id="d" maxlength="5000" rows="5" placeholder="Tell viewers about your video. Links, #hashtags and timestamps like 1:23 become clickable."></textarea></label>
        <div class="field"><span class="muted small" style="font-weight:600">Thumbnail</span><div class="thumb-pick" id="tp" style="margin-top:6px"><button disabled>Making previews…</button></div>
          <input type="file" id="tcustom" accept="image/png,image/jpeg,image/webp" hidden></div>
        <div class="row gap16 wrap">
          <label class="field grow"><span>Tags (comma separated)</span><input id="tags" placeholder="music, live, tutorial"></label>
          <label class="field grow"><span>Category</span><select id="cat">${state.categories.map((c) => html`<option ${c === 'Entertainment' ? 'selected' : ''}>${c}</option>`)}</select></label>
          <label class="field grow"><span>Visibility</span><select id="vis"><option value="public">Public</option><option value="unlisted">Unlisted (link only)</option><option value="private">Private (only you)</option></select></label>
        </div>
      </div>
      <div>
        <div class="card">
          <video class="preview-video" id="pv" src="${url}" controls muted playsinline></video>
          <div style="margin-top:12px"><b class="ellipsis" style="display:block">${file.name}</b><span class="muted small" id="meta">${size(file.size)}</span></div>
          <div class="progress" style="margin-top:12px"><div id="bar"></div></div>
          <div class="small muted" id="up" style="margin-top:6px">Starting upload to FastFlare…</div>
          <div class="row" style="margin-top:16px"><button class="btn ghost" id="cancel">Cancel</button><span class="grow"></span><button class="btn primary" id="pub" disabled>Publish</button></div>
        </div>
      </div></div>`);
    $$('[data-kind]', form).forEach((b) => (b.onclick = () => { kind = b.dataset.kind; $$('[data-kind]', form).forEach((x) => x.classList.toggle('on', x === b)); checkKind(); }));
    $('#cancel').onclick = () => { if (!job.done) job.abort(); go('/upload' + (kind === 'zap' ? '?zap=1' : ''), { replace: true }); };

    // Read length and shape, and suggest Zap for short vertical videos.
    const probe = document.createElement('video');
    probe.preload = 'metadata'; probe.muted = true; probe.src = url;
    probe.onloadedmetadata = () => {
      job.meta = { duration: probe.duration || 0, width: probe.videoWidth, height: probe.videoHeight };
      set($('#meta'), html`${size(file.size)} · ${dur(job.meta.duration)} · ${job.meta.width}×${job.meta.height}`);
      if (!ctx.query.get('zap') && job.meta.duration && job.meta.duration <= 180 && job.meta.height > job.meta.width) {
        kind = 'zap'; $$('[data-kind]', form).forEach((x) => x.classList.toggle('on', x.dataset.kind === 'zap'));
        toast('This looks like a Zap, so we picked Zap for you.');
      }
      checkKind();
      makeThumbs(probe).catch(() => thumbsFailed());
    };
    probe.onerror = () => { thumbsFailed(); set($('#meta'), html`${size(file.size)} · this browser can't preview this format`); };

    // Upload straight to FastFlare while the details are filled in.
    const t0 = Date.now();
    const up = uploadToFastFlare(file, { video: true, onProgress: (p, loaded) => {
      $('#bar').style.width = (p * 100) + '%';
      const secs = (Date.now() - t0) / 1000, rate = loaded / Math.max(1, secs), left = (file.size - loaded) / Math.max(1, rate);
      $('#up').textContent = p >= 1 ? 'Encrypting on FastFlare…' : `Uploading ${Math.round(p * 100)}% · ${size(rate)}/s · about ${dur(left)} left`;
    } });
    job.abort = up.abort;
    up.promise.then((r) => {
      job.asset = r.asset; job.done = true;
      $('#bar').style.width = '100%'; $('#bar').style.background = 'var(--ok)';
      set($('#up'), html`<span class="ok">${icon('check')} Uploaded and encrypted on FastFlare.</span>`);
      checkKind();
    }).catch((e) => {
      job.done = true;
      if (!ctx.alive()) return;
      $('#bar').style.background = 'var(--live)';
      set($('#up'), html`<span class="err">${e.message}</span>`);
    });
    $('#pub').onclick = publish;
  }

  function checkKind() {
    const m = job.meta, bad = kind === 'zap' && m.duration > 180.5;
    $('#kmsg').textContent = bad ? `Zaps can be up to 3 minutes. This video is ${dur(m.duration)}, so upload it as a Video.` : kind === 'zap' && m.width > m.height ? 'Tip: Zaps look best vertical (9:16).' : '';
    $('#kmsg').className = 'form-msg ' + (bad ? 'err' : 'muted');
    $('#pub').disabled = !job.asset || bad;
  }

  async function makeThumbs(v) {
    const d = v.duration;
    if (!d || !isFinite(d)) throw new Error('no duration');
    for (const f of [0.15, 0.5, 0.85]) {
      v.currentTime = Math.min(d - 0.1, d * f);
      await new Promise((r, j) => { v.onseeked = r; v.onerror = j; setTimeout(r, 4000); });
      const scale = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      if (blob) job.thumbs.push({ blob, url: URL.createObjectURL(blob) });
    }
    drawThumbs();
  }
  function thumbsFailed() { drawThumbs(); }
  function drawThumbs() {
    if (!ctx.alive()) return;
    set($('#tp'), html`${job.thumbs.map((t, i) => html`<button data-t="${i}" class="${job.thumb === i ? 'on' : ''}"><img src="${t.url}" alt=""></button>`)}<button data-custom>${icon('upload')} Upload</button>`);
    $$('[data-t]').forEach((b) => (b.onclick = () => { job.thumb = Number(b.dataset.t); drawThumbs(); }));
    $('[data-custom]').onclick = () => $('#tcustom').click();
    $('#tcustom').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const blob = await resizeImage(f, 1280, 1280); job.thumbs.push({ blob, url: URL.createObjectURL(blob) }); job.thumb = job.thumbs.length - 1; drawThumbs(); }
      catch { toast('That image could not be read.', true); }
    };
  }

  async function publish() {
    const b = $('#pub'); b.disabled = true; b.textContent = 'Publishing…';
    try {
      let thumbAsset = null;
      const t = job.thumbs[job.thumb];
      if (t) thumbAsset = (await uploadToFastFlare(t.blob, { name: 'thumbnail.jpg' }).promise).asset;
      const r = await post('/api/videos', {
        videoAsset: job.asset, thumbAsset, kind, title: $('#t').value, description: $('#d').value, tags: $('#tags').value,
        category: $('#cat').value, visibility: $('#vis').value, duration: job.meta.duration, width: job.meta.width, height: job.meta.height,
      });
      job = null;
      toast(kind === 'zap' ? 'Your Zap is live!' : 'Your video is published!');
      go(kind === 'zap' ? `/zaps/${r.id}` : `/watch/${r.id}`);
    } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = 'Publish'; }
  }
}

// ---------------------------------------------------------------------------------------------
// Studio
// ---------------------------------------------------------------------------------------------
export async function studio(ctx) {
  ctx.title('Studio');
  if (ctx.needLogin(ctx, 'open Studio')) return;
  set(ctx.app, spinner());
  const d = await get('/api/studio');
  if (!ctx.alive()) return;
  let tab = ctx.query.get('tab') || 'video';
  const t = d.totals;
  set(ctx.app, html`<div class="page-title">${icon('studio')}<h1 class="grow">Channel content</h1><a class="btn primary" href="/upload">${icon('upload')} Upload</a><a class="btn live" href="/golive">${icon('live')} Go live</a></div>
    <div class="stat-row">
      <div class="stat"><b>${count(t.subscribers)}</b><span>Subscribers (+${t.newSubscribers28d} in 28 days)</span></div>
      <div class="stat"><b>${count(t.views)}</b><span>Total views</span></div>
      <div class="stat"><b>${count(t.likes)}</b><span>Likes</span></div>
      <div class="stat"><b>${count(t.comments)}</b><span>Comments</span></div>
      <div class="stat"><b>${t.videos}</b><span>Videos and Zaps</span></div>
    </div>
    <div class="tabs"><button data-tab="video">Videos</button><button data-tab="zap">Zaps</button><button data-tab="live">Live</button></div>
    <div id="tabc"></div>`);
  const draw = () => {
    $$('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const box = $('#tabc');
    if (tab === 'live') {
      set(box, d.streams.length ? html`<table class="studio"><tr><th>Stream</th><th>Status</th><th>Started</th><th>Peak viewers</th><th>Likes</th></tr>
        ${d.streams.map((s) => html`<tr><td><a href="/live/${s.id}"><b>${s.title}</b></a><div class="muted small">${s.status === 'live' ? '' : s.replay ? 'Replay available' : 'Replay expired'}</div></td><td>${s.status === 'live' ? html`<span class="badge live">LIVE</span>` : 'Ended'}</td><td>${date(s.startedAt)}<div class="muted small">${s.endedAt ? 'for ' + dur((s.endedAt - s.startedAt) / 1000) : ''}</div></td><td>${s.peakViewers}</td><td>${s.likes}</td></tr>`)}</table>`
        : emptyState('live', 'No streams yet', 'Your streams and their replays (kept 30 days) show up here.', html`<a class="btn live" href="/golive">Go live</a>`));
      return;
    }
    const list = d.videos.filter((v) => v.kind === tab);
    set(box, list.length ? html`<div style="overflow-x:auto"><table class="studio"><tr><th>${tab === 'zap' ? 'Zap' : 'Video'}</th><th>Visibility</th><th>Date</th><th>Views</th><th>Comments</th><th>Likes</th><th></th></tr>
      ${list.map((v) => html`<tr data-id="${v.id}"><td><div class="row"><a class="thumb" href="${v.kind === 'zap' ? '/zaps/' : '/watch/'}${v.id}">${v.thumb ? html`<img src="${v.thumb}" alt="">` : ''}<span class="dur">${dur(v.duration)}</span></a><div class="grow" style="min-width:160px"><b class="clamp2">${v.title}</b><div class="muted small clamp2">${v.description || 'Add a description'}</div></div></div></td>
        <td><span class="row small">${visIcon(v.visibility) || icon('globe')} ${v.visibility}</span></td><td class="small">${date(v.createdAt)}</td><td>${count(v.views)}</td><td>${count(v.comments)}</td>
        <td>${count(v.likes)}<div class="muted small">${v.likes + v.dislikes ? Math.round(v.likes / (v.likes + v.dislikes) * 100) + '% liked' : ''}</div></td>
        <td><div class="row"><button class="icon-btn" data-edit title="Edit">${icon('edit')}</button><button class="icon-btn" data-del title="Delete">${icon('trash')}</button></div></td></tr>`)}</table></div>`
      : emptyState(tab === 'zap' ? 'zap' : 'library', tab === 'zap' ? 'No Zaps yet' : 'No videos yet', 'Upload one and it shows up here.', html`<a class="btn primary" href="/upload${tab === 'zap' ? '?zap=1' : ''}">Upload</a>`));
    $$('[data-edit]', box).forEach((b) => (b.onclick = () => editVideo(d.videos.find((v) => v.id === b.closest('tr').dataset.id), () => studio(ctx))));
    $$('[data-del]', box).forEach((b) => (b.onclick = async () => {
      const v = d.videos.find((x) => x.id === b.closest('tr').dataset.id);
      if (!await confirmBox('Delete permanently?', `"${v.title}" and its views, likes and comments will be deleted. CloudWatch forgets its decryption key, so the encrypted copy on FastFlare can never be opened again.`, 'Delete forever')) return;
      try { await del('/api/videos/' + v.id); d.videos = d.videos.filter((x) => x.id !== v.id); toast('Deleted'); draw(); } catch (e) { toast(e.message, true); }
    }));
  };
  $$('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; history.replaceState(null, '', '#/studio?tab=' + tab); draw(); }));
  draw();
}

function editVideo(v, done) {
  const m = modal(html`<h2>Edit ${v.kind === 'zap' ? 'Zap' : 'video'}</h2>
    <label class="field"><span>Title</span><input id="et" maxlength="100" value="${v.title}"></label>
    <label class="field"><span>Description</span><textarea id="ed" maxlength="5000" rows="6">${v.description}</textarea></label>
    <label class="field"><span>Tags</span><input id="etg" value="${v.tags}"></label>
    <div class="row gap16 wrap"><label class="field grow"><span>Category</span><select id="ec">${state.categories.map((c) => html`<option ${c === v.category ? 'selected' : ''}>${c}</option>`)}</select></label>
      <label class="field grow"><span>Visibility</span><select id="ev">${['public', 'unlisted', 'private'].map((x) => html`<option value="${x}" ${x === v.visibility ? 'selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`)}</select></label></div>
    <div class="field"><span class="muted small" style="font-weight:600">Thumbnail</span><div class="row" style="margin-top:6px"><span class="thumb" style="width:160px" id="eth">${v.thumb ? html`<img src="${v.thumb}" alt="">` : ''}</span><button class="btn sm" id="ethb">${icon('upload')} Change</button><input type="file" id="ethf" accept="image/*" hidden></div></div>
    <div class="form-msg err" id="em"></div>
    <div class="actions"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="es">Save</button></div>`, { wide: true });
  let newThumb = null;
  $('#ethb', m.box).onclick = () => $('#ethf', m.box).click();
  $('#ethf', m.box).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    newThumb = await resizeImage(f, 1280, 1280);
    set($('#eth', m.box), html`<img src="${URL.createObjectURL(newThumb)}" alt="">`);
  };
  $('#es', m.box).onclick = async () => {
    const b = $('#es', m.box); b.disabled = true; b.textContent = 'Saving…';
    try {
      const body = { title: $('#et', m.box).value, description: $('#ed', m.box).value, tags: $('#etg', m.box).value, category: $('#ec', m.box).value, visibility: $('#ev', m.box).value };
      if (newThumb) body.thumbAsset = (await uploadToFastFlare(newThumb, { name: 'thumbnail.jpg' }).promise).asset;
      await patch('/api/videos/' + v.id, body);
      m.close(); toast('Saved'); done();
    } catch (e) { $('#em', m.box).textContent = e.message; b.disabled = false; b.textContent = 'Save'; }
  };
}
void plural; void ago;
