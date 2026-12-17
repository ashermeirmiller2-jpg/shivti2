const { matchesHolidayRecording } = require('./holiday-matching');
const defaultTimeZone = 'America/New_York';
const { hasDisplayableRecordingTitle } = require('./recording-title');
let hebcal;

async function initializeHomeCalendar() {
  hebcal ||= await import('@hebcal/core');
}

function localDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
}

function dateString(parts) {
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function dateOnlyToUtc(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const value = new Date(`${date}T12:00:00.000Z`);
  return Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date ? null : value;
}

function toHebrewDate(value, timeZone, defaultYear = 5787) {
  if (!hebcal) return null;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const day = Number(value.day);
    const monthNames = {
      nisan: 1, iyyar: 2, iyar: 2, sivan: 3, tamuz: 4, tammuz: 4, av: 5, elul: 6,
      tishrei: 7, tishri: 7, cheshvan: 8, heshvan: 8, kislev: 9, tevet: 10, teves: 10,
      shvat: 11, shevat: 11, 'adar i': 12, 'adar 1': 12, adar: 12, 'adar ii': 13, 'adar 2': 13,
    };
    const month = Number(value.month) || monthNames[String(value.month || '').trim().toLowerCase()];
    const year = Number(value.year);
    if (Number.isInteger(day) && Number.isInteger(month) && month >= 1 && month <= 13 && day >= 1 && day <= 30) {
      try {
        return new hebcal.HDate(day, month, Number.isInteger(year) ? year : defaultYear);
      } catch {
        return null;
      }
    }
  }
  if (typeof value === 'string') {
    const match = /^\s*(\d{1,2})\s+([A-Za-z' -]+?)(?:\s+(\d{4}))?\s*$/.exec(value);
    if (match) {
      const monthNames = {
        nisan: 1, iyyar: 2, iyar: 2, sivan: 3, tamuz: 4, tammuz: 4, av: 5, elul: 6,
        tishrei: 7, tishri: 7, cheshvan: 8, heshvan: 8, kislev: 9, tevet: 10, teves: 10,
        shvat: 11, shevat: 11, 'adar i': 12, 'adar 1': 12, adar: 12, 'adar ii': 13, 'adar 2': 13,
      };
      const month = monthNames[match[2].trim().toLowerCase()];
      if (!month) return null;
      try {
        return new hebcal.HDate(Number(match[1]), month, Number(match[3]) || defaultYear);
      } catch {
        return null;
      }
    }
    const englishDate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    const parsed = dateOnlyToUtc(englishDate);
    if (parsed) return new hebcal.HDate(parsed);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const parts = localDateParts(value, timeZone);
    return new hebcal.HDate(new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12)));
  }
  return null;
}

function recordingEnglishDate(recording, timeZone) {
  const explicit = recording.englishDate || recording.date;
  if (typeof explicit === 'string') {
    if (dateOnlyToUtc(explicit)) return explicit;
    const parsedDate = Date.parse(explicit);
    if (Number.isFinite(parsedDate)) return dateString(localDateParts(new Date(parsedDate), timeZone));
  } else if (explicit instanceof Date && !Number.isNaN(explicit.getTime())) {
    return dateString(localDateParts(explicit, timeZone));
  }
  if (typeof recording.recordingDate === 'string' && dateOnlyToUtc(recording.recordingDate)) return recording.recordingDate;
  if (typeof recording.recordedAt === 'string') {
    const parsedDate = Date.parse(recording.recordedAt);
    if (Number.isFinite(parsedDate)) return dateString(localDateParts(new Date(parsedDate), timeZone));
  }
  return null;
}

function titleDateParts(recording, now, timeZone) {
  const source = [recording.title, recording.name, recording.recordedDateLabel]
    .filter((value) => typeof value === 'string')
    .join(' ');
  const localToday = localDateParts(now, timeZone);
  const currentYear = localToday.year;
  const todayTime = Date.UTC(localToday.year, localToday.month - 1, localToday.day, 12);
  const monthNames = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
    sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
    dec: 12, december: 12,
  };
  const candidates = [];
  const add = (year, month, day) => {
    const value = new Date(Date.UTC(year, month - 1, day, 12));
    if (value.getUTCFullYear() === year && value.getUTCMonth() + 1 === month && value.getUTCDate() === day) {
      candidates.push({ date: dateString({ year, month, day }), time: value.getTime() });
    }
  };
  const addYearless = (month, day) => {
    const valid = [currentYear - 1, currentYear, currentYear + 1]
      .map((year) => {
        const date = new Date(Date.UTC(year, month - 1, day, 12));
        return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
          ? { date: dateString({ year, month, day }), time: date.getTime() }
          : null;
      })
      .filter(Boolean)
      .sort((left, right) => Math.abs(left.time - todayTime) - Math.abs(right.time - todayTime));
    if (valid.length) candidates.push(valid[0]);
  };
  for (const match of source.matchAll(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    add(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  for (const match of source.matchAll(/\b(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2}|\d{4}))?\b/g)) {
    if (match[3]) add(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), Number(match[1]), Number(match[2]));
    else addYearless(Number(match[1]), Number(match[2]));
  }
  const monthPattern = Object.keys(monthNames).join('|');
  for (const match of source.matchAll(new RegExp(`\\b(${monthPattern})\\s+(\\d{1,2})(?:,?\\s+(\\d{2}|\\d{4}))?\\b`, 'gi'))) {
    if (match[3]) add(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), monthNames[match[1].toLowerCase()], Number(match[2]));
    else addYearless(monthNames[match[1].toLowerCase()], Number(match[2]));
  }
  for (const match of source.matchAll(new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})(?:,?\\s+(\\d{2}|\\d{4}))?\\b`, 'gi'))) {
    if (match[3]) add(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), monthNames[match[2].toLowerCase()], Number(match[1]));
    else addYearless(monthNames[match[2].toLowerCase()], Number(match[1]));
  }
  return candidates.length ? candidates[0] : null;
}

function hebrewDateWithinWindow(recording, currentHebrewDate, days, timeZone) {
  const sourceDate = toHebrewDate(recording.hebrewDate, timeZone, currentHebrewDate.getFullYear())
    || (recording.recordingDate && dateOnlyToUtc(recording.recordingDate)
      ? new hebcal.HDate(dateOnlyToUtc(recording.recordingDate))
      : (recording.recordedAt && Number.isFinite(Date.parse(recording.recordedAt))
        ? toHebrewDate(new Date(recording.recordedAt), timeZone)
        : null));
  if (!sourceDate) return false;
  for (const year of [currentHebrewDate.getFullYear() - 1, currentHebrewDate.getFullYear(), currentHebrewDate.getFullYear() + 1]) {
    try {
      const occurrence = new hebcal.HDate(sourceDate.getDate(), sourceDate.getMonth(), year);
      if (Math.abs(occurrence.abs() - currentHebrewDate.abs()) <= days) return true;
    } catch {
      continue;
    }
  }
  return false;
}

function isRecordingNearCalendarDate(recording, now = new Date(), timeZone = defaultTimeZone, days = 3, titleOnly = false) {
  if (!hebcal) throw new Error('Hebrew calendar is not initialized');
  const today = dateString(localDateParts(now, timeZone));
  const todayUtc = dateOnlyToUtc(today);
  const recordingDate = recordingEnglishDate(recording, timeZone);
  if (recordingDate) {
    const diff = Math.round((dateOnlyToUtc(recordingDate).getTime() - todayUtc.getTime()) / 86_400_000);
    return diff <= 0 && diff >= -days;
  }
  const titleDate = titleDateParts(recording, now, timeZone);
  if (titleDate) {
    const diff = Math.round((titleDate.time - todayUtc.getTime()) / 86_400_000);
    return diff <= 0 && diff >= -days;
  }
  if (titleOnly) return false;
  const currentHebrewDate = new hebcal.HDate(todayUtc);
  return hebrewDateWithinWindow(recording, currentHebrewDate, days, timeZone);
}

function parshaSunset(hebrewDate, timeZone) {
  const location = new hebcal.GeoLocation('Great Neck', 40.8007, -73.7285, 0, timeZone);
  return new hebcal.Zmanim(location, hebrewDate, false).sunset();
}

function getNextParshaChange(now = new Date(), timeZone = defaultTimeZone) {
  if (!hebcal) throw new Error('Hebrew calendar is not initialized');
  const parts = localDateParts(now, timeZone);
  const date = new hebcal.HDate(new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12)));
  let shabbat = date.onOrAfter(6);
  let sunset = parshaSunset(shabbat, timeZone);
  if (now >= sunset) {
    shabbat = shabbat.next().onOrAfter(6);
    sunset = parshaSunset(shabbat, timeZone);
  }
  return sunset.toISOString();
}

function getThisWeekParsha(now = new Date(), timeZone = defaultTimeZone, israel = false) {
  if (!hebcal) throw new Error('Hebrew calendar is not initialized');
  const parts = localDateParts(now, timeZone);
  const currentDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
  let hebrewDate = new hebcal.HDate(currentDate);
  if (currentDate.getUTCDay() === 6 && now >= parshaSunset(hebrewDate, timeZone)) {
    hebrewDate = hebrewDate.next();
  }
  const shabbat = hebrewDate.onOrAfter(6);
  const reading = hebcal.getSedra(shabbat.getFullYear(), israel).lookup(shabbat);
  if (!reading || reading.chag || !Array.isArray(reading.parsha) || reading.parsha.some((name) => !hebcal.parshiot.includes(name))) return null;
  return reading.parsha;
}

function normalizeParshaText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z\u0590-\u05ff]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const parshaAliases = {
  'bereshit': ['bereshis', 'bereishis', 'בראשית'],
  'noach': ['noah', 'נח'],
  'lech lecha': ['לך לך'],
  'vayera': ['vayeira', 'וירא'],
  'chayei sara': ['chayei sarah', 'chayei soro', 'חיי שרה'],
  'toldot': ['toldos', 'תולדות'],
  'vayetzei': ['vayeitzei', 'ויצא'],
  'vayishlach': ['וישלח'],
  'vayeshev': ['vayeishev', 'וישב'],
  'miketz': ['mikeitz', 'מקץ'],
  'vayigash': ['ויגש'],
  'vayechi': ['ויחי'],
  'shemot': ['shemos', 'שמות'],
  'vaera': ['vaera', 'וארא'],
  'bo': ['בא'],
  'beshalach': ['beshalach', 'בשלח'],
  'yitro': ['yisro', 'יתרו'],
  'mishpatim': ['משפטים'],
  'terumah': ['תרומה'],
  'tetzaveh': ['tetzave', 'תצוה'],
  'ki tisa': ['כי תשא'],
  'vayakhel': ['ויקהל'],
  'pekudei': ['פקודי'],
  'vayikra': ['ויקרא'],
  'tzav': ['צו'],
  'shmini': ['shemini', 'שמיני'],
  'tazria': ['תזריע'],
  'metzora': ['מצורע'],
  'achrei mot': ['acharei mot', 'אחרי מות'],
  'kedoshim': ['קדושים'],
  'emor': ['אמור'],
  'behar': ['בהר'],
  'bechukotai': ['bechukosai', 'בחוקותי'],
  'bamidbar': ['במדבר'],
  'naso': ['נשא'],
  'behaalotcha': ['behaaloscha', 'beha alotecha', 'בהעלותך'],
  'shlach': ['shelach', 'שלח'],
  'korach': ['korah', 'קרח'],
  'chukat': ['chukas', 'חוקת'],
  'balak': ['בלק'],
  'pinchas': ['pinchos', 'פינחס', 'פנחס'],
  'matot': ['matos', 'מטות'],
  'masei': ['מסעי'],
  'devarim': ['devarim', 'דברים'],
  'vaetchanan': ['va eschanan', 'ואתחנן'],
  'eikev': ['עקב'],
  'reeh': ['re eh', 'ראה'],
  'shoftim': ['שופטים'],
  'ki teitzei': ['ki seitzei', 'כי תצא'],
  'ki tavo': ['ki savo', 'כי תבוא'],
  'nitzavim': ['nitzavim', 'נצבים'],
  'vayeilech': ['וילך'],
  'haazinu': ['ha azinu', 'האזינו'],
  'vezot haberakhah': ['vezos haberachah', 'וזאת הברכה'],
};

function hasParshaTitleMatch(recording, expectedParshiot) {
  const source = String(recording.title || '');
  const normalized = normalizeParshaText(source);
  if (!normalized) return false;
  const tokens = new Set(normalized.split(' '));
  return expectedParshiot.some((name) => {
    const canonical = normalizeParshaText(name);
    const aliases = [canonical, ...(parshaAliases[canonical] || []).map(normalizeParshaText)];
    return aliases.some((alias) => {
      const hebrew = /[\u0590-\u05ff]/.test(alias);
      const pattern = hebrew ? alias : alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (alias === 'bo') return /(?:^| )(?:parsha|parshas|parshat) bo(?: |$)/.test(normalized) || normalized === 'bo';
      return new RegExp(`(?:^|[^a-z\\u0590-\\u05ff])${pattern}(?:$|[^a-z\\u0590-\\u05ff])`).test(normalized);
    });
  });
}

function getDateAwareFeaturedRecordings(recordings, adminFeaturedIds, now = new Date(), timeZone = defaultTimeZone, titleOnly = false, days = 3) {
  const adminFeatured = new Set(adminFeaturedIds || []);
  const result = new Map();
  for (const recording of recordings) {
    if (adminFeatured.has(recording.id) || isRecordingNearCalendarDate(recording, now, timeZone, days, titleOnly)) result.set(recording.id, recording);
  }
  return [...result.values()].sort((left, right) => {
    const rightDate = titleDateParts(right, now, timeZone)?.time || Date.parse(right.recordedAt || '') || 0;
    const leftDate = titleDateParts(left, now, timeZone)?.time || Date.parse(left.recordedAt || '') || 0;
    return rightDate - leftDate || String(left.title || '').localeCompare(String(right.title || ''));
  });
}

function getHomepageFeaturedRecordings(recordings, _adminFeaturedIds, now = new Date(), timeZone = defaultTimeZone) {
  const today = dateOnlyToUtc(dateString(localDateParts(now, timeZone))).getTime();
  const dated = new Map();
  const pinned = new Map();
  for (const recording of recordings) {
    if (recording.visible === false || recording.featuredMode === 'exclude' || !hasDisplayableRecordingTitle(recording.title)) continue;
    if (recording.featuredMode === 'pin') { pinned.set(recording.id, recording); continue; }
    const time = titleDateParts(recording, now, timeZone)?.time
      ?? dateOnlyToUtc(recordingEnglishDate(recording, timeZone))?.getTime();
    if (time <= today && time >= today - 4 * 86_400_000) dated.set(recording.id, { recording, time });
  }
  return [...pinned.values(), ...[...dated.values()].sort((a, b) => b.time - a.time).map(({ recording }) => recording)];
}

// Match complete words or phrases so, for example, Purim does not match Yom Kippurim.
const holidays = [
  { name: 'Chanukah', events: /^Chanukah:/ },
  { name: 'Purim', events: /^(?:Purim|Shushan Purim)$/ },
  { name: 'Pesach', events: /^Pesach [IVX]+\b/ },
  { name: 'Shavuot', events: /^Shavuot [IVX]+$/ },
  { name: 'Rosh Hashanah', events: /^Rosh Hashana (?:\d+|II)$/ },
  { name: 'Yom Kippur', events: /^Yom Kippur$/ },
  { name: 'Sukkot', events: /^Sukkot [IVX]+\b/ },
  { name: 'Shemini Atzeret & Simchat Torah', events: /^(?:Shmini Atzeret|Simchat Torah)$/ },
  { name: 'Tu Bishvat', events: /^Tu BiShvat$/ },
  { name: 'Lag BaOmer', events: /^Lag BaOmer$/ },
  { name: 'Tisha B’Av', events: /^Tish.a B.Av$/ },
];

function getHolidayShelves(recordings, now = new Date(), timeZone = defaultTimeZone, israel = false) {
  const today = new hebcal.HDate(dateOnlyToUtc(dateString(localDateParts(now, timeZone))));
  const day = today.abs();
  const events = hebcal.HebrewCalendar.calendar({
    start: new hebcal.HDate(day - 10), end: new hebcal.HDate(day + 26),
    il: israel, noRoshChodesh: true, noModern: true,
  });
  return holidays.flatMap((holiday) => {
    const dates = events.filter((event) => holiday.events.test(event.getDesc())).map((event) => event.getDate().abs());
    if (!dates.length) return [];
    // Candle one already falls on the opening evening of Chanukah.
    const start = dates[0] - (holiday.name === 'Chanukah' ? 0 : 1);
    if (day < start - 15 || day > dates.at(-1)) return [];
    const matches = recordings.filter((recording) => matchesHolidayRecording(recording, holiday.name));
    return [{ name: holiday.name, recordings: [...new Map(matches.map((recording) => [recording.id, recording])).values()], start }];
  }).sort((a, b) => a.start - b.start).map(({ name, recordings: matches }) => ({ name, recordings: matches }));
}

function getRecordingsForThisWeekParsha(recordings, parshiot) {
  if (!parshiot?.length) return [];
  const unique = new Map();
  for (const recording of recordings) {
    if (hasParshaTitleMatch(recording, parshiot)) unique.set(recording.id, recording);
  }
  return [...unique.values()];
}

function getWeeklyParshaSourceCategoryId(categories, settings = {}) {
  const configured = String(settings.weeklyParshaCategoryId || '').trim();
  if (configured && categories.some((category) => category.id === configured)) return configured;
  return categories.find((category) => String(category.name || '').trim().toLowerCase() === 'shmuzin')?.id || null;
}

module.exports = {
  parshaNames: Object.keys(parshaAliases),
  holidayNames: holidays.map(h => h.name),
  getDateAwareFeaturedRecordings,
  getHomepageFeaturedRecordings,
  getHolidayShelves,
  getRecordingsForThisWeekParsha,
  getThisWeekParsha,
  getNextParshaChange,
  hasParshaTitleMatch,
  initializeHomeCalendar,
  isRecordingNearCalendarDate,
  getWeeklyParshaSourceCategoryId,
  titleDateParts,
};

