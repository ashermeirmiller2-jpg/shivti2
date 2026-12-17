const assert = require('node:assert/strict');
const { initializeHomeCalendar, getHolidayShelves } = require('./home-calendar');
const { createHotlineMenu } = require('./hotline-menu');
const { normalizeCatalog, decodeToken } = require('./hotline');

async function run() {
  await initializeHomeCalendar();
  const secret = 'holiday-menu-test';
  const timeZone = 'America/New_York';
  let clock = Date.parse('2026-11-18T17:00:00Z');
  let sourceRequests = 0;
  let profileRequests = 0;
  let unavailable = false;
  const recordings = Array.from({ length: 14 }, (_, index) => ({
    id: `holiday-${index}`, title: `Chanaka ${5775 + index}`, rabbiName: 'Rabbi Chaim', rabbiId: 'chaim',
    categoryId: 'torah', category: 'Torah', streamUrl: '/audio', durationSeconds: 600,
  }));
  const source = normalizeCatalog({ recordings, categories: [{ id: 'torah', name: 'Torah' }],
    holidays: [{ name: 'Chanukah', recordings }, { name: 'Pesach', recordings: [recordings[0]] }],
  });
  const options = {
    secret: () => secret, now: () => clock,
    actionUrl: () => 'https://example.com/api/hotline/gather', audioBaseUrl: () => 'https://example.com',
    getHolidayNames: (at) => getHolidayShelves([], new Date(at), timeZone).map((shelf) => shelf.name),
    getCatalog: async () => { sourceRequests++; if (unavailable) throw new Error('offline'); return source; },
    library: { track() {}, stop() {}, get: async () => { profileRequests++; return { recordings: [], rabbis: [], recent: [], resume: null }; } },
  };
  const menu = createHotlineMenu(options);
  const labels = (xml) => xml.replace(/<sub alias="[^"]*">([^<]*)<\/sub>/g, '$1');
  const state = (xml) => {
    assert.match(xml, /<Gather.*actionOnEmptyResult="true"/);
    assert.doesNotMatch(xml, /<Hangup/);
    const action = xml.match(/<Gather[^>]+action="([^"]+)"/)[1].replace(/&amp;/g, '&');
    assert.ok(action.length < 1600);
    const token = new URL(action).searchParams.get('state');
    return { token, value: decodeToken(token, secret, clock) };
  };
  const step = (xml, digit = '', engine = menu) => engine.respond({ token: state(xml).token, digit, callId: 'holiday-call', callerId: 'caller' });
  const voice = () => menu.voice('holiday-call');
  const outside = voice();
  assert.doesNotMatch(labels(outside), /press 5/i);
  assert.match(labels(outside), /categories, press 3.*Parsha, press 4.*advanced options, press 6/);
  assert.equal(sourceRequests, 0, 'The first greeting never waits for the library');
  assert.equal(profileRequests, 0);
  assert.equal(state(await step(outside, '5')).value.mode, 'main');

  clock = Date.parse('2026-11-19T17:00:00Z');
  const duringWindow = voice();
  assert.deepEqual(state(duringWindow).value.holidays, ['Chanukah']);
  assert.match(labels(duringWindow), /חֲנֻכָּה.*press 5.*advanced options, press 6/);
  const holidayRabbis = await step(duringWindow, '5');
  const holidayList = await step(holidayRabbis, '1');
  assert.equal(state(holidayList).value.list.kind, 'shelf-rabbi');
  assert.match(labels(holidayList), /14 choices/);
  assert.doesNotMatch(labels(holidayList), /Rabbi/);
  assert.equal(state(await step(holidayList, '14')).value.recordingId, 'holiday-13');
  assert.equal(state(await step(holidayList, '*')).value.list.kind, 'shelf-rabbis');

  const staleSource = normalizeCatalog({ recordings: [...recordings, { ...recordings[0], id: 'pesach-only', title: 'Pesach 5775' }] });
  const staleMenu = createHotlineMenu({ ...options, getCatalog: async () => staleSource });
  const freshHolidayList = await step(await step(staleMenu.voice('holiday-call'), '5', staleMenu), '1', staleMenu);
  assert.match(labels(freshHolidayList), /14 choices/, 'Match holiday titles even when the catalog predates the window');
  assert.doesNotMatch(freshHolidayList, /פֶּסַח/);

  unavailable = true;
  const pending = await step(duringWindow, '5');
  assert.equal(state(pending).value.mode, 'loading');
  unavailable = false;
  assert.equal(state(await step(pending)).value.list.shelf.kind, 'holiday');

  clock = Date.parse('2026-12-13T04:59:00Z');
  const lastDay = voice();
  assert.deepEqual(state(lastDay).value.holidays, ['Chanukah']);
  clock = Date.parse('2026-12-13T05:01:00Z');
  assert.equal(state(await step(lastDay, '5')).value.list.shelf.kind, 'holiday', 'Honor the choice the caller just heard');
  const after = voice();
  assert.doesNotMatch(labels(after), /Chanukah|press 5/i);
  assert.equal(state(await step(after, '6')).value.mode, 'advanced');
  const overlapSource = normalizeCatalog({ recordings,
    holidays: [{ name: 'Sukkot', recordings: recordings.slice(0, 8) }, { name: 'Shemini Atzeret & Simchat Torah', recordings: recordings.slice(6) }],
  });
  const overlapMenu = createHotlineMenu({ ...options, getHolidayNames: () => ['Sukkot', 'Shemini Atzeret & Simchat Torah'], getCatalog: async () => overlapSource });
  assert.match(await step(await step(overlapMenu.voice('holiday-call'), '5', overlapMenu), '1', overlapMenu), /14 choices/, 'Overlap does not duplicate recordings');
  console.log('Holiday window, fixed menu keys, direct selections and cold-catalog recovery passed');
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
