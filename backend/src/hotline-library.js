const crypto = require('node:crypto');

const alphabet = '22233344455566677778889999';
const dateFormatters = Object.fromEntries(['en-US', 'es-ES', 'he-IL'].map((locale) => [locale, new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' })]));

function keypadDate(digits) {
  if (!/^\d{4,6}$/.test(digits)) return null;
  const year = 2000 + Number(digits.slice(-2));
  const monthDay = digits.slice(0, -2);
  // Prefer a two-digit month so 11526 means November 5. January 15 can be entered as 011526.
  for (const monthLength of [2, 1]) {
    const dayPart = monthDay.slice(monthLength);
    if (dayPart.length < 1 || dayPart.length > 2) continue;
    const month = Number(monthDay.slice(0, monthLength));
    const day = Number(dayPart);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      return date.toISOString().slice(0, 10);
    }
  }
  return null;
}

const spokenDate = (date, locale = 'en-US') => dateFormatters[locale].format(new Date(date));

function titleKeys(title) {
  return String(title || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .split(/[^a-z]+/).filter(Boolean)
    .map((word) => [...word].map((letter) => alphabet[letter.charCodeAt(0) - 97]).join(''));
}

function indexLibrary(recordings) {
  const dates = new Map();
  const titles = [];
  for (const recording of recordings) {
    const words = titleKeys(recording.title || recording.name);
    if (words.length) titles.push({ recording, words });
    const day = String(recording.recordingDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))) continue;
    if (!dates.has(day)) dates.set(day, []);
    dates.get(day).push(recording);
  }
  return {
    recordingsById: new Map(recordings.map((recording) => [recording.id, recording])),
    dates,
    search: (digits) => titles.filter(({ words }) => words.some((word) => word.startsWith(digits))).map(({ recording }) => recording),
  };
}

function createCallerLibrary({ read, write, secret, log = () => {}, audioStatus = () => null, now = Date.now }) {
  const pending = new Map();
  const activeCalls = new Map();
  const empty = () => ({ recordings: [], rabbis: [], recent: [], resume: null, settings: { rate: 1, autoNext: false }, shortcuts: {}, series: [], completed: [] });
  const key = (purpose) => crypto.createHmac('sha256', secret()).update(purpose).digest();
  function callerId(number) {
    const normalized = String(number || '').replace(/[\s().-]/g, '');
    if (!/^\+[1-9]\d{7,14}$/.test(normalized)) return null;
    return crypto.createHmac('sha256', key('hotline caller lookup')).update(normalized).digest('hex');
  }
  const file = (id) => `hotline-library/${id}.bin`;
  function encrypt(id, value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key('hotline caller profile encryption'), iv);
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }
  async function load(id) {
    if (!id) return empty();
    const bytes = await read(file(id));
    if (!bytes) return empty();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key('hotline caller profile encryption'), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return { ...empty(), ...JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')) };
  }
  async function get(id) {
    if (pending.has(id)) await pending.get(id).catch(() => {});
    return load(id);
  }
  function update(id, change) {
    if (!id) return Promise.resolve(false);
    const operation = (pending.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
      const profile = await load(id);
      if (change(profile) === false) return false;
      await write(file(id), encrypt(id, profile), 'Update encrypted Shivti hotline library');
      return true;
    });
    pending.set(id, operation);
    const clear = () => { if (pending.get(id) === operation) pending.delete(id); };
    operation.then(clear, clear);
    return operation;
  }
  function bookmark(id, resume, updatedAt = now(), recentId = null) {
    return update(id, (profile) => {
      if ((profile.updatedAt || 0) > updatedAt) return false;
      if (recentId) profile.recent = [recentId, ...(profile.recent || []).filter((id) => id !== recentId)].slice(0, 10);
      profile.resume = resume;
      if (resume?.recordingId) {
        profile.recent = [resume.recordingId, ...(profile.recent || []).filter(id => id !== resume.recordingId)].slice(0, 10);
        const positions = { ...profile.positions, [resume.recordingId]: resume };
        profile.positions = Object.fromEntries(profile.recent.filter(id => positions[id]).map(id => [id, positions[id]]));
      }
      profile.updatedAt = updatedAt;
    });
  }
  function track(id, callId, state, recording) {
    if (!id || !callId) return;
    const previous = activeCalls.get(callId);
    const current = { id, state, duration: Number(recording?.durationSeconds) || 0 };
    activeCalls.delete(callId);
    activeCalls.set(callId, current);
    if (activeCalls.size > 500) activeCalls.delete(activeCalls.keys().next().value);
    if (previous?.state.recordingId !== state.recordingId || state.paused) {
      const { recordingId, offsetSeconds } = state;
      bookmark(id, { recordingId, offsetSeconds, list: state.list, rate: state.rate, autoNext: state.autoNext }, now(), recordingId).catch(log);
    }
  }
  function finish(id, callId, completedAt = now()) {
    const active = activeCalls.get(callId);
    if (!active || active.id !== id) return Promise.resolve(false);
    const { state, duration } = active;
    const status = audioStatus(state.playbackId);
    const startedAt = state.playbackId ? status?.startedAt : state.playedAt;
    const elapsed = state.paused || status?.preparing || status?.streaming || !startedAt ? 0 : Math.max(0, Math.min(completedAt, status?.failedAt || completedAt) - startedAt) / 1000 * (state.rate || 1);
    const offsetSeconds = Math.floor((status?.offsetSeconds ?? state.offsetSeconds) + elapsed);
    const actualDuration = status?.duration || duration;
    return (actualDuration && offsetSeconds >= actualDuration ? complete(id, state.recordingId, state.list) : Promise.resolve()).then(() => bookmark(id, actualDuration && offsetSeconds >= actualDuration ? null : { recordingId: state.recordingId, offsetSeconds, list: state.list, rate: state.rate, autoNext: state.autoNext }, completedAt)).then((saved) => {
      if (activeCalls.get(callId) === active) activeCalls.delete(callId);
      return saved;
    });
  }
  function stop(id, callId, resume) {
    activeCalls.delete(callId);
    if (id) bookmark(id, resume).catch(log);
  }
  function save(id, kind, itemId) {
    if (!itemId || !['recordings', 'rabbis'].includes(kind)) return Promise.resolve(false);
    return update(id, (profile) => {
      if (profile[kind].includes(itemId)) return false;
      profile[kind] = [...profile[kind].slice(-99), itemId];
    });
  }
  function remove(id, kind, itemId) {
    if (!itemId || !['recordings', 'rabbis'].includes(kind)) return Promise.resolve(false);
    return update(id, (profile) => {
      if (!profile[kind].includes(itemId)) return false;
      profile[kind] = profile[kind].filter((saved) => saved !== itemId);
    });
  }
  function settings(id, patch) {
    return update(id, (profile) => {
      const valid = {};
      if ([0.75, 1, 1.25, 1.5, 1.75, 2].includes(patch.rate)) valid.rate = patch.rate;
      if (typeof patch.autoNext === 'boolean') valid.autoNext = patch.autoNext;
      profile.settings = { ...profile.settings, ...valid };
    });
  }
  function shortcut(id, slot, target) {
    if (!/^[1-9]$/.test(String(slot)) || !target?.id || !['series', 'rabbi', 'category'].includes(target.kind)) return Promise.resolve(false);
    return update(id, (profile) => { profile.shortcuts = { ...profile.shortcuts, [slot]: target }; });
  }
  function follow(id, target) {
    if (!target?.id || target.kind !== 'series') return Promise.resolve(false);
    return update(id, (profile) => {
      const previous = profile.series?.find((item) => item.id === target.id && item.folderId === target.folderId);
      profile.series = [{ ...previous, ...target }, ...(profile.series || []).filter((item) => item.id !== target.id || item.folderId !== target.folderId)].slice(0, 20);
    });
  }
  function complete(id, recordingId, list) {
    return update(id, (profile) => {
      if (profile.positions) delete profile.positions[recordingId];
      profile.completed = [recordingId, ...(profile.completed || []).filter((item) => item !== recordingId)].slice(0, 500);
      if (list?.kind === 'series') profile.series = (profile.series || []).map((item) => item.id === list.id && item.folderId === list.folderId ? { ...item, lastCompleted: recordingId } : item);
    });
  }
  const saveSpot = (id, recordingId, offset) => update(id, profile => {
    const previous = Object.entries(profile.spots || {}).filter(([key]) => key !== recordingId);
    profile.spots = Object.fromEntries([[recordingId, offset], ...previous].slice(0, 100));
  });
  return { saveSpot, callerId, get, track, finish, stop, save, remove, settings, shortcut, follow, complete };
}

module.exports = { createCallerLibrary, indexLibrary, titleKeys, keypadDate, spokenDate };
