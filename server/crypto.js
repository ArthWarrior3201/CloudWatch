'use strict';
// Key protection for CloudWatch.
//
// FastFlare hands back a decryption key (ffk_...) for every upload and every live stream. CloudWatch
// must be able to use that key again whenever someone presses play, so it can't be stored as a
// one-way hash (a hash can be checked, never reversed). Instead every key is *encrypted*:
//
//   salt        = 16 random bytes, fresh for every key
//   wrappingKey = Argon2id(CW_MASTER_SECRET, salt)      (19 MiB memory, 3 passes, 32-byte output)
//   record      = AES-256-GCM(wrappingKey, random 12-byte IV, ffKey)
//
// The record (algorithm, parameters, salt, IV, tag, ciphertext) can be shown publicly: without the
// master secret, which never leaves the server, it can't be opened, and the per-key salt means no two
// keys share a wrapping key. Account passwords are hashed (one-way) with Argon2id and their own salt.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { argon2id, argon2Verify } = require('hash-wasm');

const ARGON = { parallelism: 1, iterations: 3, memorySize: 19456, hashLength: 32 };
let master = null;

function loadMasterSecret(dataDir) {
  if (process.env.CW_MASTER_SECRET) { master = Buffer.from(process.env.CW_MASTER_SECRET, 'utf8'); return; }
  const file = path.join(dataDir, 'master.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('base64url'), { mode: 0o600 });
  master = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'utf8');
}

async function wrappingKey(salt) {
  return Buffer.from(await argon2id({ ...ARGON, password: master, salt, outputType: 'binary' }));
}

async function sealKey(plain) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', await wrappingKey(salt), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return JSON.stringify({
    alg: 'argon2id+aes-256-gcm', m: ARGON.memorySize, t: ARGON.iterations, p: ARGON.parallelism,
    salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64'),
  });
}

// Opening a key costs one Argon2id run (~tens of ms), so opened keys are kept briefly in memory.
const cache = new Map();
const CACHE_MS = 10 * 60 * 1000, CACHE_MAX = 1000;
async function openKey(sealed) {
  const hit = cache.get(sealed);
  if (hit && hit.until > Date.now()) return hit.key;
  const r = JSON.parse(sealed);
  const d = crypto.createDecipheriv('aes-256-gcm', await wrappingKey(Buffer.from(r.salt, 'base64')), Buffer.from(r.iv, 'base64'));
  d.setAuthTag(Buffer.from(r.tag, 'base64'));
  const key = Buffer.concat([d.update(Buffer.from(r.ct, 'base64')), d.final()]).toString('utf8');
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(sealed, { key, until: Date.now() + CACHE_MS });
  return key;
}

function publicView(sealed) {
  const r = JSON.parse(sealed);
  return { algorithm: r.alg, argon2id: { memoryKiB: r.m, iterations: r.t, parallelism: r.p }, salt: r.salt, iv: r.iv, tag: r.tag, ciphertext: r.ct };
}

async function hashPassword(pw) {
  return argon2id({ ...ARGON, password: pw, salt: crypto.randomBytes(16), outputType: 'encoded' });
}
async function verifyPassword(pw, hash) {
  try { return await argon2Verify({ password: pw, hash }); } catch { return false; }
}

// Short signatures for links (private media, broadcaster's chat connection).
function sign(text) { return crypto.createHmac('sha256', Buffer.concat([Buffer.from('cw-link:'), master])).update(text).digest('base64url').slice(0, 32); }
function verifySig(text, sig) { const a = Buffer.from(sign(text)), b = Buffer.from(String(sig)); return a.length === b.length && crypto.timingSafeEqual(a, b); }

const token = (n = 24) => crypto.randomBytes(n).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

module.exports = { sign, verifySig, loadMasterSecret, sealKey, openKey, publicView, hashPassword, verifyPassword, token, sha256 };
