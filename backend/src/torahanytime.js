const { breitowitzProfile, breitowitzFolderPath } = require('./breitowitz');
const { kestenbaumProfile, kestenbaumFolderPath } = require('./kestenbaum');
const defaultApiBaseUrl = 'https://api.torahanytime.com';

function normalizeTorahAnytimeLecture(lecture, speakerId, hebrewYear = null, rabbiFolderId = process.env.TORAHANYTIME_RABBI_FOLDER_ID || '1AtA-Pol_lcI_rObUeB1u-dYYgSW4fiwh') {
  const id = Number(lecture?.id);
  const audioUrl = String(lecture?.audio_url || lecture?.proxy_mp3_url || '').trim();
  if (!Number.isSafeInteger(id) || id <= 0 || !/^https?:\/\//i.test(audioUrl)) return null;
  if (lecture.speaker && String(lecture.speaker) !== String(speakerId)) return null;
  if (lecture.has_password || lecture.is_torahanytime_plus || lecture.private || lecture.display_active === false) return null;
  const isBreitowitz = String(speakerId) === '414';
  const importedProfile = isBreitowitz ? breitowitzProfile : String(speakerId) === '657' ? kestenbaumProfile : null;
  const speakerName = importedProfile?.name || 'Rabbi M Pfeifer';
  const speakerFolderId = importedProfile?.id || String(rabbiFolderId).trim();
  const yearFolderId = Number.isInteger(hebrewYear) ? `torahanytime-year-${speakerId}-${hebrewYear}` : `torahanytime-year-${speakerId}-unknown`;
  const folderPath = [{ id: speakerFolderId, name: 'Rabbi Menachem Feifer' }, {
    id: yearFolderId,
    name: Number.isInteger(hebrewYear) ? String(hebrewYear) : 'Year unavailable',
  }];
  const selectedPath = isBreitowitz ? breitowitzFolderPath(lecture, hebrewYear) : String(speakerId) === '657' ? kestenbaumFolderPath(lecture) : folderPath;
  if (!selectedPath) return null;
  return {
    id: `torahanytime-${id}`,
    externalId: id,
    externalSpeakerId: String(speakerId),
    title: String(lecture.title || '').trim() || `${speakerName} Shiur ${id}`,
    name: String(lecture.title || '').trim() || `${speakerName} Shiur ${id}`,
    description: lecture.desc ? String(lecture.desc) : null,
    rabbiId: speakerFolderId,
    rabbiName: speakerName,
    categoryId: null,
    category: importedProfile ? selectedPath[1].name : null,
    categoryPath: [],
    durationSeconds: Number.isFinite(Number(lecture.duration)) ? Number(lecture.duration) : null,
    recordingDate: lecture.date_recorded || null,
    recordedAt: lecture.date_recorded || lecture.date_to_show || lecture.date_created || null,
    createdTime: lecture.date_created || null,
    recordedDateLabel: lecture.date_recorded || null,
    folderPath: selectedPath,
    tags: [...(lecture.categories || []), ...(lecture.subcategories || [])].map((item) => item.name).filter(Boolean),
    streamUrl: audioUrl,
    coverUrl: importedProfile ? importedProfile.photoUrl : `/api/rabbis/${encodeURIComponent(speakerFolderId)}/photo`,
    mimeType: 'audio/mpeg',
    source: 'torahanytime',
    autoStartSeconds: 4.5,
    ...(String(speakerId) === '657' ? { seriesTitle: selectedPath[1].name, seriesNumber: Number(String(lecture.title).match(/#\s*(\d+)/)?.[1]) || null } : {}),
    visible: lecture.display_active !== false,
  };
}

function threeYearCutoff(now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const [year, month, day] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year - 3, month, 0)).getUTCDate();
  return new Date(Date.UTC(year - 3, month - 1, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

function knownLectureDate(lecture) {
  for (const raw of [lecture?.date_recorded, lecture?.date_to_show, lecture?.date_created]) {
    if (!raw) continue;
    const value = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) {
      const day = value.slice(0, 10);
      const date = new Date(day + 'T12:00:00Z');
      if (day >= '1900-01-01' && Number.isFinite(date.getTime()) && date.toISOString().startsWith(day)) return day;
      continue;
    }
    const parsed = new Date(/^\d{10,13}$/.test(value) ? Number(value) * (value.length === 10 ? 1000 : 1) : value);
    if (Number.isFinite(parsed.getTime()) && parsed.getUTCFullYear() >= 1900) return parsed.toISOString().slice(0, 10);
  }
  return null;
}

async function fetchTorahAnytimeRecordings({
  speakerId = process.env.TORAHANYTIME_SPEAKER_ID || '1210',
  apiBaseUrl = process.env.TORAHANYTIME_API_URL || defaultApiBaseUrl,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for TorahAnytime integration');
  const normalizedSpeakerId = String(speakerId).trim();
  if (!/^\d+$/.test(normalizedSpeakerId)) throw new Error('TORAHANYTIME_SPEAKER_ID must be numeric');
  const baseUrl = String(apiBaseUrl).replace(/\/+$/, '');
  let limit = normalizedSpeakerId === '657' ? 1000 : 100;
  async function page(offset) {
    const url = new URL(`/speakers/${normalizedSpeakerId}/lectures`, `${baseUrl}/`);
    url.search = new URLSearchParams({
      project_id: '1', limit: String(limit), offset: String(offset),
      sortOption: 'newest', isClip: 'false', isShort: 'false',
    }).toString();
    const response = await fetchImpl(url, { headers: { Accept: 'application/json', Platform: 'web' }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`TorahAnytime API returned HTTP ${response.status}`);
    const payload = await response.json();
    const lectures = Array.isArray(payload) ? payload : payload?.lecture;
    if (!Array.isArray(lectures)) throw new Error('TorahAnytime API returned an invalid lecture list');
    return { lectures, count: Number(payload?.resultsCount) };
  }
  const first = await page(0);
  if (first.lectures.length && first.count > first.lectures.length && first.lectures.length < limit) limit = first.lectures.length;
  const all = [...first.lectures];
  if (first.lectures.length === limit) {
    // Fetch the complete catalog in bounded batches, including older years.
    const count = Number.isSafeInteger(first.count) && first.count > 0 ? first.count : 10000;
    for (let offset = limit; offset < count; offset += limit * 3) {
      const offsets = [offset, offset + limit, offset + limit * 2].filter((value) => value < count);
      const pages = await Promise.all(offsets.map(page));
      pages.forEach((result) => all.push(...result.lectures));
      if (pages.some((result) => result.lectures.length < limit)) break;
    }
  }
  const { HDate } = await import('@hebcal/core');
  const cutoff = normalizedSpeakerId === '414' ? threeYearCutoff() : null;
  const withYearFolders = all.map((lecture) => {
    if (cutoff) {
      const recorded = knownLectureDate(lecture);
      if (recorded && recorded < cutoff) return null;
    }
    const rawDate = lecture?.date_recorded || lecture?.date_to_show || lecture?.date_created;
    let dateOnly = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : null;
    if (!dateOnly && rawDate) {
      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) dateOnly = parsed.toISOString().slice(0, 10);
    }
    let hebrewYear = null;
    if (dateOnly) {
      try {
        hebrewYear = new HDate(new Date(`${dateOnly}T12:00:00.000Z`)).getFullYear();
      } catch {}
    }
    return normalizeTorahAnytimeLecture(lecture, normalizedSpeakerId, hebrewYear);
  });
  return [...new Map(withYearFolders.filter(Boolean).map((recording) => [recording.id, recording])).values()];
}

module.exports = { fetchTorahAnytimeRecordings, normalizeTorahAnytimeLecture };
