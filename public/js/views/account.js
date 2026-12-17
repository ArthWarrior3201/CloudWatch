import { state, post, patch, del, uploadToFastFlare, resizeImage, token } from '../api.js';
import { html, $, icon, LOGO, avatar, toast, confirmBox } from '../ui.js';
import { go, topRight, refreshSide } from '../app.js';

const set = (n, h) => { n.innerHTML = String(h); };
const safeNext = (q) => { const n = q.get('next') || '/'; return n.startsWith('/') && !n.startsWith('//') ? n : '/'; };

export async function authPage(ctx) {
  const mode = ctx.params[0];
  const next = safeNext(ctx.query);
  if (state.user) return go(next, { replace: true });
  document.body.classList.add('no-side');
  ctx.title(mode === 'login' ? 'Sign in' : 'Create account');
  const q = next !== '/' ? '?next=' + encodeURIComponent(next) : '';
  set(ctx.app, html`<div class="auth-box card">
    <div class="logo">${LOGO}<span>Cloud<b>Watch</b></span></div>
    <h1 class="center" style="margin-bottom:6px">${mode === 'login' ? 'Sign in' : 'Create your free account'}</h1>
    <p class="muted center" style="margin-bottom:20px">${mode === 'login' ? 'Welcome back.' : 'No email, no payment. Just a handle and a password.'}</p>
    <form id="af">
      ${mode === 'signup' ? html`<label class="field"><span>Channel name</span><input id="an" maxlength="50" placeholder="How you'll appear to others"></label>` : ''}
      <label class="field"><span>Handle</span><input id="ah" maxlength="30" autocomplete="username" placeholder="yourhandle" required autocapitalize="off" spellcheck="false"></label>
      <label class="field"><span>Password</span><input type="password" id="ap" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required minlength="${mode === 'login' ? 1 : 8}"></label>
      ${mode === 'signup' ? html`<p class="muted small">At least 8 characters. There's no email, so there's no password reset: keep it somewhere safe.</p>` : ''}
      <div class="form-msg err" id="am"></div>
      <button class="btn primary" style="width:100%">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
    </form>
    <p class="center muted" style="margin-top:16px">${mode === 'login' ? html`New to CloudWatch? <a class="link" href="/signup${q}">Create an account</a>` : html`Already have an account? <a class="link" href="/login${q}">Sign in</a>`}</p>
  </div>`);
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#af button'); b.disabled = true;
    try {
      const body = { handle: $('#ah').value.trim(), password: $('#ap').value };
      if (mode === 'signup') body.name = $('#an').value.trim();
      const r = await post(`/api/auth/${mode}`, body);
      state.user = r.user; topRight(); refreshSide();
      toast(mode === 'login' ? `Welcome back, ${r.user.name}` : 'Welcome to CloudWatch!');
      go(next, { replace: true });
    } catch (er) { $('#am').textContent = er.message; b.disabled = false; }
  };
}

export async function settings(ctx) {
  ctx.title('Settings');
  if (ctx.needLogin(ctx, 'change your settings')) return;
  const u = state.user;
  set(ctx.app, html`<div class="settings"><div class="page-title">${icon('gear')}<h1>Settings</h1></div>
    <div class="card"><h2 style="margin-bottom:16px">Channel</h2>
      <div class="field"><span class="muted small" style="font-weight:600">Picture</span><div class="img-edit" style="margin-top:6px"><span id="av">${avatar(u, 'xl')}</span><div><button class="btn sm" id="avb">${icon('upload')} Change</button> ${u.avatar ? html`<button class="btn sm ghost" id="avr">Remove</button>` : ''}<p class="muted small">Square works best. Stored encrypted on FastFlare.</p></div></div><input type="file" id="avf" accept="image/*" hidden></div>
      <div class="field"><span class="muted small" style="font-weight:600">Banner</span><div class="banner" id="bn" style="margin:6px 0 8px">${u.banner ? html`<img src="${u.banner}" alt="">` : ''}</div><button class="btn sm" id="bnb">${icon('upload')} Change banner</button> ${u.banner ? html`<button class="btn sm ghost" id="bnr">Remove</button>` : ''}<input type="file" id="bnf" accept="image/*" hidden></div>
      <label class="field"><span>Name</span><input id="sn" maxlength="50" value="${u.name}"></label>
      <label class="field"><span>Handle</span><input value="@${u.handle}" disabled></label>
      <label class="field"><span>Description</span><textarea id="sb" maxlength="1000" rows="4">${u.bio}</textarea></label>
      <div class="form-msg" id="sm"></div>
      <button class="btn primary" id="ss">Save</button></div>
    <div class="card"><h2 style="margin-bottom:16px">Password</h2>
      <label class="field"><span>Current password</span><input type="password" id="pc" autocomplete="current-password"></label>
      <label class="field"><span>New password</span><input type="password" id="pn" autocomplete="new-password" minlength="8"></label>
      <div class="form-msg" id="pm"></div><button class="btn" id="ps">Change password</button></div>
    <div class="card" style="border-color:#4a1820"><h2 style="margin-bottom:8px">Delete account</h2>
      <p class="muted">Deletes your channel, videos, Zaps, comments, likes and subscriptions. CloudWatch forgets every decryption key, so your encrypted files on FastFlare can never be opened again.</p>
      <label class="field"><span>Password</span><input type="password" id="dp" autocomplete="current-password"></label>
      <div class="form-msg err" id="dm"></div><button class="btn danger" id="ds">Delete my account</button></div>
  </div>`);
  const msg = (id, t, ok) => { $(id).textContent = t; $(id).className = 'form-msg ' + (ok ? 'ok' : 'err'); };
  const saveMe = async (body, okText) => {
    const r = await patch('/api/me', body);
    state.user = r.user; topRight(); toast(okText); settings(ctx);
  };
  const image = (btn, file, opts, field, label) => {
    $(btn).onclick = () => $(file).click();
    $(file).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      toast(`Uploading ${label}…`);
      try {
        const blob = await resizeImage(f, ...opts);
        const { asset } = await uploadToFastFlare(blob, { name: label + '.jpg' }).promise;
        await saveMe({ [field]: asset }, `${label[0].toUpperCase() + label.slice(1)} updated`);
      } catch (er) { toast(er.message || 'That image could not be used.', true); }
    };
  };
  image('#avb', '#avf', [400, 400, { square: true }], 'avatarAsset', 'picture');
  image('#bnb', '#bnf', [2560, 1440], 'bannerAsset', 'banner');
  if ($('#avr')) $('#avr').onclick = () => saveMe({ avatarAsset: null }, 'Picture removed');
  if ($('#bnr')) $('#bnr').onclick = () => saveMe({ bannerAsset: null }, 'Banner removed');
  $('#ss').onclick = async () => {
    try { const r = await patch('/api/me', { name: $('#sn').value, bio: $('#sb').value }); state.user = r.user; topRight(); refreshSide(); msg('#sm', 'Saved.', true); }
    catch (e) { msg('#sm', e.message); }
  };
  $('#ps').onclick = async () => {
    try { await post('/api/me/password', { current: $('#pc').value, next: $('#pn').value }); msg('#pm', 'Password changed. Other devices were signed out.', true); $('#pc').value = $('#pn').value = ''; }
    catch (e) { msg('#pm', e.message); }
  };
  $('#ds').onclick = async () => {
    if (!await confirmBox('Delete your account?', 'This can\'t be undone.', 'Delete everything')) return;
    try { await del('/api/me', { password: $('#dp').value }); token.set(''); state.user = null; topRight(); refreshSide(); toast('Your account was deleted.'); go('/'); }
    catch (e) { $('#dm').textContent = e.message; }
  };
}
