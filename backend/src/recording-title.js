const audioDisplaySuffix = /\.(?:3g2|3gp|3gpp|aac|ac3|aif|aiff|alac|amr|ape|caf|flac|m4a|m4b|mid|midi|mka|mp3|mp4|oga|ogg|ogx|opus|wav|wma|weba|webm)(?:\.ogx)?$/i;
const { formatParenthesizedRecordingDate } = require('./recording-date');

function cleanDisplayTitle(value, timeZone, israel) {
  const title = String(value || '').trim().replace(/^\._+/, '');
  if (!title) return '';
  const withoutExtension = title.replace(audioDisplaySuffix, '').trim();
  const withoutTimestampPrefix = withoutExtension.replace(/^(?:x[ _-]?)?(?:\d{8}|\d{6})[ _-]?\d{4}(?:[ _-]+)?/i, '');
  let normalized = withoutTimestampPrefix.replace(/(?:[ _-]+)(?:\d{8}|\d{6})[ _-]?\d{4}$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!normalized) return '';
  const dateMatch = /(?:^|\s)\((\d{1,2})-(\d{1,2})-(\d{2}|\d{4})\)$/.exec(normalized);
  if (dateMatch) {
    if (formatParenthesizedRecordingDate(Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3]), timeZone, israel)) {
      normalized = normalized.slice(0, dateMatch.index).trim();
    }
  }
  return normalized;
}

function displayRecordingTitle(value, timeZone, israel = false, filename = '', recordedDateLabel = '') {
  const title = cleanDisplayTitle(value, timeZone, israel) || cleanDisplayTitle(filename, timeZone, israel);
  const dateLabel = String(recordedDateLabel || '').trim();
  if (!title) return dateLabel;
  if (!dateLabel || title.includes(dateLabel)) return title;
  return `${title} — ${dateLabel}`;
}

function hasDisplayableRecordingTitle(value) {
  return Boolean(cleanDisplayTitle(value));
}

module.exports = { displayRecordingTitle, hasDisplayableRecordingTitle };
