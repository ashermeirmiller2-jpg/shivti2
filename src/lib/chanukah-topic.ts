// Public category assigned to the site-wide Chanukah collection, not a
// speaker-specific Drive folder. The category API includes the seasonal rule.
export const CHANUKAH_CATEGORY_ID = 'category_81f33619-d7a2-465e-9a20-2db90c63f527';
export const CHANUKAH_CATEGORY_HREF = `/categories/${CHANUKAH_CATEGORY_ID}` as const;

const term = /(?:^| )(?:(?:ch|kh|h)an+[aou]+(?:k|c|q)+[aeo]+h?|(?:ו?[בכלמשה]?)?(?:חנוכה|חנכה))(?= |$)/u;

export function isChanukahLabel(value: unknown) {
  if (typeof value !== 'string') return false;
  const label = value.normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .toLowerCase().replace(/['’‘`"״׳]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return term.test(label);
}

type TopicMetadata = {
  title?: string | null; name?: string | null; category?: string | null;
  folderPath?: readonly { name?: string }[]; categoryPath?: readonly { name?: string }[];
  friendlyTitle?: unknown; displayTitle?: unknown; holiday?: unknown; holidays?: unknown; tags?: unknown; keywords?: unknown;
};

export function matchesChanukahCatalogRecording(recording: TopicMetadata) {
  const fields = [recording.title, recording.name, recording.friendlyTitle, recording.displayTitle,
    recording.holiday, recording.holidays, recording.category, recording.tags, recording.keywords,
    ...(recording.folderPath || []).map(node => node.name), ...(recording.categoryPath || []).map(node => node.name)];
  return fields.flat(Infinity).some(isChanukahLabel);
}
