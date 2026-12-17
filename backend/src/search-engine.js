const aliases = { shabbos: 'shabbat', shabbath: 'shabbat', halachah: 'halacha', halakha: 'halacha', chanukah: 'hanukkah', hanukah: 'hanukkah', chanukkah: 'hanukkah', chanookah: 'hanukkah', sukkos: 'sukkot', tefillin: 'tefilin', kiddushin: 'kidushin', tefillah: 'tefila' };

function normalize(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05c7]/g, '').toLowerCase()
    .replace(/[’'״׳]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .split(/\s+/).map((word) => aliases[word] || word).join(' ');
}
function near(a, b) {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; }
    else if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
function searchCatalog(recordings, collections = [], options = {}) {
  const query = String(options.q || '').slice(0, 200).trim();
  const allTerms = normalize(query.replace(/"([^"]+)"/g, ' ')).split(' ').filter(Boolean).slice(0, 12);
  const meaningful = allTerms.filter((word) => !['the', 'a', 'an', 'on', 'about', 'by', 'with', 'and', 'of', 'shiur', 'shiurim', 'rabbi', 'rav', 'reb'].includes(word));
  const terms = meaningful.length ? meaningful : allTerms;
  const phrases = [...query.matchAll(/"([^"]+)"/g)].map((match) => normalize(match[1]));
  const memberships = new Map();
  for (const collection of collections.filter((item) => item.enabled !== false)) {
    for (const id of collection.recordingIds || []) memberships.set(id, [...(memberships.get(id) || []), collection.title || collection.name]);
  }
  const rows = recordings.map((recording) => {
    const categories = [...new Set([recording.category, ...(recording.categoryPath || []).map((item) => item.name)].filter(Boolean))];
    const groups = memberships.get(recording.id) || (recording.collection ? [recording.collection] : []);
    const fields = [recording.title, recording.rabbiName, categories.join(' '), recording.description, [recording.name, recording.recordedDateLabel, recording.recordingDate, recording.keywords, recording.tags, groups.join(' ')].join(' ')].map(normalize);
    const text = fields.join(' ');
    let score = 0;
    let approximate = false;
    if (!phrases.every((phrase) => text.includes(phrase))) return null;
    for (const term of terms) {
      let points = 0;
      fields.forEach((field, index) => {
        const words = field.split(' ');
        const weight = [12, 10, 8, 3, 2][index];
        if (words.includes(term)) points = Math.max(points, weight);
        else if (words.some((word) => word.startsWith(term))) points = Math.max(points, weight * 0.7);
        else if (words.some((word) => near(term, word))) { if (!points) approximate = true; points = Math.max(points, weight * 0.35); }
      });
      if (!points) return null;
      score += points;
    }
    if (normalize(query) && fields[0].includes(normalize(query))) score += 24;
    return { recording, categories, groups, score, approximate };
  }).filter(Boolean);
  const unique = (values) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const filters = { rabbis: unique(rows.map((row) => row.recording.rabbiName)), categories: unique(rows.flatMap((row) => row.categories)), collections: unique(rows.flatMap((row) => row.groups)) };
  const selected = rows.filter(({ recording, categories, groups }) => {
    if (options.rabbi && normalize(recording.rabbiName) !== normalize(options.rabbi)) return false;
    if (options.category && !categories.some((value) => normalize(value) === normalize(options.category))) return false;
    if (options.collection && !groups.some((value) => normalize(value) === normalize(options.collection))) return false;
    const seconds = Number(recording.durationSeconds);
    if (options.duration === 'short' && !(seconds > 0 && seconds <= 1200)) return false;
    if (options.duration === 'medium' && !(seconds > 1200 && seconds <= 3600)) return false;
    if (options.duration === 'long' && !(seconds > 3600)) return false;
    const date = recording.recordingDate || recording.englishDate || '';
    if (options.from && (!date || date.slice(0, 10) < options.from)) return false;
    if (options.to && (!date || date.slice(0, 10) > options.to)) return false;
    return true;
  });
  const dateOf = (row) => Date.parse(row.recording.recordingDate || row.recording.englishDate || '') || 0;
  selected.sort((a, b) => {
    if (options.sort === 'title') return String(a.recording.title || '').localeCompare(String(b.recording.title || ''));
    if (options.sort === 'shortest') return (Number(a.recording.durationSeconds) || Infinity) - (Number(b.recording.durationSeconds) || Infinity);
    if (options.sort === 'oldest') return dateOf(a) - dateOf(b);
    if (options.sort === 'newest') return dateOf(b) - dateOf(a);
    return b.score - a.score || dateOf(b) - dateOf(a);
  });
  return { results: selected.map((row) => row.recording), total: selected.length, filters, approximate: selected.some((row) => row.approximate), query };
}
module.exports = { searchCatalog, normalize };
