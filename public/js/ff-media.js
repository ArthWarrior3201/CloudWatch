// Playing FastFlare CDN files straight from the browser (no CloudWatch server in between).
// ffMediaUrl() gives an address for <video src> or <img src>; the service worker in ff-sw.js
// turns it into a request to FastFlare with the file's key in the X-FF-Key header.
import { FF_API, APP_BASE } from './api.js';

let ready = null;
// Resolves once the worker controls this page (so media addresses work). Call before rendering media.
export function mediaReady() {
  if (ready) return ready;
  if (!('serviceWorker' in navigator)) return (ready = Promise.reject(new Error('This browser can\'t play protected videos here (a private window may block it). Try a normal Chrome, Edge, Firefox or Safari window.')));
  ready = navigator.serviceWorker.register(new URL('ff-sw.js', APP_BASE).href, { scope: new URL('./', APP_BASE).pathname }).then(async () => {
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('The video player could not start. Reload the page and try again.')), 8000);
        navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(t); resolve(); }, { once: true });
      });
    }
    navigator.serviceWorker.controller.postMessage({ type: 'config', api: FF_API });
  });
  ready.catch(() => { ready = null; });
  return ready;
}

// file: { bundle, name, key } as stored for a video, thumbnail, avatar or banner.
export function ffMediaUrl(file) {
  if (!file || !file.bundle || !file.key) return null;
  const name = String(file.name).split('/').map(encodeURIComponent).join('/');
  return `${APP_BASE}__ff/${encodeURIComponent(file.bundle)}/${name}?k=${encodeURIComponent(file.key)}`;
}
