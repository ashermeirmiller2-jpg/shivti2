'use strict';

function trustedOrigin(origin, env = process.env) {
  if (!origin || origin === 'null') return false;
  const allowed = new Set(['https://shivtitorah.com', 'https://www.shivtitorah.com', 'https://shivti.vercel.app', 'https://darchei-torah.onrender.com',
    ...(env.ADMIN_ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean)]);
  if (allowed.has(origin)) return true;
  try {
    const url = new URL(origin);
    return env.NODE_ENV !== 'production' && url.origin === origin &&
      ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1'].includes(url.hostname);
  } catch { return false; }
}

function browserSecurity(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const origin = req.get('origin');
  if (origin) {
    res.vary('Origin');
    // Public audio remains embeddable; only Shivti origins may use credentials.
    res.set('Access-Control-Allow-Origin', trustedOrigin(origin) ? origin : '*');
    if (trustedOrigin(origin)) res.set('Access-Control-Allow-Credentials', 'true');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}

function adminOriginAllowed(req) {
  const origin = req.get('origin');
  return origin ? trustedOrigin(origin) : req.get('sec-fetch-site') !== 'cross-site';
}

// A bounded process-local failed-login budget. Edge limits are still needed for
// distributed attacks and multiple replicas. Never trust client-supplied XFF.
function loginBudget(now = Date.now) {
  let expires = 0;
  let failures = 0;
  return {
    allowed() { if (now() >= expires) { failures = 0; expires = now() + 15 * 60 * 1000; } return failures < 50; },
    failed() { failures += 1; },
  };
}

function storagePath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes('\0') ||
      relative.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Invalid storage path');
  const path = require('node:path');
  const base = path.resolve(root);
  const result = path.resolve(base, relative);
  if (!result.startsWith(base + path.sep)) throw new Error('Invalid storage path');
  return result;
}

function publicWriteGate(now = Date.now) {
  let active = 0, tokens = 100, last = now();
  return (req, res, next) => {
    const current = now();
    tokens = Math.min(100, tokens + Math.max(0, current - last) / 100); // 600/minute, burst 100
    last = current;
    if (active >= 32 || tokens < 1) return res.status(429).set('Retry-After', '1').json({ error: 'Please retry shortly' });
    tokens -= 1;
    active += 1;
    let released = false;
    const release = () => { if (!released) { released = true; active -= 1; } };
    res.once('finish', release);
    res.once('close', release);
    next();
  };
}

module.exports = { trustedOrigin, browserSecurity, adminOriginAllowed, loginBudget, storagePath, publicWriteGate };
