import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { readLock, readSecret, writeLock } from './store.js';

const COOKIE = 'da_session';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
// Jeda setelah PIN salah ke-5, ke-6, dan seterusnya (menit), mirip iPhone.
const LOCK_MINUTES = [1, 5, 15, 15, 60];
const FREE_TRIES = 4;

// Kunci ikut PIN, jadi ganti PIN = semua sesi keluar.
const sign = (value) => createHmac('sha256', `${readSecret()}:${config.pin}`).update(value).digest('base64url');
const digest = (value) => createHash('sha256').update(value).digest();

function sameText(a, b) {
  return timingSafeEqual(digest(a), digest(b));
}

export const lockedSeconds = () => Math.max(0, Math.ceil((readLock().until - Date.now()) / 1000));

// Sengaja berlaku untuk semua alamat IP: PIN pendek, jadi tebakan tidak boleh bisa disebar.
export function login(req, res) {
  const now = Date.now();
  const waiting = lockedSeconds();
  if (waiting) return res.status(429).json({ error: 'Terlalu banyak percobaan.', retryAfter: waiting });

  if (!sameText(String(req.body?.pin ?? ''), config.pin)) {
    const fails = readLock().fails + 1;
    const step = fails - FREE_TRIES - 1;
    const minutes = step < 0 ? 0 : LOCK_MINUTES[Math.min(step, LOCK_MINUTES.length - 1)];
    writeLock({ fails, until: minutes ? now + minutes * 60 * 1000 : 0 });
    if (minutes) return res.status(429).json({ error: 'Terlalu banyak percobaan.', retryAfter: minutes * 60 });
    return res.status(401).json({ error: 'PIN salah.' });
  }
  writeLock({ fails: 0, until: 0 });
  const expires = String(now + MAX_AGE_MS);
  res.cookie(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: MAX_AGE_MS,
    path: '/',
  });
  res.json({ ok: true });
}

export function logout(req, res) {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
}

export function requireLogin(req, res, next) {
  const header = req.headers.cookie ?? '';
  const raw = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  const [expires, signature] = decodeURIComponent(raw?.slice(COOKIE.length + 1) ?? '').split('.');
  if (expires && signature && Number(expires) > Date.now() && sameText(signature, sign(expires))) return next();
  res.status(401).json({ error: 'Silakan masuk dulu.' });
}
