const assert = require('node:assert/strict');
const {
  getDateAwareFeaturedRecordings,
  getHomepageFeaturedRecordings,
  getHolidayShelves,
  getRecordingsForThisWeekParsha,
  getThisWeekParsha,
  getNextParshaChange,
  getWeeklyParshaSourceCategoryId,
  hasParshaTitleMatch,
  initializeHomeCalendar,
  isRecordingNearCalendarDate,
  titleDateParts,
} = require('./home-calendar');

async function run() {
  await initializeHomeCalendar();
  const timeZone = 'America/New_York';
  const now = new Date('2026-10-15T16:00:00.000Z');
  for (const saturday of ['2026-12-05', '2026-06-20', '2026-03-07', '2026-10-31']) {
    const noon = new Date(saturday + 'T16:00:00Z');
    const change = new Date(getNextParshaChange(noon, timeZone));
    const before = new Date(change.getTime() - 1);
    const sunday = new Date(noon.getTime() + 86400000);
    assert.deepEqual(getThisWeekParsha(before, timeZone), getThisWeekParsha(noon, timeZone));
    assert.deepEqual(getThisWeekParsha(change, timeZone), getThisWeekParsha(sunday, timeZone));
    assert.notDeepEqual(getThisWeekParsha(before, timeZone), getThisWeekParsha(change, timeZone));
    assert.ok(new Date(getNextParshaChange(change, timeZone)) > change);
  }


  for (const offset of [-3, 0]) {
    const date = new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    assert.equal(isRecordingNearCalendarDate({ recordingDate: date }, now, timeZone), true, `${date} is inclusive`);
  }
  for (const offset of [-4, 1]) {
    const date = new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    assert.equal(isRecordingNearCalendarDate({ recordingDate: date }, now, timeZone), false, `${date} is outside window`);
  }
  assert.equal(isRecordingNearCalendarDate({ name: 'No date or structured date.mp3' }, now, timeZone), false);
  assert.equal(isRecordingNearCalendarDate({ title: 'Shiur Oct 15' }, now, timeZone, 5, true), true);
  assert.equal(isRecordingNearCalendarDate({ title: 'Shiur 10/10' }, now, timeZone, 5, true), true);
  assert.equal(isRecordingNearCalendarDate({ title: 'Shiur Oct 9' }, now, timeZone, 3, true), false);
  assert.equal(isRecordingNearCalendarDate({ title: 'Shiur Oct 16' }, now, timeZone, 3, true), false);
  assert.equal(titleDateParts({ title: 'Shiur 2026-10-15' }, now, timeZone).date, '2026-10-15');
  const newYear = new Date('2027-01-02T16:00:00.000Z');
  assert.equal(isRecordingNearCalendarDate({ title: 'Shiur Dec 31' }, newYear, timeZone, 5, true), true);
  assert.equal(isRecordingNearCalendarDate({ hebrewDate: { day: 4, month: 8, year: 5780 } }, now, timeZone), true);
  assert.equal(isRecordingNearCalendarDate({ hebrewDate: '4 Cheshvan 5780' }, now, timeZone), true);
  assert.equal(isRecordingNearCalendarDate({ hebrewDate: { day: 15, month: 8, year: 5780 } }, now, timeZone), false);

  const selected = getDateAwareFeaturedRecordings([
    { id: 'manual', featured: true, title: 'Admin choice' },
    { id: 'date', recordingDate: '2026-10-14', title: 'Date match' },
    { id: 'near-both', featured: true, recordingDate: '2026-10-14', title: 'Deduplicate me' },
    { id: 'unrelated', recordingDate: '2026-10-20', title: 'Not a match' },
  ], ['manual', 'near-both'], now, timeZone);
  assert.deepEqual(selected.map((recording) => recording.id).sort(), ['date', 'manual', 'near-both']);
  assert.equal(new Set(selected.map((recording) => recording.id)).size, selected.length);
  assert.deepEqual(
    getHomepageFeaturedRecordings([
      { id: 'featured-without-title', title: '', recordingDate: '2026-10-15', featured: true },
      { id: 'readable-fallback', title: 'A real shiur title', recordingDate: '2026-10-14' },
      { id: 'also-titleless', title: '', recordingDate: '2026-10-15' },
    ], ['featured-without-title'], now, timeZone).map((recording) => recording.id),
    ['readable-fallback'],
  );
  assert.deepEqual(
    getHomepageFeaturedRecordings([
      { id: 'configured', title: 'Curated shiur', featured: true, recordingDate: '2026-10-15' },
      { id: 'fallback', title: 'Another shiur', recordingDate: '2026-10-01' },
    ], ['configured'], now, timeZone).map((recording) => recording.id),
    ['configured'],
  );
  assert.equal(
    getHomepageFeaturedRecordings(
      Array.from({ length: 15 }, (_, index) => ({ id: `fallback-${index}`, title: `Shiur ${index}`, recordingDate: '2026-10-15' })),
      [],
      now,
      timeZone,
    ).length,
    15,
  );

  const fiveDays = [
    { id: 'today', title: 'Today’s shiur', recordingDate: '2026-11-15' },
    { id: 'title-date', title: 'Nov 11 2026 Torah study', recordedAt: '2026-10-01T15:00:00Z' },
    { id: 'too-old', title: 'Nov 10 2026 Torah study', recordingDate: '2026-11-15' },
    { id: 'future', title: 'Nov 16 2026 Torah study' },
    { id: 'untitled', title: '', recordingDate: '2026-11-15' },
  ];
  assert.deepEqual(getHomepageFeaturedRecordings(
    fiveDays, [], new Date('2026-11-15T16:00:00Z'), timeZone,
  ).map((recording) => recording.id), ['today', 'title-date']);

  assert.deepEqual(getHomepageFeaturedRecordings([
    ...fiveDays.map(r=>r.id==='today'?{...r,featuredMode:'exclude'}:r),
    {id:'pinned',title:'Archived recording',featuredMode:'pin'},
    {id:'hidden',title:'Hidden recording',featuredMode:'pin',visible:false},
  ],[],new Date('2026-11-15T16:00:00Z'),timeZone).map(r=>r.id),['pinned','title-date']);

  const { matchesHolidayRecording } = require('./holiday-matching');
  const holidaySpellings = {
    Chanukah: ['Chanukah', 'Chanuka', 'Chanaka', 'Chanakah', 'Chanakka', 'Hanaka', 'Chanukkah', 'Chanookah', 'Hanukkah', 'Hanukah', 'Hanuka', 'Hannukah', 'Hanouka', 'Khanukah', 'חנוכה', 'חֲנוּכָּה', 'חנכה', 'הלכות לחנוכה', 'בחנוכה', 'והחנוכה'],
    Purim: ['Purim', 'Pourim', 'Shushan Purim', 'פורים', 'פּוּרִים', 'לפורים', 'בפורים', 'ולפורים', 'שושן פורים'],
    Pesach: ['Pesach', 'Peisach', 'Pessach', 'Pesah', 'Pesakh', 'Paysach', 'Passover', 'Pass-over', 'Chag HaMatzot', 'Chag Hamatzos', 'פסח', 'פֶּסַח', 'לפסח', 'הפסח', 'חג המצות', 'חג האביב'],
    Shavuot: ['Shvuos', 'Shavuot', 'Shavuos', 'Shavuoth', 'Shavous', 'Shovuos', 'Shevuos', 'Shavuous', 'Pentecost', 'שבועות', 'שָׁבוּעוֹת', 'לשבועות', 'חג השבועות', 'חג מתן תורה'],
    'Rosh Hashanah': ['Rosh Hashanah', 'Rosh Hashana', 'Rosh Hashono', 'Rosh Hashonoh', 'Rosh Ha Shana', 'Rosh-Hashanah', 'RoshHashanah', 'ראש השנה', 'רֹאשׁ הַשָּׁנָה', 'בראש השנה', 'ר״ה', 'לר"ה'],
    'Yom Kippur': ['Yom Kippur', 'Yom Kipur', 'Yom Kippour', 'Yom HaKippurim', 'Kippur', 'Day of Atonement', 'יום כיפור', 'יוֹם כִּפּוּר', 'יום הכיפורים', 'יום כפורים', 'יוה״כ', 'ליוהכ'],
    Sukkot: ['Sukkot', 'Sukot', 'Sukkos', 'Sukos', 'Succot', 'Succos', 'Succoth', 'Sukkoth', 'Sukkah', 'Sukka', 'Hoshana Rabba', 'Hoshana Rabbah', 'סוכות', 'סֻכּוֹת', 'סוכה', 'הושענא רבה', 'לסוכות'],
    'Shemini Atzeret & Simchat Torah': ['Simchas Toirah', 'Shemini Atzeret', 'Shmini Atzeres', 'Shimini Atseres', 'Shemini Atzereth', 'Simchat Torah', 'Simchas Torah', 'Simhat Torah', 'Simchath Torah', 'שמיני עצרת', 'שמחת תורה', 'לשמחת תורה', 'שִׂמְחַת תּוֹרָה'],
    'Tu Bishvat': ['Tu Bishvat', "Tu B'Shvat", "Tu B’Shevat", 'Tu BiShevat', 'Tu BeShvat', 'TuBishvat', '15 Shevat', 'ט״ו בשבט', 'טו בשבט', 'טובשבט', 'חמישה עשר בשבט'],
    'Lag BaOmer': ['Lag BaOimer', 'Lag BaOmer', "Lag B'Omer", 'Lag B’Omer', 'Lag LaOmer', "Lag L'Omer", 'LagBaOmer', 'ל״ג בעומר', 'לג בעומר', 'לג לעומר', 'בלג בעומר'],
    'Tisha B’Av': ['Tisha BAv', "Tisha B'Av", 'Tishah BeAv', 'Tisha B Av', 'Ninth of Av', '9 Av', 'תשעה באב', 'תִּשְׁעָה בְּאָב', 'ט׳ באב', 'ט באב'],
  };
  let variants = 0;
  for (const [holiday, spellings] of Object.entries(holidaySpellings)) {
    for (const spelling of spellings) {
      assert.equal(matchesHolidayRecording({ title: `Shiur: ${spelling} - halachot` }, holiday), true, `${holiday}: ${spelling}`);
      variants++;
    }
  }
  assert.equal(matchesHolidayRecording({ title: 'November class', name: 'Hanukkah original recording.mp3' }, 'Chanukah'), true);
  assert.equal(matchesHolidayRecording({ title: 'November class', categoryPath: [{ name: 'חנוכה' }] }, 'Chanukah'), true);
  assert.equal(matchesHolidayRecording({ title: 'November class', holidays: ['Chanookah'] }, 'Chanukah'), true);
  const altuskyShiur = {
    id: '15o-dqwuU0MYDoETb1ipMTGXfO_Kr6s8V',
    title: 'Altusky rabbi, Mir Yeshiva Chanaka Masbia 5775',
    name: 'Altusky rabbi, Mir Yeshiva Chanaka Masbia 5775.mp3',
    recordingDate: '2014-12-21',
  };
  assert.equal(matchesHolidayRecording(altuskyShiur, 'Chanukah'), true);
  assert.equal(matchesHolidayRecording({ title: 'November class', name: altuskyShiur.name }, 'Chanukah'), true);
  assert.equal(getHolidayShelves([altuskyShiur], new Date('2026-11-19T16:00:00Z'), timeZone)
    .find((shelf) => shelf.name === 'Chanukah').recordings[0].id, altuskyShiur.id,
  'Chanaka titles from older years must appear in the active holiday shelf');
  for (const title of ['NotChanaka', 'Chanakalike', 'Chanakaish']) assert.equal(matchesHolidayRecording({ title }, 'Chanukah'), false, title);
  for (const title of ['Yom Kippurim', 'יום הכיפורים', 'יום כפורים', 'NotPurim', 'Purimlike']) assert.equal(matchesHolidayRecording({ title }, 'Purim'), false, title);
  for (const title of ['Rosh Chodesh', 'Unrelated shiur', 'Passoverish', 'overpassover']) assert.equal(matchesHolidayRecording({ title }, title.includes('Rosh') ? 'Rosh Hashanah' : 'Pesach'), false, title);
  const allMatches = Array.from({ length: 150 }, (_, index) => ({ id: `holiday-${index}`, title: holidaySpellings.Chanukah[index % holidaySpellings.Chanukah.length] }));
  assert.equal(getHolidayShelves([...allMatches, allMatches[0]], new Date('2026-11-20T16:00:00Z'), timeZone).find((shelf) => shelf.name === 'Chanukah').recordings.length, 150, 'Include all matches, without duplicates or a shelf-size cap');
  console.log(`Holiday spelling tests passed: ${variants} English/Hebrew variants`);

  const holidayRecordings = ['Chanukah', 'Hanukah', 'Chanookah', 'Hanukkah', 'חֲנוּכָּה', 'Unrelated shiur']
    .map((title, index) => ({ title, id: String(index) }));
  const chanukah = (day) => getHolidayShelves(holidayRecordings, new Date(day + 'T16:00:00Z'), timeZone)
    .find((shelf) => shelf.name === 'Chanukah');
  assert.equal(chanukah('2026-11-18'), undefined);
  assert.deepEqual(chanukah('2026-11-19').recordings.map((recording) => recording.id), ['0', '1', '2', '3', '4']);
  assert.equal(chanukah('2026-12-12').recordings.length, 5);
  assert.equal(chanukah('2026-12-13'), undefined);

  const shabbatDate = new Date('2026-10-15T16:00:00.000Z');
  assert.deepEqual(getThisWeekParsha(shabbatDate, timeZone, false), ['Noach']);
  assert.deepEqual(getThisWeekParsha(shabbatDate, timeZone, true), ['Noach']);
  assert.equal(getThisWeekParsha(new Date('2026-04-02T16:00:00.000Z'), timeZone, false), null);

  assert.equal(hasParshaTitleMatch({ title: 'Parshas Noach: Building the Teivah' }, ['Noach']), true);
  assert.equal(hasParshaTitleMatch({ title: 'פרשת נח - שיעור' }, ['Noach']), true);
  assert.equal(hasParshaTitleMatch({ title: 'A Noah’s Ark discussion' }, ['Noach']), false);
  assert.equal(hasParshaTitleMatch({ title: 'A recording about Boaz' }, ['Bo']), false);
  assert.equal(hasParshaTitleMatch({ title: 'Parshas Ki Savo' }, ['Ki Tavo']), true);
  assert.equal(hasParshaTitleMatch({ title: 'An unrelated shiur' }, ['Noach']), false);
  assert.equal(hasParshaTitleMatch({ title: 'An unrelated shiur', parshaName: 'Noach' }, ['Noach']), false);

  const parshaRecordings = getRecordingsForThisWeekParsha([
    { id: 'title-match', title: 'Parshas Noach' },
    { id: 'structured-match', title: 'Some class', parshaName: 'Noach' },
    { id: 'duplicate', title: 'Noach', parsha: ['Noach'] },
    { id: 'wrong-week', title: 'Parshas Lech Lecha' },
  ], ['Noach']);
  assert.deepEqual(parshaRecordings.map((recording) => recording.id), ['title-match', 'duplicate']);
  assert.equal(new Set(parshaRecordings.map((recording) => recording.id)).size, parshaRecordings.length);
  assert.equal(getWeeklyParshaSourceCategoryId([{ id: 'shmuzin', name: 'Shmuzin' }], {}).toString(), 'shmuzin');
  assert.equal(getWeeklyParshaSourceCategoryId([{ id: 'other', name: 'Other' }], {}), null);
  assert.equal(getWeeklyParshaSourceCategoryId([{ id: 'configured', name: 'Other' }], { weeklyParshaCategoryId: 'configured' }), 'configured');
  console.log('featured calendar and weekly Parsha tests passed');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
