const assert = require('node:assert/strict');
const { trustedOrigin, browserSecurity, adminOriginAllowed, loginBudget, storagePath } = require('./request-security');
const production = { NODE_ENV: 'production' };
for (const origin of ['https://evil.example', 'null', 'https://shivtitorah.com.evil.example', 'https://shivtitorah.com@evil.example', 'http://localhost:8081']) {
  assert.equal(trustedOrigin(origin, production), false);
}
assert.equal(trustedOrigin('https://shivtitorah.com', production), true);
assert.equal(trustedOrigin('https://preview.example', { ...production, ADMIN_ALLOWED_ORIGINS: 'https://preview.example' }), true);
function request(origin, site) { return { method: 'GET', get: name => name === 'origin' ? origin : name === 'sec-fetch-site' ? site : undefined }; }
assert.equal(adminOriginAllowed(request('https://evil.example', 'same-site')), false);
assert.equal(adminOriginAllowed(request('https://shivtitorah.com', 'cross-site')), true);
assert.equal(adminOriginAllowed(request(undefined, 'cross-site')), false);
assert.equal(adminOriginAllowed(request(undefined)), true); // native bearer clients
for (const origin of ['https://evil.example', 'https://shivtitorah.com']) {
  const headers = {};
  const res = { set: (name, value) => { headers[name] = value; return res; }, vary: () => {} };
  let next = false;
  browserSecurity(request(origin), res, () => { next = true; });
  assert.ok(next);
  assert.equal(headers['Access-Control-Allow-Credentials'], origin.includes('evil') ? undefined : 'true');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
}
let now = 1;
const budget = loginBudget(() => now);
for (let i = 0; i < 50; i++) { assert.ok(budget.allowed()); budget.failed(); }
assert.equal(budget.allowed(), false);
now += 900001;
assert.equal(budget.allowed(), true);
assert.equal(storagePath('/tmp/data', 'covers/test.jpg'), '/tmp/data/covers/test.jpg');
for (const name of ['../secret', '/etc/passwd', 'covers/../../secret', 'covers\\secret', 'covers/./secret', 'a\0b']) {
  assert.throws(() => storagePath('/tmp/data', name));
}
console.log('request security tests passed');

const { EventEmitter } = require('node:events');
const { publicWriteGate } = require('./request-security');
const gate = publicWriteGate(() => 1);
const responses = [];
for (let i = 0; i < 33; i++) {
  const res = Object.assign(new EventEmitter(), { status(n) { this.code = n; return this; }, set() { return this; }, json() { return this; } });
  let accepted = false;
  gate({}, res, () => { accepted = true; });
  assert.equal(accepted, i < 32);
  if (i === 32) assert.equal(res.code, 429);
  responses.push(res);
}
responses[0].emit('finish'); responses[0].emit('close');
let accepted = false;
gate({}, responses[32], () => { accepted = true; });
assert.ok(accepted, 'A completed write releases exactly one queue slot');
