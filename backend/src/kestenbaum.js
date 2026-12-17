const kestenbaumProfile = {
  id: 'torahanytime-rabbi-657',
  name: 'Rabbi Moshe Don Kestenbaum',
  description: 'Olam Ha’Kavod and Getting Healthy.',
  biography: '',
  photoUrl: 'https://files.torahanytime.com/flash/speakers/r-moshe-don-kestenbaum_photo_0480022b86ffe71a45972f6c81c8cea0',
  enabled: true,
  sortOrder: 0,
};
const olamSeries = { id: 'kestenbaum-olam-hakavod', name: 'Olam Ha’Kavod' };
const healthySeries = { id: 'kestenbaum-getting-healthy', name: 'Getting Healthy' };
function normalizeSeriesTitle(title) {
  return String(title || '').normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/&(?:rsquo|lsquo|apos|#39|#x27);/gi, '')
    .replace(/['’‘`״׳]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function isOlamHaKavod(title) {
  return /(?:^|\s)olam\s*ha\s*kavod(?:\s|$)/i.test(normalizeSeriesTitle(title));
}
function isGettingHealthy(title, lectureId) {
  const text = normalizeSeriesTitle(title);
  return /(?:^|\s)getting\s+healthy(?:\s|$)/i.test(text)
    // The source mislabeled this numbered class as Giving Healthy #14.
    || (Number(lectureId) === 406780 && /(?:^|\s)giving\s+healthy\s+14(?:\s|$)/i.test(text));
}
function kestenbaumFolderPath(lecture) {
  const series = isOlamHaKavod(lecture?.title) ? olamSeries : isGettingHealthy(lecture?.title, lecture?.id) ? healthySeries : null;
  return series ? [{ id: kestenbaumProfile.id, name: kestenbaumProfile.name }, series] : null;
}
module.exports = { kestenbaumProfile, olamSeries, healthySeries, isOlamHaKavod, isGettingHealthy, kestenbaumFolderPath };
