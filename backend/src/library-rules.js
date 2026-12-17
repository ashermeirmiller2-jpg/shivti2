function searchableRecordingText(recording) {
  return [recording.title, recording.description, recording.category, recording.rabbiName, recording.name, recording.recordedAt, recording.recordedDateLabel, recording.keywords, recording.tags, recording.series, recording.collection]
    .map((value) => String(value || '').toLowerCase())
    .join(' ');
}

function matchesRecordingSearch(recording, { query = '', rabbi = '', category = '', collection = '', collectionName = '' } = {}) {
  const text = searchableRecordingText(recording);
  return (!query || text.includes(query.toLowerCase()))
    && (!rabbi || String(recording.rabbiName || '').toLowerCase() === rabbi.toLowerCase())
    && (!category || String(recording.category || '').toLowerCase() === category.toLowerCase())
    && (!collection || collectionName.toLowerCase() === collection.toLowerCase());
}

function unfinishedPosition(position, duration) {
  const current = Number(position);
  const total = Number(duration);
  return Number.isFinite(current) && current > 5 && (!Number.isFinite(total) || total <= 0 || current < total - 5);
}

module.exports = { matchesRecordingSearch, searchableRecordingText, unfinishedPosition };
