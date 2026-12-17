const { createHash, randomUUID } = require('node:crypto');
const {
  audioTokenFor, categoryMenuItems, decodeToken, encodeToken, gather, sayHotline: say,
  spokenRecordingLabel, spokenRecordingTitle, redirect, twiml, xmlEscape,
} = require('./hotline');
const { titleKeys } = require('./hotline-library');
const { withDeadline } = require('./hotline-reliability');
const { matchesHolidayRecording } = require('./holiday-matching');

const announcementsPerResponse = 12;
const rates = [0.75, 1, 1.25, 1.5, 1.75, 2];
const seekSeconds = { 1: -60, 3: 60, 4: -300, 6: 300 };
const playbackHelp = 'While listening, press star for the previous menu, 2 to pause or resume, 0 for the previous shiur, pound for the next shiur, 1 to go back one minute, 3 to skip one minute, 4 to rewind five minutes, 6 to skip five minutes, 8 to change speed, 7 to bookmark your spot, or 9 to go to your bookmark.';
const shelfKinds = new Set(['parsha', 'holiday']);
const rabbiKey = item => item.rabbiId || item.rabbiName || item.rabbi || 'unknown';
const titleOnly = (recording) => spokenRecordingTitle(recording, 'en-US') || 'Untitled shiur';

function surname(rabbi) {
  return rabbi.name.trim().replace(/\s+(?:Jr|Sr|II|III|IV)\.?$/i, '')
    .split(/\s+/).at(-1).normalize('NFKD').replace(/\p{M}/gu, '');
}

function createHotlineMenu({
  getCatalog, resolveHotlineId = () => null, secret, actionUrl, audioBaseUrl, library, getHolidayNames = () => [],
  audioStatus = () => null, warmAudio = () => {}, offerStream = () => null, takeStream = () => null, onPlaybackIssue = () => {}, now = Date.now, log = () => {},
}) {
  function listen(callId, state, audio, options) {
    const action = new URL(actionUrl());
    action.searchParams.set('state', encodeToken({ ...state, callId, v: 2, layout: 29 }, secret(), now(), 21600));
    const menuOptions = ['main', 'list', 'rabbi-search', 'rabbi-directory', 'advanced'].includes(state.mode)
      ? { digits: 64, timeout: 3, finishOnKey: '#', ...options } : options;
    return twiml([gather(action.toString(), audio, menuOptions)]);
  }

  function main(callId, intro = '', prefix = '', welcome = false) {
    const holidays = [...new Set(getHolidayNames(now()))];
    const prompts = [
      'Enter a hotline ID followed by pound to go directly to a Rabbi, folder, or shiur. For featured shiurim, press 1.',
      'To hear the list of Rabbis, press 2.',
      'To hear the list of categories, press 3.',
      'To hear shiurim on this week’s Parsha, press 4.',
      holidays.length && `To hear shiurim on ${holidays.join(' and ')}, press 5.`,
      'For advanced options, press 6.',
      'To hear playback tricks, press 7.',
      'To resume previously played shiurim, press 8.',
    ];
    return listen(callId, { mode: 'main', holidays }, intro + (prefix || welcome ? say(prefix + (welcome ? 'Welcome to Shivti Torah.' : '')) : '') + say(prompts.filter(Boolean).join(' ')));
  }

  function voice(callId, introAudioUrl) {
    let intro = '';
    try {
      const url = new URL(introAudioUrl);
      if (url.protocol === 'https:') intro = `<Play>${xmlEscape(url.toString())}</Play>`;
    } catch {}
    return main(callId, intro, '', true);
  }

  function advanced(callId) {
    return listen(callId, { mode: 'advanced' }, say('For a shiur that fits your time frame, press 1. To search by daf, press 2. Press star for the main menu.'));
  }

  function lookup(callId, mode, prefix = '') {
    if (mode === 'rabbi-search') {
      return listen(callId, { mode }, say(prefix + 'Dial the first three letters of the Rabbi’s last name, or press pound to hear the list of Rabbis. Press star to go back.'), { digits: 64, timeout: 3, finishOnKey: '#' });
    }
    const prompt = mode === 'daf' ? 'Enter the daf number, then press pound.' : 'How many minutes do you have? Enter the number of minutes, then press pound.';
    return listen(callId, { mode }, say(prefix + prompt + ' To go back, press star then pound.'), { digits: 5, finishOnKey: '#', timeout: 8 });
  }

  function rabbiDirectory(callId) {
    return listen(callId, { mode: 'rabbi-directory' }, say('If your Rabbi’s last name starts with the letters A to M, press 1. If it starts with the letters N to Z, press 2. Press star to go back.'));
  }
  function dafMatches(catalog, number) {
    const bikiyus = (name) => /^(?:b[ei]ki[uy]+s|b[ei]ki[uy]+t|בקיאות)$/i.test(String(name || '').trim());
    const categoryIds = new Set(catalog.categories.filter((item) => bikiyus(item.name)).flatMap((item) => item.recordingIds));
    const exact = new RegExp(`(?<![\\p{L}\\d])0*${number}(?:[ab])?(?![\\p{L}\\d])`, 'iu');
    return catalog.recordings.filter((item) => {
      if (!categoryIds.has(item.id) && !bikiyus(item.category) && !item.folderPath?.some(parent=>bikiyus(parent.name)) && !item.categoryPath?.some((parent) => bikiyus(parent.name))) return false;
      return [item.title, item.name].some((value) => {
        const title = String(value || '');
        const brief = item.recordedDateLabel ? title.replace(item.recordedDateLabel, '') : title;
        const withoutDates = brief
          .replace(/\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/g, ' ')
          .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:,?\s+\d{4})?/gi, ' ');
        return exact.test(withoutDates);
      });
    });
  }

  function rabbiFolderPath(recording) {
    // Discovery starts each path with the rabbi's top-level Drive folder.
    return (recording.folderPath || []).slice(1);
  }

  function rabbiFolderChoices(catalog, list) {
    const recordings = recordsFor(catalog, list);
    const folders = new Map();
    for (const recording of recordings) {
      const path = rabbiFolderPath(recording);
      const depth = list.folderId ? path.findIndex((item) => item.id === list.folderId) + 1 : 0;
      const folder = path[depth];
      if (folder?.id && folder.name) folders.set(folder.id, folder);
    }
    return [...folders.values()].sort((left, right) => left.name.localeCompare(right.name, 'en', { numeric: true }));
  }

  function recordsFor(catalog, list) {
    if (list?.kind === 'shelf-rabbi') {
      return recordsFor(catalog, list.shelf).filter(recording => rabbiKey(recording) === list.id);
    }
    if (list?.kind === 'single') return [catalog.recordingsById.get(list.id)].filter(Boolean);
    if (list?.kind === 'daf') return dafMatches(catalog, list.number);
    if (list?.kind === 'recent') return (list.ids || []).map((id) => catalog.recordingsById.get(id)).filter(Boolean);
    
    if (list?.kind === 'featured') return catalog.featured;
    if (list?.kind === 'parsha') return catalog.parsha;
    if (list?.kind === 'holiday') {
      const names = list.ids || [list.id];
      const ids = new Set(catalog.holidays.filter((holiday) => names.includes(holiday.id)).flatMap((holiday) => holiday.recordingIds));
      // The catalog may have been cached before the holiday window opened.
      // Match its complete library too, without waiting for another Drive scan.
      return catalog.recordings.filter((recording) => ids.has(recording.id) || names.some((name) => matchesHolidayRecording(recording, name)));
    }
    if (list?.kind === 'shmuz') return catalog.shmuz.filter((item) => Math.abs(Number(item.durationSeconds) - list.minutes * 60) <= 60);
    if (list?.kind === 'rabbi') {
      const recordings = catalog.rabbis.find((rabbi) => rabbi.id === list.id)?.recordings || [];
      return list.folderId ? recordings.filter((recording) => rabbiFolderPath(recording).some((folder) => folder.id === list.folderId)) : recordings;
    }
    if (list?.kind === 'category') {
      const ids = new Set(catalog.categories.find((category) => category.id === list.id)?.recordingIds || []);
      return catalog.recordings.filter((recording) => ids.has(recording.id));
    }
    return [];
  }


  function listItems(catalog, list) {
    if (list.kind === 'shelf-rabbis') {
      const groups = new Map();
      for (const recording of recordsFor(catalog, list.shelf)) {
        const id = rabbiKey(recording);
        if (!groups.has(id)) groups.set(id, { id, name: recording.rabbiName || recording.rabbi || 'Other speakers' });
      }
      return [...groups.values()];
    }
    if (list.kind === 'rabbis') {
      return catalog.rabbis.filter(rabbi => {
        if (list.query) return titleKeys(surname(rabbi))[0]?.startsWith(list.query);
        const initial = surname(rabbi).charAt(0).toUpperCase();
        return list.group === '1' ? /^[A-M]$/.test(initial) : !/^[A-M]$/.test(initial);
      }).sort((a,b) => surname(a).localeCompare(surname(b), 'en', { sensitivity: 'base' }));
    }
    if (list.kind === 'categories') return categoryMenuItems(catalog, list.id);
    if (list.kind === 'folders') {
      const folders = rabbiFolderChoices(catalog, { ...list, kind: 'rabbi' });
      return [...folders, { id: '', name: 'All shiurim here' }];
    }
    return recordsFor(catalog, list);
  }

  function goBack(catalog, callId, list) {
    switch (list.kind) {
      case 'shelf-rabbi': return announceList(catalog, callId, { kind: 'shelf-rabbis', shelf: list.shelf });
      case 'rabbis': return list.query ? lookup(callId, 'rabbi-search') : rabbiDirectory(callId);
      case 'categories': {
        if (!list.id) return main(callId);
        const category = catalog.categories.find(item => item.id === list.id);
        return announceList(catalog, callId, { kind: 'categories', id: category?.parentId || null });
      }
      case 'category': return announceList(catalog, callId, { kind: 'categories', id: list.parentId });
      case 'folders': {
        if (!list.folderId) return announceList(catalog, callId, list.directory || { kind: 'rabbis', group: '1' });
        const rabbi = catalog.rabbis.find(item => item.id === list.id);
        const path = rabbi?.recordings.map(rabbiFolderPath).find(folders => folders.some(folder => folder.id === list.folderId)) || [];
        const parent = path[path.findIndex(folder => folder.id === list.folderId) - 1];
        return announceList(catalog, callId, { ...list, folderId: parent?.id });
      }
      case 'rabbi':
        return announceList(catalog, callId, list.parent || list.directory || { kind: 'rabbis', group: '1' });
      case 'shmuz': return lookup(callId, 'time');
      case 'daf': return lookup(callId, 'daf');
      default: return main(callId);
    }
  }

  function listFingerprint(items) {
    // Keep tokens small and reject stale selections if the catalog order changes.
    return createHash('sha256').update(JSON.stringify(items.map(item => item.id))).digest('base64url').slice(0, 20);
  }

  function listLabel(list, item) {
    if (['rabbis', 'shelf-rabbis', 'categories', 'folders'].includes(list.kind)) return item.name;
    if (['shelf-rabbi', 'rabbi', 'category', 'recent'].includes(list.kind)) return titleOnly(item);
    return (spokenRecordingLabel(item) || titleOnly(item)).replace(/\.\s+/g, ', ');
  }

  function announceList(catalog, callId, list, start = 0, prefix = '') {
    const items = listItems(catalog, list);
    if (start >= items.length) start = 0;
    const digits = String(Math.max(1, items.length)).length;
    const instructions = digits > 1 ? ' Dial the full number, then press pound if you want to submit it early.' : '';
    const first = items.length ? `${items.length} ${items.length === 1 ? 'choice' : 'choices'}. Enter any option number.${instructions} Press star to go back.` : 'No shiurim found. Press star to go back.';
    const opening = prefix + (start ? '' : first);
    // Audio continues automatically in small responses. The same numbers work in every response.
    const prompts = items.slice(start, start + announcementsPerResponse)
      .map((item, index) => say(`For ${listLabel(list, item).replace(/^[\s.•·]+|[\s.,•·]+$/g, '').slice(0, 220)}, press ${start + index + 1}.`));
    const more = start + announcementsPerResponse < items.length;
    return listen(callId, { mode: 'list', list, start, fingerprint: listFingerprint(items) },
      (opening ? say(opening) : '') + prompts.join(''),
      { digits: 64, finishOnKey: '#', timeout: 3 });
  }

  function position(state, recording, at) {
    const status = audioStatus(state.playbackId);
    const started = status?.startedAt;
    const elapsed = state.paused || !started || status?.preparing
      ? 0 : Math.max(0, Math.min(at, status.failedAt || at) - started) / 1000 * (state.rate || 1);
    const duration = Number(status?.duration || recording?.durationSeconds);
    const offset = Math.floor((status?.offsetSeconds ?? state.offsetSeconds ?? 0) + elapsed);
    const end = status?.segmentEnd || (duration > 0 ? Math.max(0, duration - 1) : 86400);
    const start = Number(recording?.autoStartSeconds) || 0;
    return Math.min(end, Math.max(start, offset));
  }

  function bookmarkState(state, recording, at) {
    return {
      recordingId: state.recordingId, list: state.list, offsetSeconds: position(state, recording, at),
      rate: state.rate, autoNext: false,
    };
  }

  function playback(catalog, callId, callerId, state, prefix = '', announce = false) {
    const recording = catalog.recordingsById.get(state.recordingId);
    if (!recording) return main(callId, '', 'This shiur is no longer available. ');
    const list = state.list || { kind: 'single', id: recording.id };
    const next = {
      mode: 'playing', list, recordingId: recording.id,
      offsetSeconds: position({offsetSeconds: state.offsetSeconds}, recording, now()),
      rate: rates.includes(state.rate) ? state.rate : 1,
      paused: state.paused || undefined, retry: state.retry || undefined,
      playbackId: state.paused ? undefined : randomUUID(), playedAt: now(),
      spot: state.spot, recoveryOffset: state.recoveryOffset, legacy: state.legacy, originalSource: state.originalSource,
    };
    library?.track(callerId, callId, next, recording);
    const message = prefix + (announce ? `Now playing ${listLabel(list, recording)}. ` : '');
    if (state.paused) {
      return listen(callId, next, say(message + 'Paused. Press 2 to resume.') + '<Pause length="60"/>');
    }
    const token = audioTokenFor(recording, secret(), next.offsetSeconds, next.playbackId, next.rate, next.originalSource);
    if (announce && recording.source === 'torahanytime') warmAudio(token);
    const stream = state.legacy ? null : offerStream(token, callId, next);
    if (stream) {
      const action = new URL(actionUrl());
      action.searchParams.set('state', encodeToken({ ...next, streamId: stream.id, callId, v: 2, layout: 29 }, secret(), now(), 21600));
      const url = new URL('/api/hotline/stream', audioBaseUrl());
      url.protocol = 'wss:';
      return twiml([(message ? say(message) : ''),
        `<Connect><Stream url="${xmlEscape(url.toString())}" authBearerToken="${xmlEscape(stream.bearer)}" realtime="true"/></Connect>`,
        redirect(action.toString())]);
    }
    const play = `<Play>${xmlEscape(`${audioBaseUrl()}/api/hotline/audio/${encodeURIComponent(token)}/audio.mp3`)}</Play>`;
    return listen(callId, next, (message ? say(message) : '') + play, { timeout: 1 });
  }

  function speed(callId, state) {
    return listen(callId, { ...state, mode: 'speed' }, say('Playback speed. Press 1 for three-quarter speed, 2 for normal, 3 for one and a quarter, 4 for one and a half, 5 for one and three quarters, or 6 for double speed. Press star to go back.'));
  }

  function ended(callId, state, failed, prefix = '') {
    return listen(callId, { ...state, mode: 'ended', failed, paused: true },
      say(prefix + (failed ? 'This shiur could not load. Press 2 to retry, pound for the next shiur, or star to go back.'
        : 'This shiur has finished. Press pound for the next shiur, 0 for the previous shiur, or star to go back.')));
  }

  async function control(catalog, callId, callerId, state, digit, at) {
    const recording = catalog.recordingsById.get(state.recordingId);
    if (!recording) return main(callId, '', 'This shiur is no longer available. ');
    const saved = bookmarkState(state, recording, at);
    if (state.mode === 'speed') {
      if (digit !== '*' && !/^[1-6]$/.test(digit)) return speed(callId, state);
      return playback(catalog, callId, callerId, {
        ...state, rate: digit === '*' ? state.rate : rates[Number(digit) - 1], paused: false,
      });
    }
    if (digit === '*') {
      library?.stop(callerId, callId, state.mode === 'ended' && !state.failed ? null : saved);
      return state.list.kind === 'single' ? main(callId) : announceList(catalog, callId, state.list);
    }
    if (digit === '0' || digit === '#') {
      const recordings = listItems(catalog, state.list);
      const index = recordings.findIndex(item => item.id === state.recordingId);
      const target = index < 0 ? null : recordings[index + (digit === '0' ? -1 : 1)];
      if (!target) return state.mode === 'ended' ? ended(callId, state, state.failed)
        : playback(catalog, callId, callerId, { ...state, ...saved }, digit === '0' ? 'This is the first shiur in the list. ' : 'This is the last shiur in the list. ');
      library?.stop(callerId, callId, state.mode === 'ended' && !state.failed ? null : saved);
      return playback(catalog, callId, callerId, { list: state.list, recordingId: target.id, rate: state.rate }, '', true);
    }
    if (digit === '2') return playback(catalog, callId, callerId, {
      ...state, ...saved, paused: state.mode !== 'ended' && !state.paused, retry: 0,
      offsetSeconds: state.mode === 'ended' && !state.failed ? 0 : saved.offsetSeconds,
    });
    if (digit === '8') {
      const paused = { ...state, ...saved, paused: true, playbackId: undefined };
      library?.track(callerId, callId, paused, recording);
      return speed(callId, paused);
    }
    if (digit === '7') {
      let prefix = 'Spot bookmarked for this call. ';
      if (callerId && library?.saveSpot) {
        const persisted = await withDeadline(library.saveSpot(callerId, recording.id, saved.offsetSeconds), 1500).catch(() => false);
        if (persisted) prefix = 'Spot bookmarked. ';
      }
      return playback(catalog, callId, callerId, { ...state, ...saved, spot: saved.offsetSeconds }, prefix);
    }
    if (digit === '9') {
      const profile = state.spot == null && callerId && library
        ? await withDeadline(library.get(callerId), 1000).catch(() => null) : null;
      const spot = state.spot ?? (Object.hasOwn(profile?.spots || {}, recording.id) ? profile.spots[recording.id] : undefined);
      if (spot == null) {
        if (state.mode === 'ended') return ended(callId, state, state.failed, 'No bookmark for this shiur. ');
        return playback(catalog, callId, callerId,
          { ...state, ...saved, paused: false, retry: 0, recoveryOffset: undefined }, 'No bookmark for this shiur. Resuming. ');
      }
      return playback(catalog, callId, callerId, { ...state, offsetSeconds: spot, paused: false, retry: 0 }, 'Returning to your bookmark. ');
    }
    if (Object.hasOwn(seekSeconds, digit)) return playback(catalog, callId, callerId, {
      ...state, offsetSeconds: saved.offsetSeconds + seekSeconds[digit], paused: false, retry: 0, recoveryOffset: audioStatus(state.playbackId)?.startedAt ? saved.offsetSeconds : state.recoveryOffset ?? saved.offsetSeconds,
    });
    if (state.mode === 'ended') return ended(callId, state, state.failed);
    if (digit || state.paused) return playback(catalog, callId, callerId, { ...state, ...saved });
    const status = audioStatus(state.playbackId);
    const duration = Number(status?.duration || recording.durationSeconds);
    const expectedEnd = status?.segmentEnd || duration;
    const failed = status?.preparing || status?.failed || !status?.startedAt || (expectedEnd > 0 && saved.offsetSeconds + 5 < expectedEnd);
    if (!failed && status?.segmentEnd) {
      return playback(catalog, callId, callerId, { ...state, offsetSeconds: status.segmentEnd, retry: 0,
        originalSource: undefined, recoveryOffset: undefined });
    }
    if (failed) onPlaybackIssue(status, state);
    const didNotPlay = !status?.startedAt || at - status.startedAt < 5000;
    if (failed && didNotPlay && state.recoveryOffset != null) {
      return playback(catalog, callId, callerId, {
        ...state, offsetSeconds: state.recoveryOffset, recoveryOffset: undefined, retry: 0,
      }, 'That jump did not load. Resuming from your previous spot. ');
    }
    if (failed && (state.retry || 0) < 2) return playback(catalog, callId, callerId,
      { ...state, ...saved, offsetSeconds: didNotPlay ? state.offsetSeconds : saved.offsetSeconds,
        recoveryOffset: undefined, originalSource: status?.prepared || !status?.startedAt || undefined,
        retry: (state.retry || 0) + 1 }, state.retry ? '' : 'The recording is loading. One moment. ');
    if (!failed) library?.complete(callerId, recording.id, state.list).catch(() => {});
    library?.stop(callerId, callId, failed ? saved : null);
    return ended(callId, { ...state, ...saved, playbackId: undefined }, failed);
  }

  function loading(callId, state, digit, at) {
    if ((state.waits || 0) >= 3) return main(callId, '', 'The library is temporarily unavailable. ');
    return listen(callId, { mode: 'loading', next: { ...state, waits: (state.waits || 0) + 1 }, digit, at },
      say('The library is loading. Please stay on the line, or press star for the main menu.') + '<Pause length="2"/>', { timeout: 1 });
  }

  async function respond({ token = '', callId = '', callerId, digit = '' }) {
    let at = now();
    const decoded = token.length < 4096 ? decodeToken(token, secret(), at) : null;
    if (decoded?.layout !== 29 || decoded.callId !== callId) return main(callId);
    const { exp, v, layout, callId: _callId, ...menu } = decoded;
    let state = menu;
    digit = String(digit).trim();
    if (digit.length > 1) digit = digit.replace(/#$/, '');

    if (state.mode === 'loading') {
      if (digit === '*') return main(callId);
      ({ digit, at, next: state } = state);
    }
    if (state.mode === 'main') {
      if (digit === '2') return lookup(callId, 'rabbi-search');
      if (digit === '6') return advanced(callId);
      if (digit === '7') return listen(callId, { mode: 'playback-help' },
        say(playbackHelp) + say('Press star to return to the main menu.'));
      if (!/^\d{4,64}$/.test(digit) && !['1', '3', '4', '8'].includes(digit) && !(digit === '5' && state.holidays?.length)) return main(callId);
    }
    if (state.mode === 'playback-help') return main(callId);
    if (state.mode === 'advanced') {
      if (digit === '*') return main(callId);
      if (digit === '1') return lookup(callId, 'time');
      if (digit === '2') return lookup(callId, 'daf');
      if (!/^\d{4,64}$/.test(digit)) return advanced(callId);
    }
    if (state.mode === 'rabbi-search') {
      if (digit === '*') return main(callId);
      if (digit === '#') return rabbiDirectory(callId);
      if (!/^[2-9]{3}$/.test(digit) && !/^\d{4,64}$/.test(digit)) return lookup(callId, state.mode);
    }
    if (state.mode === 'rabbi-directory') {
      if (digit === '*') return lookup(callId, 'rabbi-search');
      if (!['1', '2'].includes(digit) && !/^\d{4,64}$/.test(digit)) return rabbiDirectory(callId);
    }
    if (state.mode === 'time' || state.mode === 'daf') {
      if (digit === '*') return advanced(callId);
      if (!/^\d{1,4}$/.test(digit) || Number(digit) < 1) {
        return lookup(callId, state.mode, digit ? 'Enter a valid number. ' : '');
      }
    }
    try {
      const catalog = await getCatalog();
      if (['main', 'list', 'rabbi-search', 'rabbi-directory', 'advanced'].includes(state.mode) && /^\d{4,64}$/.test(digit)) {
        const target = resolveHotlineId(digit);
        if (target?.kind === 'recording' && catalog.recordingsById.has(target.id)) {
          return playback(catalog, callId, callerId, { recordingId: target.id, list: { kind: 'single', id: target.id } }, '', true);
        }
        if (target?.kind === 'rabbi' || target?.kind === 'folder') {
          const selection = { kind: 'rabbi', id: target.rabbiId || target.id, ...(target.kind === 'folder' ? { folderId: target.id } : {}) };
          return announceList(catalog, callId, { ...selection, kind: rabbiFolderChoices(catalog, selection).length ? 'folders' : 'rabbi' });
        }
        return main(callId, '', 'That hotline ID is unavailable. Please try again. ');
      }
      if (state.mode === 'main') {
        if (digit === '8') {
          const profile = callerId && library ? await withDeadline(library.get(callerId), 1600) : null;
          const ids = [...new Set([profile?.resume?.recordingId, ...(profile?.recent || [])].filter(Boolean))];
          if (!ids.some(id => catalog.recordingsById.has(id))) return main(callId, '', 'No previous shiurim were found. ');
          return announceList(catalog, callId, { kind: 'recent', ids }, 0, 'Previously played shiurim. ');
        }
        const lists = { 1: { kind: 'featured' }, 3: { kind: 'categories' }, 4: { kind: 'parsha' }, 5: { kind: 'holiday', ids: state.holidays } };
        const list = lists[digit];
        return announceList(catalog, callId, shelfKinds.has(list.kind) ? { kind: 'shelf-rabbis', shelf: list } : list);
      }
      if (state.mode === 'rabbi-search') {
        const list = { kind: 'rabbis', query: digit };
        return listItems(catalog, list).length ? announceList(catalog, callId, list)
          : lookup(callId, 'rabbi-search', 'No matching Rabbis. ');
      }
      if (state.mode === 'rabbi-directory') return announceList(catalog, callId, { kind: 'rabbis', group: digit });
      if (state.mode === 'time') return announceList(catalog, callId, { kind: 'shmuz', minutes: Number(digit) });
      if (state.mode === 'daf') return announceList(catalog, callId, { kind: 'daf', number: Number(digit) });
      if (state.mode === 'playing' && state.streamId) {
        const outcome = takeStream(state.streamId, callId);
        const recording = catalog.recordingsById.get(state.recordingId);
        if (!recording) return main(callId);
        const resumed = { ...state, streamId: undefined, offsetSeconds: outcome?.offset ?? state.offsetSeconds };
        if (outcome?.digit) return await control(catalog, callId, callerId, resumed, outcome.digit, at);
        if (outcome?.completed) {
          library?.complete(callerId, state.recordingId, state.list).catch(() => {});
          library?.stop(callerId, callId, null);
          return ended(callId, resumed, false);
        }
        return playback(catalog, callId, callerId, { ...resumed, legacy: true }, '');
      }
      if (['playing', 'speed', 'ended'].includes(state.mode)) return await control(catalog, callId, callerId, state, digit, at);
      if (state.mode !== 'list') return main(callId);

      const { list } = state;
      if (digit === '*') return goBack(catalog, callId, list);
      const items = listItems(catalog, list);
      if (state.fingerprint !== listFingerprint(items)) {
        return announceList(catalog, callId, list, 0, 'The list changed. Please choose again. ');
      }
      if (!digit) return announceList(catalog, callId, list, state.start + announcementsPerResponse);
      const selected = /^\d+$/.test(digit) ? items[Number(digit) - 1] : null;
      if (!selected) return announceList(catalog, callId, list, state.start, 'Please enter a valid option. ');
      if (list.kind === 'categories') {
        const children = categoryMenuItems(catalog, selected.id);
        if (!selected.recordingsOnly && children.length) return announceList(catalog, callId, { kind: 'categories', id: selected.id });
        return announceList(catalog, callId, { kind: 'category', id: selected.id, parentId: list.id });
      }
      if (list.kind === 'shelf-rabbis') {
        return announceList(catalog, callId, { kind: 'shelf-rabbi', shelf: list.shelf, id: selected.id });
      }
      if (list.kind === 'rabbis') {
        const selection = { kind: 'rabbi', id: selected.id, directory: list };
        return announceList(catalog, callId, { ...selection, kind: rabbiFolderChoices(catalog, selection).length ? 'folders' : 'rabbi' });
      }
      if (list.kind === 'folders') {
        const selection = { kind: 'rabbi', id: list.id, folderId: selected.id || list.folderId, directory: list.directory };
        if (selected.id && rabbiFolderChoices(catalog, selection).length) {
          return announceList(catalog, callId, { ...selection, kind: 'folders' });
        }
        return announceList(catalog, callId, { ...selection, parent: list });
      }
      let resume;
      if (list.kind === 'recent' && callerId && library) {
        const profile = await withDeadline(library.get(callerId), 1600);
        resume = profile.resume?.recordingId === selected.id ? profile.resume
          : Object.hasOwn(profile.positions || {}, selected.id) ? profile.positions[selected.id] : null;
      }
      return playback(catalog, callId, callerId, {
        recordingId: selected.id, list, offsetSeconds: resume?.offsetSeconds, rate: resume?.rate,
      }, '', true);
    } catch (error) {
      log('catalog_wait', error, { mode: state.mode, recordingId: state.recordingId });
      return loading(callId, state, digit, at);
    }
  }
  return { voice, respond };
}

module.exports = { createHotlineMenu };
