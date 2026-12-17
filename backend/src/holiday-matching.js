function normalizeHolidayText(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .toLowerCase().replace(/['’‘`"״׳]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

// Bounded aliases: be generous about transliteration without matching unrelated words.
const terms = {
  Chanukah: [/(?:ch|kh|h)an+[aou]+(?:k|c|q)+[aeo]+h?/, /חנוכה|חנכה/],
  Purim: [/p[ou]+rim|shushan *p[ou]+rim/, /פורים|שושן *פורים/],
  Pesach: [/p(?:ei|ai|ay|a|e)s+[ae](?:ch|kh|h)|passover|pass over|chag *(?:ha *)?matz(?:ot|os|oth)|chag *(?:ha *)?aviv/, /פסח|חג *(?:ה)?מצות|חג *(?:ה)?אביב/],
  Shavuot: [/sh[aeou]?v[ouaei]*(?:ot|os|oth|is|s+|t|th)|pentecost/, /שבועות|חג *ה?שבועות|חג *מתן *תורה/],
  'Rosh Hashanah': [/rosh *(?:h[ao]? *)?sh[ao]n[ao]h?/, /ראש *השנה|רה/],
  'Yom Kippur': [/(?:yom *(?:ha *)?)?kip+[ou]+r(?:im)?|day of atonement/, /יום *(?:ה)?כיפורים|יום *כיפור|יום *כפור|כיפורים|כפורים|כיפור|כפור|יוהכ|יוהכפ/],
  Sukkot: [/s[ou](?:k|c)+[oua]+(?:t|s|th|h)?|(?:feast of )?tabernacles|hosha(?:na|no|nah) *ra(?:b|bb)(?:a|ah|o|oh)/, /סוכות|סכות|סוכה|הושענא *רב[אה]|הושענה *רב[אה]/],
  'Shemini Atzeret & Simchat Torah': [/sh[ei]?mini *at[sz]er[aei](?:t|s|th)|sim(?:ch|kh|h)(?:at|as|ath) *t(?:o|oi|oy)rah?/, /שמיני *עצרת|שמחת *תורה/],
  'Tu Bishvat': [/tu *(?:b[ei]? *)?sh[ev]*[ae]?(?:v|b)at|tu *bshvat|tu *bishvat|tu *bishevat|15 *(?:of *)?shevat/, /טו *בשבט|טו *שבט|חמשה *עשר *בשבט|חמישה *עשר *בשבט/],
  'Lag BaOmer': [/lag *(?:b[ae]?|l[ae]?)? *(?:o|oi|oy)mer/, /לג *[בל]עומר|לג *עומר/],
  'Tisha B’Av': [/tish[ae]h? *b[ae]? *av|ninth of av|9 *(?:of *)?av/, /תשעה *באב|ט *באב|טב/],
};
const matchers = new Map(Object.entries(terms).map(([name, [english, hebrew]]) => [name, [
  new RegExp(`(?:^| )(?:${english.source})(?= |$)`, 'u'),
  // Attached Hebrew prepositions/articles: לחנוכה, בחנוכה, והפסח, וכדומה.
  new RegExp(`(?:^| )(?:ו?[${name === 'Purim' ? 'בלמשה' : 'בכלמשה'}]?)?(?:${hebrew.source})(?= |$)`, 'u'),
]]));

function matchesHolidayRecording(recording, holidayName) {
  const match = matchers.get(holidayName);
  if (!match) return false;
  // Search both display titles and original filenames. Metadata can identify an
  // entire holiday folder even when the individual title only contains a date.
  const fields = [recording.title, recording.name, recording.friendlyTitle, recording.displayTitle,
    recording.holiday, recording.holidays, recording.category,
    ...(recording.folderPath || []).map((folder) => typeof folder === 'string' ? folder : folder?.name),
    ...(recording.categoryPath || []).map((category) => category.name), recording.tags, recording.keywords];
  return fields.flat(Infinity).filter((value) => typeof value === 'string')
    .some((value) => { const text = normalizeHolidayText(value); return match.some((pattern) => pattern.test(text)); });
}
module.exports = { matchesHolidayRecording, normalizeHolidayText };
