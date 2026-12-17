const crypto = require('node:crypto');
const { RestClient } = require('@signalwire/compatibility-api');
const { getDescendantCategoryIds } = require('./category-tree');
const { titleDateParts } = require('./home-calendar');
const { indexLibrary, spokenDate } = require('./hotline-library');

const maxMenuItems = 9;
const tokenLifetimeSeconds = 15 * 60;

function isHotlineEnabled(env = process.env) {
  let baseUrl;
  let voiceUrl;
  let gatherUrl;
  try {
    baseUrl = new URL(String(env.HOTLINE_PUBLIC_BASE_URL || '').trim());
    voiceUrl = new URL(String(env.SIGNALWIRE_VOICE_WEBHOOK_URL || '').trim());
    gatherUrl = new URL(String(env.SIGNALWIRE_GATHER_WEBHOOK_URL || '').trim());
  } catch {
    return false;
  }
  const secure = (url) => url.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname);
  return env.HOTLINE_ENABLED === 'true'
    && Boolean(String(env.SIGNALWIRE_SIGNING_KEY || '').trim())
    && Boolean(String(env.SIGNALWIRE_VOICE_WEBHOOK_URL || '').trim())
    && Boolean(String(env.SIGNALWIRE_GATHER_WEBHOOK_URL || '').trim())
    && secure(baseUrl) && secure(voiceUrl) && secure(gatherUrl);
}

function xmlEscape(value) {
  return String(value || '').replace(/[<>&'"]/g, (character) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
  }[character]));
}

function twiml(parts) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${parts.join('')}</Response>`;
}

function say(text, options = {}) {
  const voice = xmlEscape(options.voice || 'Polly.Joey');
  const textToSpeak = String(text || '');
  const isEnglish = !options.language || /^en(?:-|$)/i.test(options.language);
  const spokenText = isEnglish
    ? textToSpeak.replace(/\b(?:shiurim|shuirim)\b/gi, 'shee-oo-rim')
      .replace(/\b(?:shiur|shuir)\b/gi, 'shee-oor')
      .replace(/\bRabbi\s+[EY]\.?\s+Feldst(?:ei|ie|ee)n\b/gi, 'Rabbi Y Feldsteen')
      .replace(/\bFeldst(?:ei|ie)n\b/gi, 'Feldsteen')
      .replace(/\b(?:(?:Rabbi|Reb)\s+)?Sruly\s+Bornstein\b/gi, 'Reb Srooly Bornsteen')
    : textToSpeak;
  // Only named Hebrew/Torah terms get overrides; English ch keeps its usual sound.
  const pronunciationRules = [
    [/\b(?:chummus|chumus|hummus|khummus)\b/i, 'Khoo-moos'],
    [/\bchaim\b/i, 'Khaim'],
    [/\bchabad\b/i, 'Khabad'],
    [/\bmachlokes\b/i, 'Makhlokes'],
    [/\b(?:halacha|halachah)\b/i, 'Halakha'],
    [/\b(?:chabura|chaburah)\b/i, 'Kha-boo-rah'],
    [/\b(?:challah|challa)\b/i, 'Kha-lah'],
    [/\b(?:chesed|chessed)\b/i, 'Kheh-sed'],
    [/\bchumash\b/i, 'Khoo-mahsh'],
    [/\bchinuch\b/i, 'Khee-nookh'],
    [/\bmordechai\b/i, 'Mor-deh-khai'],
    [/\b(?:chanukah|chanukkah|hanukah|hanukkah|chanookah|chanuka|chanaka|chanakah|hanuka|hanaka)\b/i, 'Kha-noo-kah'],
    [/\b(?:shavuot|shavuos|shavuoth)\b/i, 'Shah-voo-oht'],
    [/\b(?:sukkot|sukkos|succos|succot)\b/i, 'Soo-koht'],
    [/\b(?:pesach|pessach)\b/i, 'Peh-sakh'],
    [/\b(?:rosh hashana|rosh hashanah|rosh hashonoh)\b/i, 'Rosh hah-shah-nah'],
    [/\b(?:yom kippur|yom kippurim)\b/i, 'Yohm kee-poor'],
    [/\b(?:simchat torah|simchas torah)\b/i, 'Sim-khat Torah'],
    [/\b(?:shmuz|shmooz)\b/i, 'shmooz'],
    [/\b(?:shmuessin|shmuessen|shmuesin|shmuzin)\b/i, 'shmoo-ess-in'],
    [/\b(?:bekiyus|bikiyus|bekius)\b/i, 'beh-kee-oos'],
    [/\b(?:biyun|beyun|iyun)\b/i, 'ee-yoon'],
    [/\b(?:cheshvan|heshvan)\b/i, 'Khesh-vahn'],
    [/\b(?:kislev|kisleiv)\b/i, 'Kiss-lev'],
  ];
  // Match source text once, before inserting XML, so aliases never rewrite SSML
  // tags or attributes and each word receives only one pronunciation override.
  const matcher = new RegExp([
    '\\bRabbi Y Feldsteen\\b',
    ...pronunciationRules.map(([pattern]) => pattern.source),
  ].join('|'), 'gi');
  let pronounced = '';
  let cursor = 0;
  if (isEnglish) {
    for (const match of spokenText.matchAll(matcher)) {
      pronounced += xmlEscape(spokenText.slice(cursor, match.index));
      const word = match[0];
      if (word === 'Rabbi Y Feldsteen') {
        pronounced += '<phoneme alphabet="ipa" ph="ˈræbaɪ waɪ ˈfɛldstiːn">Rabbi Y Feldsteen</phoneme>';
      } else {
        const rule = pronunciationRules.find(([pattern]) => pattern.test(word));
        const alias = rule[1];
        pronounced += `<sub alias="${xmlEscape(alias)}">${xmlEscape(word)}</sub>`;
      }
      cursor = match.index + word.length;
    }
    pronounced += xmlEscape(spokenText.slice(cursor));
  } else {
    pronounced = xmlEscape(spokenText);
  }
  const language = options.language ? ` language="${xmlEscape(options.language)}"` : '';
  return `<Say voice="${voice}"${language}>${options.warm ? `<prosody rate="92%" pitch="+4%">${pronounced}</prosody>` : options.energetic ? `<prosody pitch="+6%">${pronounced}</prosody>` : pronounced}</Say>`;
}

// Send Hebrew spelling to a Hebrew voice so chet and khaf keep their sound.
const hebrewSpeech = [
  [/\b(?:chanukah|chanukkah|hanukah|hanukkah|chanookah|chanuka|chanaka|chanakah|hanuka|hanaka|khanukah|kanukah)\b/i, 'חֲנֻכָּה'],
  [/\bma[’' -]?o[sz]\s+t[sz]ur\b/i, 'מָעוֹז צוּר'],
  [/\b(?:chummus|chumus|hummus|khummus)\b/i, 'חוּמוּס'],
  [/\bchaim\b/i, 'חַיִּים'],
  [/\bchabad\b/i, 'חַבָּ״ד'],
  [/\bchumash\b/i, 'חוּמָשׁ'],
  [/\bchinuch\b/i, 'חִינּוּךְ'],
  [/\bmordechai\b/i, 'מָרְדֳּכַי'],
  [/\b(?:halacha|halachah)\b/i, 'הֲלָכָה'],
  [/\b(?:chabura|chaburah|chavura|chavurah)\b/i, 'חֲבוּרָה'],
  [/\b(?:challah|challa)\b/i, 'חַלָּה'],
  [/\b(?:chesed|chessed)\b/i, 'חֶסֶד'],
  [/\b(?:pesach|pessach)\b/i, 'פֶּסַח'],
  [/\b(?:simchat|simchas)\s+torah\b/i, 'שִׂמְחַת תּוֹרָה'],
  [/\b(?:lech\s+lecha|lech\s+lecho)\b/i, 'לֶךְ לְךָ'],
  [/\b(?:vayishlach|vayishlakh)\b/i, 'וַיִּשְׁלַח'],
  [/\b(?:miketz|mikeitz)\b/i, 'מִקֵּץ'],
  [/\b(?:lechayim|l[’']chaim|lchaim)\b/i, 'לְחַיִּים'],
  [/\b(?:kiddushin|kidushin)\b/i, 'קִדּוּשִׁין'],
  [/\b(?:toldos|toldot)\b/i, 'תּוֹלְדוֹת'],
];
const mixedSpeech = new RegExp([
  '[א-ת][\\u0591-\\u05F4]*(?:[ \\t־״׳—–,!?]+[א-ת][\\u0591-\\u05F4]*)*',
  ...hebrewSpeech.map(([pattern]) => pattern.source),
].join('|'), 'giu');

function sayHotline(text) {
  const message = String(text || '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s*\.{2,}\s*/g, ' ')
    .replace(/(^|\s)[.·•]+(?=\s|$)/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .trim();
  const parts = [];
  const english = phrase => {
    if (!/[\p{L}\p{N}]/u.test(phrase)) return;
    parts.push(say(phrase.trim(), { warm: true }));
  };
  let cursor = 0;
  for (const match of message.matchAll(mixedSpeech)) {
    english(message.slice(cursor, match.index));
    const hebrew = hebrewSpeech.find(([pattern]) => pattern.test(match[0]))?.[1] || match[0];
    parts.push(say(hebrew, { voice: 'gcloud.he-IL-Standard-B', language: 'he-IL', warm: true }));
    cursor = match.index + match[0].length;
  }
  english(message.slice(cursor));
  return parts.join('');
}

function gather(action, prompt, options = {}) {
  const digits = options.digits || 1;
  const timeout = options.timeout || 15;
  // Continue with the same signed menu if the caller needs more time.
  return `<Gather input="${options.input === 'speech dtmf' ? 'speech dtmf' : 'dtmf'}"${options.input === 'speech dtmf' ? ` speechTimeout="auto" language="${xmlEscape(options.language || 'en-US')}" hints="${xmlEscape(String(options.hints || '').slice(0, 1000))}"` : ''} numDigits="${digits}" timeout="${timeout}" action="${xmlEscape(action)}" method="POST" actionOnEmptyResult="true" finishOnKey="${xmlEscape(options.finishOnKey || '')}">${prompt}</Gather>${redirect(action)}`;
}

function redirect(url) {
  return `<Redirect method="POST">${xmlEscape(url)}</Redirect>`;
}

function tokenSignature(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function encodeToken(payload, secret, now = Date.now(), lifetimeSeconds = tokenLifetimeSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + lifetimeSeconds })).toString('base64url');
  return `${body}.${tokenSignature(body, secret)}`;
}

function decodeToken(token, secret, now = Date.now()) {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature || !/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]+$/.test(signature)) return null;
  const expected = tokenSignature(body, secret);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Number(payload.exp) >= Math.floor(now / 1000) ? payload : null;
  } catch {
    return null;
  }
}

function verifySignalWireSignature({ signature, signingKey, url, params = {} }) {
  if (!signature || !signingKey || !url || !params || typeof params !== 'object') return false;
  return RestClient.validateRequest(signingKey, signature, url, params);
}

function exactWebhookUrl(configuredUrl, requestUrl) {
  try {
    const configured = new URL(String(configuredUrl || ''));
    const request = new URL(String(requestUrl || ''), configured.origin);
    if (request.pathname !== configured.pathname) return null;
    configured.search = request.search;
    return configured.toString();
  } catch {
    return null;
  }
}

function recordingLabel(recording) {
  const title = String(recording?.title || '').trim();
  return title || String(recording?.name || '').trim() || 'Untitled shiur';
}

const shortDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

// Date-led titles often include the weekday, time, parsha, and Hebrew date.
const dateTitlePrefix = /^(?:(?:sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?)[.,]?\s+)?(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:20\d{2}|\d{2})|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2},?\s+(?:20\d{2}|\d{2}))\b/i;

function spokenRecordingTitle(recording, locale) {
  const isRabbiOnly = (value) => {
    const name = String(recording?.rabbiName || recording?.rabbi || '').trim();
    const comparable = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/^rabbi|^reb/, '').replace(/feldst(?:ei|ie|ee)n$/, 'feldsteen');
    return name && comparable(value) === comparable(name);
  };
  let title = String(recording?.title || '').trim();
  if (!title || isRabbiOnly(title)) {
    const filename = String(recording?.name || '').trim().replace(/\.(?:aac|m4a|m4b|mp3|mp4|wav|ogg|opus|flac|wma|webm)$/i, '');
    title = filename && !isRabbiOnly(filename) ? filename : '';
  }
  const dateLabel = String(recording?.recordedDateLabel || '').trim();
  if (dateLabel && title.endsWith(` — ${dateLabel}`)) title = title.slice(0, -dateLabel.length - 3).trim();
  const datePrefix = dateTitlePrefix.exec(title)?.[1];
  const titleDate = datePrefix && titleDateParts({ title: datePrefix }, new Date(), 'UTC')?.date;
  if (title && (!titleDate || /[א-ת]/u.test(title)) && !isRabbiOnly(title)) return title;
  for (const value of [titleDate, recording?.recordingDate, recording?.englishDate, recording?.date, recording?.recordedAt]) {
    const day = String(value || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const parsed = new Date(day);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) continue;
    return locale === 'en-US'
      ? shortDate.formatToParts(parsed).filter((part) => part.type !== 'literal').map((part) => part.value).join(' ')
      : spokenDate(day, locale);
  }
  return '';
}

function spokenRecordingLabel(recording, locale = 'en-US') {
  const rabbi = String(recording?.rabbiName || '').trim() || recording?.rabbi;
  const category = String(recording?.category || '').trim() || recording?.categoryPath?.at(-1)?.name;
  return [rabbi, spokenRecordingTitle(recording, locale) || (rabbi ? 'Untitled shiur' : ''), category]
    .map((value) => String(value || '').trim()).filter(Boolean).join('. ');
}

function selectionPrompt(items, intro) {
  const lines = items.slice(0, maxMenuItems).map((item, index) => `${index + 1}. ${spokenRecordingLabel(item) || 'Recording details unavailable'}`);
  return `${say(intro)}${lines.map((line) => say(line)).join('')}${say('Enter a number to listen. Press 9 to repeat or 0 for the main menu.')}`;
}

function validIntroAudioUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function introAudioUrlForCall(originalUrl, alternateUrl, callSid, additionalUrls = []) {
  const original = validIntroAudioUrl(originalUrl);
  const alternate = validIntroAudioUrl(alternateUrl);
  const extras = additionalUrls.map(validIntroAudioUrl).filter(Boolean);
  if (extras.length) {
    const choices = [...new Set([original, alternate, ...extras].filter(Boolean))];
    const digest = crypto.createHash('sha256').update(String(callSid || '')).digest();
    return choices[digest.readUInt32BE(0) % choices.length];
  }
  if (!alternate || !original) return original;
  const digest = crypto.createHash('sha256').update(String(callSid || '')).digest();
  return digest[0] < 128 ? original : alternate;
}

function menuPrompt(actionUrl, introAudioUrl = null) {
  const intro = validIntroAudioUrl(introAudioUrl);
  return twiml([
    gather(actionUrl, [
      ...(intro ? [`<Play>${xmlEscape(intro)}</Play>`] : []),
      say('Welcome to Shivti Torah.'),
      say('Press 1 for featured shiurim.'),
      say('Press 2 to browse by Rabbi.'),
      say('Press 3 to browse by Category.'),
      say("Press 4 for this week's Parsha."),
      say('Press 9 to repeat this menu, or 0 for the main menu.'),
    ].join('')),
  ]);
}

function menuSectionForDigit(digit, catalog) {
  return ({
    '1': ['Featured shiurim', catalog.featured],
    '4': ["This week's Parsha", catalog.parsha],
  })[String(digit)] || null;
}

function categorySelectionPrompt(categories) {
  return `${say('Choose a category.')}${categories.slice(0, maxMenuItems).map((category, index) => say(`${index + 1}. ${category.name}`)).join('')}${say('Press 9 to repeat, star for the previous menu, or 0 for the main menu.')}`;
}

function categoryMenuItems(catalog, parentId = null) {
  const categories = catalog.categories;
  const knownIds = new Set(categories.map((category) => category.id));
  const children = categories.filter((category) => parentId
    ? category.parentId === parentId
    : !category.parentId || !knownIds.has(category.parentId));
  const parent = categories.find((category) => category.id === parentId);
  // Keep recordings assigned directly to a parent reachable alongside its children.
  if (parent && children.length && catalog.recordings.some((recording) => recording.categoryId === parentId)) {
    return [...children, { ...parent, name: `All shiurim in ${parent.name}`, recordingsOnly: true }];
  }
  return children;
}

function playbackPrompt(actionUrl, recording, audioUrl) {
  return twiml([
    gather(actionUrl, [
      say(`Now playing: ${spokenRecordingLabel(recording) || 'Recording details unavailable'}.`),
      `<Play>${xmlEscape(audioUrl)}</Play>`,
      say('Press 1 to go back 30 seconds.'),
      say('Press 3 to go forward 30 seconds.'),
      say('Press 4 to go back 1 minute.'),
      say('Press 6 to go forward 1 minute.'),
      say('Press 7 to go back 5 minutes.'),
      say('Press 9 to go forward 5 minutes.'),
      say('Press star to return to the previous menu.'),
    ].join('')),
  ]);
}

function normalizeCatalog(catalog) {
  const recordings = Array.isArray(catalog?.recordings) ? catalog.recordings.filter((recording) => recording?.id && recording?.streamUrl) : [];
  const categories = (Array.isArray(catalog?.categories) ? catalog.categories : [])
    .filter((category) => category?.enabled !== false && category?.id && category?.name)
    .map((category) => {
      const descendantIds = getDescendantCategoryIds(catalog.categories, category.id);
      return {
        ...category,
        recordingIds: recordings
          .filter((recording) => descendantIds.has(recording.categoryId) || recording.topicIds?.some(id=>descendantIds.has(id)) || recording.categoryPath?.some((parent) => parent.id === category.id))
          .map((recording) => recording.id),
      };
    })
    .filter((category) => category.recordingIds.length);
  const holidays = (Array.isArray(catalog?.holidays) ? catalog.holidays : [])
    .filter((holiday) => holiday?.name)
    .map((holiday) => ({
      id: String(holiday.name).trim(),
      name: String(holiday.name).trim(),
      recordingIds: (Array.isArray(holiday.recordings) ? holiday.recordings : [])
        .map((recording) => recording?.id)
        .filter((id) => recordings.some((recording) => recording.id === id)),
    }))
    .filter((holiday) => holiday.id && holiday.recordingIds.length);
  const parsha = catalog?.parsha || [];
  const parshaByRabbi = new Map();
  for (const recording of parsha) {
    const id = recording.rabbiId || recording.rabbiName || 'unknown';
    if (!parshaByRabbi.has(id)) parshaByRabbi.set(id, []);
    parshaByRabbi.get(id).push(recording);
  }
  const isShmuzCategory = (name) => /^(?:shm[ou]+z(?:in|im)?|shm[ou]+e?ss?(?:en|in|im)|שמועס(?:ין|ים)?)$/i.test(String(name || '').trim());
  const shmuzIds = new Set(categories.filter((category) => isShmuzCategory(category.name)).flatMap((category) => category.recordingIds));
  const shmuz = recordings.filter((recording) => Number(recording.durationSeconds) > 0
    && (shmuzIds.has(recording.id) || isShmuzCategory(recording.category)
      || recording.categoryPath?.some((category) => isShmuzCategory(category.name))));
  return {
    recordings,
    ...indexLibrary(recordings),
    featured: (catalog?.featured || recordings.filter((recording) => recording.featured)),
    parsha,
    holidays,
    parshaByRabbi,
    shmuz,
    pfeifer: recordings.filter((recording) => recording.source === 'torahanytime' || /pfeifer/i.test(`${recording.rabbiName || ''} ${recording.category || ''}`)).slice(0, maxMenuItems),
    categories,
    rabbis: [...new Map(recordings.map((recording) => [recording.rabbiId || recording.rabbiName || 'unknown', { id: recording.rabbiId || recording.rabbiName || 'unknown', name: recording.rabbiName || 'Other', recordings: [] }])).values()].map((rabbi) => ({ ...rabbi, recordings: recordings.filter((recording) => (recording.rabbiId || recording.rabbiName || 'unknown') === rabbi.id) })).filter((rabbi) => rabbi.recordings.length)
      .sort((left, right) => left.name.replace(/^rabbi\s+/i, '').localeCompare(right.name.replace(/^rabbi\s+/i, ''), 'en', { sensitivity: 'base' })),
  };
}

function selectionForDigit(items, digit) {
  const index = Number(digit) - 1;
  return Number.isInteger(index) && index >= 0 && index < items.length ? items[index] : null;
}

function controlForDigit(digit) {
  return ({
    '1': -30,
    '3': 30,
    '4': -60,
    '6': 60,
    '7': -300,
    '9': 300,
    '*': 'previous-menu',
  })[String(digit)] || null;
}

function playbackOffset(currentOffset, delta, durationSeconds) {
  const current = Number(currentOffset) || 0;
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  return Math.max(0, Math.min(duration, current + Number(delta)));
}

const hotlineSegmentSeconds = 600;

function audioTokenFor(recording, secret, offsetSeconds = 0, playbackId, rate = 1, originalSource = false) {
  const duration = Number(recording.durationSeconds);
  const playback = {
    recordingId: recording.id, playbackId,
    ...(playbackId && duration > hotlineSegmentSeconds ? { duration } : {}),
    ...(playbackId && !(duration > 0) && recording.mimeType === 'audio/mpeg' ? { unknownDuration: true } : {}),
    ...(originalSource ? { originalSource: true } : {}),
  };
  const ratePayload = rate !== 1 && [0.75, 1.25, 1.5, 1.75, 2].includes(rate) ? { rate } : {};
  const offset = Number(offsetSeconds);
  const offsetPayload = Number.isFinite(offset) && offset > 0 ? { offsetSeconds: offset } : {};
  if (recording.source === 'torahanytime' && /^https?:\/\//i.test(String(recording.streamUrl))) {
    return encodeToken({ kind: 'external', url: recording.streamUrl, ...offsetPayload, ...ratePayload, ...playback }, secret, Date.now(), 6 * 60 * 60);
  }
  return encodeToken({ kind: 'drive', id: recording.id, ...offsetPayload, ...ratePayload, ...playback }, secret, Date.now(), 6 * 60 * 60);
}

module.exports = {
  audioTokenFor, hotlineSegmentSeconds,
  controlForDigit,
  decodeToken,
  encodeToken,
  exactWebhookUrl,
  gather,
  introAudioUrlForCall,
  isHotlineEnabled,
  maxMenuItems,
  menuPrompt,
  menuSectionForDigit,
  normalizeCatalog,
  categorySelectionPrompt,
  categoryMenuItems,
  playbackOffset,
  playbackPrompt,
  recordingLabel,
  spokenRecordingLabel,
  spokenRecordingTitle,
  redirect,
  selectionForDigit,
  selectionPrompt,
  say,
  sayHotline,
  twiml,
  verifySignalWireSignature,
  xmlEscape,
};
