const crypto = require('node:crypto');

function normalizePhone(value) {
  const raw = String(value || '').trim();
  if (!raw || /[eE]/.test(raw)) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length === 10 && !raw.startsWith('+')) return '+1' + digits;
  if (digits.length === 11 && digits.startsWith('1')) return '+' + digits;
  if (raw.startsWith('+') && /^[1-9]\d{7,14}$/.test(digits)) return '+' + digits;
  return null;
}

function parseContacts(text) {
  const delimiter = text.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = !quoted;
    } else if (!quoted && (char === delimiter || char === '\n')) {
      row.push(cell.replace(/\r$/, '')); cell = '';
      if (char === '\n') { rows.push(row); row = []; }
    } else cell += char;
  }
  if (quoted) throw new Error('The contact file has an incomplete quoted field.');
  row.push(cell.replace(/\r$/, ''));
  if (row.some(Boolean)) rows.push(row);
  const headers = (rows.shift() || []).map((value) => value.replace(/^\uFEFF/, '').trim());
  const first = headers.indexOf('First Name');
  const phoneColumns = headers.map((value, index) => /^Phone \d+ - Value$/.test(value) ? index : -1).filter((index) => index >= 0);
  if (first < 0 || !phoneColumns.length) throw new Error('Use a Google CSV with First Name and Phone 1 - Value columns.');
  const nameColumns = ['Name Prefix', 'First Name', 'Middle Name', 'Last Name'].map((header) => headers.indexOf(header));
  const contacts = new Map();
  const blocked = new Set();
  let skipped = 0;
  for (const values of rows) {
    const candidate = String(values[first] || '').trim();
    const fullName = nameColumns.map((index) => String(values[index] || '').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');
    if (/^rabbi\b/i.test(fullName)) { skipped += 1; continue; }
    const titled = /^(rabbi\s+|mr\.\s*|mr\s+)(.+)$/i.exec(fullName);
    const titleName = titled?.[2].trim().replace(/\s*\([^)]*\)\s*$/, '').trim();
    const validFullName = titleName && titleName.split(/\s+/).every((part) => /^\p{L}[\p{L}'’.-]*$/u.test(part));
    const name = titled && validFullName
      ? `${/^rabbi/i.test(titled[1]) ? 'Rabbi' : 'Mr.'} ${titleName}`
      : candidate.split(/\s+/)[0];
    const business = /(?:pizza|taxi|hotline|news|wireless|dental|airlines|transport|customer|voice|google|office|pediatric|shop|lease|furniture|&)/i.test(fullName);
    const unclear = /^(?:mr\.?|mrs\.?|dr\.?|rabbi|rav|harav|reb|rebbetzen|rebbitzen|mom|dad|aba|abba|home|the)$/i.test(name);
    const validName = titled && validFullName
      ? true : !unclear && /^\p{L}[\p{L}'’-]{1,29}$/u.test(name);
    if (business || !validName || name.length > 120) { skipped += 1; continue; }
    for (const index of phoneColumns) {
      for (const raw of String(values[index] || '').split(':::')) {
        const phone = normalizePhone(raw);
        if (!phone) { if (raw.trim()) skipped += 1; continue; }
        if (blocked.has(phone)) continue;
        const previous = contacts.get(phone);
        if (previous && previous.toLowerCase() !== name.toLowerCase()) {
          contacts.delete(phone); blocked.add(phone);
        } else contacts.set(phone, name);
      }
    }
  }
  return { contacts, skipped, conflicts: blocked.size };
}

function createHotlineContacts({ read, write, secret }) {
  let cache = null;
  let cacheUntil = 0;
  const file = 'hotline-library/contacts.bin';
  const key = () => crypto.createHmac('sha256', secret()).update('hotline contact greetings').digest();
  const digest = (phone) => crypto.createHmac('sha256', key()).update(phone).digest('hex');
  async function get() {
    if (cache && cacheUntil > Date.now()) return cache;
    const bytes = await read(file);
    let value = {};
    if (bytes) {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(file));
      decipher.setAuthTag(bytes.subarray(12, 28));
      value = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
    }
    cache = value; cacheUntil = Date.now() + 60000;
    return value;
  }
  async function importText(text) {
    const parsed = parseContacts(text);
    if (!parsed.contacts.size) throw new Error('No usable first names and phone numbers were found.');
    const value = Object.fromEntries([...parsed.contacts].map(([phone, name]) => [digest(phone), name]));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
    cipher.setAAD(Buffer.from(file));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    await write(file, Buffer.concat([iv, cipher.getAuthTag(), encrypted]), 'Update encrypted hotline greetings');
    cache = value; cacheUntil = Date.now() + 60000;
    return { imported: parsed.contacts.size, skipped: parsed.skipped, conflicts: parsed.conflicts };
  }
  async function firstName(number) {
    const phone = normalizePhone(number);
    const name = phone ? (await get())[digest(phone)] || null : null;
    return /^rabbi\b/i.test(String(name || '')) ? null : name;
  }
  return { importText, firstName };
}

module.exports = { createHotlineContacts, normalizePhone, parseContacts };
