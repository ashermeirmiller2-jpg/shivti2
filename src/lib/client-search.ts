const aliases: Record<string, string> = {
  shabbos: 'shabbat',
  shabbath: 'shabbat',
  halachah: 'halacha',
  halakha: 'halacha',
  chanukah: 'hanukkah',
  hanukah: 'hanukkah',
  chanukkah: 'hanukkah',
  chanookah: 'hanukkah',
  sukkos: 'sukkot',
  tefillin: 'tefilin',
  kiddushin: 'kidushin',
  tefillah: 'tefila',
};

const STOP_WORDS = new Set(['the', 'a', 'an', 'on', 'about', 'by', 'with', 'and', 'of', 'shiur', 'shiurim', 'rabbi', 'rav', 'reb']);

export function normalizeSearchText(value: unknown): string {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u0591-\u05c7]/g, '')
    .toLowerCase()
    .replace(/[’'״׳]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .map((word) => aliases[word] || word)
    .join(' ');
}

function near(a: string, b: string): boolean {
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a[i] === b[j + 1] && a[i + 1] === b[j]) {
      i += 2;
      j += 2;
    } else if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

type IndexedRow = {
  recording: any;
  categories: string[];
  groups: string[];
  dateMs: number;
  dateStr: string;
  normCategories?: string[];
  normRabbi?: string;
  normGroups?: string[];
  fields?: string[];
  fieldWords?: string[][];
  text?: string;
};

let cachedSourceRef: unknown = null;
let cachedCollectionsRef: unknown = null;
let cachedRows: IndexedRow[] = [];
let cachedBaseFilters: { rabbis: string[]; categories: string[]; collections: string[] } | null = null;
let cachedDefaultResult: ReturnType<typeof buildDefaultResult> | null = null;

function ensureRowNormMeta(row: IndexedRow) {
  if (row.normCategories === undefined) {
    row.normCategories = row.categories.map(normalizeSearchText);
    row.normRabbi = normalizeSearchText(row.recording.rabbiName);
    row.normGroups = row.groups.map(normalizeSearchText);
  }
}

function ensureRowSearchText(row: IndexedRow) {
  if (row.fields === undefined) {
    const fields = [
      row.recording.title,
      row.recording.rabbiName,
      row.categories.join(' '),
      row.recording.description,
      [row.recording.name, row.recording.recordedDateLabel, row.recording.recordingDate, row.recording.keywords, row.recording.tags, row.groups.join(' ')].join(' '),
    ].map(normalizeSearchText);
    row.fields = fields;
    row.fieldWords = fields.map((f) => (f ? f.split(' ') : []));
    row.text = fields.join(' ');
  }
}

function buildDefaultResult(rows: IndexedRow[], filters: { rabbis: string[]; categories: string[]; collections: string[] }) {
  const ordered = [...rows].sort((a, b) => b.dateMs - a.dateMs);
  return {
    results: ordered.map((row) => row.recording),
    total: ordered.length,
    filters,
    approximate: false,
    query: '',
  };
}

function getIndexedRows(recordings: any[], collections: any[]): IndexedRow[] {
  if (cachedSourceRef === recordings && cachedCollectionsRef === collections && cachedRows.length) {
    return cachedRows;
  }
  const memberships = new Map<string, string[]>();
  for (const collection of collections) {
    if (collection?.enabled === false) continue;
    const title = collection.title || collection.name;
    if (!title) continue;
    for (const id of collection.recordingIds || []) {
      const list = memberships.get(id);
      if (list) list.push(title);
      else memberships.set(id, [title]);
    }
  }
  const rabbiSet = new Set<string>();
  const categorySet = new Set<string>();
  const collectionSet = new Set<string>();
  cachedRows = recordings.map((recording) => {
    const categories = [...new Set([recording.category, ...(recording.categoryPath || []).map((item: any) => item.name)].filter(Boolean))] as string[];
    const groups = memberships.get(recording.id) || (recording.collection ? [recording.collection] : []);
    if (recording.rabbiName) rabbiSet.add(recording.rabbiName);
    for (const c of categories) categorySet.add(c);
    for (const g of groups) collectionSet.add(g);
    const dateStr = recording.recordingDate || recording.englishDate || '';
    return {
      recording,
      categories,
      groups,
      dateMs: Date.parse(dateStr) || 0,
      dateStr,
    };
  });
  const sortAlpha = (a: string, b: string) => a.localeCompare(b);
  cachedBaseFilters = {
    rabbis: [...rabbiSet].sort(sortAlpha),
    categories: [...categorySet].sort(sortAlpha),
    collections: [...collectionSet].sort(sortAlpha),
  };
  cachedDefaultResult = null;
  cachedSourceRef = recordings;
  cachedCollectionsRef = collections;
  return cachedRows;
}

export function warmSearchIndex(recordings: any[], collections: any[] = []) {
  const rows = getIndexedRows(recordings, collections);
  if (!cachedDefaultResult && cachedBaseFilters) {
    cachedDefaultResult = buildDefaultResult(rows, cachedBaseFilters);
  }
}

export type SearchOptions = {
  q?: string;
  rabbi?: string;
  category?: string;
  collection?: string;
  duration?: string;
  sort?: string;
  from?: string;
  to?: string;
};

export function searchCatalogLocal(recordings: any[], collections: any[] = [], options: SearchOptions = {}) {
  const query = String(options.q || '').slice(0, 200).trim();
  const indexed = getIndexedRows(recordings, collections);

  if (
    !query &&
    !options.rabbi &&
    !options.category &&
    !options.collection &&
    !options.duration &&
    !options.from &&
    !options.to &&
    (!options.sort || options.sort === 'relevance')
  ) {
    if (!cachedDefaultResult && cachedBaseFilters) {
      cachedDefaultResult = buildDefaultResult(indexed, cachedBaseFilters);
    }
    if (cachedDefaultResult) return cachedDefaultResult;
  }

  let rows: Array<{ row: IndexedRow; score: number; approximate: boolean }>;
  let filters: { rabbis: string[]; categories: string[]; collections: string[] };
  if (!query) {
    rows = indexed.map((row) => ({ row, score: 0, approximate: false }));
    filters = cachedBaseFilters || { rabbis: [], categories: [], collections: [] };
  } else {
    const allTerms = normalizeSearchText(query.replace(/"([^"]+)"/g, ' ')).split(' ').filter(Boolean).slice(0, 12);
    const meaningful = allTerms.filter((word) => !STOP_WORDS.has(word));
    const terms = meaningful.length ? meaningful : allTerms;
    const phrases = [...query.matchAll(/"([^"]+)"/g)].map((match) => normalizeSearchText(match[1]));
    const fullNormQuery = normalizeSearchText(query);

    rows = [];
    for (const row of indexed) {
      ensureRowSearchText(row);
      const fieldWords = row.fieldWords!;
      const fields = row.fields!;
      if (phrases.length && !phrases.every((phrase) => row.text!.includes(phrase))) continue;
      let score = 0;
      let approximate = false;
      let ok = true;
      for (const term of terms) {
        let points = 0;
        for (let index = 0; index < fieldWords.length; index++) {
          const words = fieldWords[index];
          const weight = [12, 10, 8, 3, 2][index];
          if (words.includes(term)) points = Math.max(points, weight);
          else if (words.some((word) => word.startsWith(term))) points = Math.max(points, weight * 0.7);
          else if (words.some((word) => near(term, word))) {
            if (!points) approximate = true;
            points = Math.max(points, weight * 0.35);
          }
        }
        if (!points) {
          ok = false;
          break;
        }
        score += points;
      }
      if (!ok) continue;
      if (fullNormQuery && fields[0].includes(fullNormQuery)) score += 24;
      rows.push({ row, score, approximate });
    }
    const rabbiSet = new Set<string>();
    const categorySet = new Set<string>();
    const collectionSet = new Set<string>();
    for (const { row } of rows) {
      if (row.recording.rabbiName) rabbiSet.add(row.recording.rabbiName);
      for (const c of row.categories) categorySet.add(c);
      for (const g of row.groups) collectionSet.add(g);
    }
    const sortAlpha = (a: string, b: string) => a.localeCompare(b);
    filters = {
      rabbis: [...rabbiSet].sort(sortAlpha),
      categories: [...categorySet].sort(sortAlpha),
      collections: [...collectionSet].sort(sortAlpha),
    };
  }

  const normRabbiFilter = options.rabbi ? normalizeSearchText(options.rabbi) : '';
  const normCatFilter = options.category ? normalizeSearchText(options.category) : '';
  const normColFilter = options.collection ? normalizeSearchText(options.collection) : '';
  const needsNorm = Boolean(normRabbiFilter || normCatFilter || normColFilter);

  const selected = rows.filter(({ row }) => {
    if (needsNorm) {
      ensureRowNormMeta(row);
      if (normRabbiFilter && row.normRabbi !== normRabbiFilter) return false;
      if (normCatFilter && !row.normCategories!.includes(normCatFilter)) return false;
      if (normColFilter && !row.normGroups!.includes(normColFilter)) return false;
    }
    const seconds = Number(row.recording.durationSeconds);
    if (options.duration === 'short' && !(seconds > 0 && seconds <= 1200)) return false;
    if (options.duration === 'medium' && !(seconds > 1200 && seconds <= 3600)) return false;
    if (options.duration === 'long' && !(seconds > 3600)) return false;
    if (options.from && (!row.dateStr || row.dateStr.slice(0, 10) < options.from)) return false;
    if (options.to && (!row.dateStr || row.dateStr.slice(0, 10) > options.to)) return false;
    return true;
  });

  selected.sort((a, b) => {
    if (options.sort === 'title') return String(a.row.recording.title || '').localeCompare(String(b.row.recording.title || ''));
    if (options.sort === 'shortest') return (Number(a.row.recording.durationSeconds) || Infinity) - (Number(b.row.recording.durationSeconds) || Infinity);
    if (options.sort === 'oldest') return a.row.dateMs - b.row.dateMs;
    if (options.sort === 'newest') return b.row.dateMs - a.row.dateMs;
    return b.score - a.score || b.row.dateMs - a.row.dateMs;
  });

  return {
    results: selected.map((item) => item.row.recording),
    total: selected.length,
    filters,
    approximate: selected.some((item) => item.approximate),
    query,
  };
}
