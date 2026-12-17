const assert = require('node:assert/strict');
const { createHotlineMenu } = require('./hotline-menu');
const { createCallerLibrary } = require('./hotline-library');
const { normalizeCatalog, decodeToken } = require('./hotline');

(async () => {
  let clock = Date.now();
  let unavailable = false;
  const secret = 'hotline-layout-test';
  const recordings = Array.from({ length: 34 }, (_, index) => ({
    id: `shiur-${index+1}`, title: `Shiur title ${index+1}`, streamUrl: '/audio',
    rabbiId: index === 33 ? 'weiss' : 'cohen', rabbiName: index === 33 ? 'Rabbi Aaron Weiss' : 'Rabbi Zev Cohen',
    categoryId: 'bekiyus', category: 'Bekiyus', durationSeconds: 1800,
  }));
  recordings[14].title = 'מָעוֹז צוּר – Chanukah';
  recordings[32].title = 'Kiddushin Daf 42a';
  Object.assign(recordings[33], {
    streamUrl: 'https://media.example.com/shiur.mp3', source: 'torahanytime', autoStartSeconds: 4,
  });
  const catalog = normalizeCatalog({ recordings, featured: [...recordings], parsha: [recordings[0]], categories: [
    { id:'kiddushin', name:'Kiddushin' }, {id:'bekiyus', name:'Bekiyus', parentId:'kiddushin'},
  ] });
  catalog.shmuz = [{...recordings[0], durationSeconds:600}];
  const storage = new Map();
  const status = new Map();
  const library = createCallerLibrary({
    read: async key => storage.get(key), write: async (key, bytes) => storage.set(key, bytes),
    secret: () => secret, audioStatus: id => status.get(id), now: () => clock,
  });
  const callerId = library.callerId('+12025550123');
  const menu = createHotlineMenu({
    secret: () => secret, actionUrl: () => 'https://example.com/gather', audioBaseUrl: () => 'https://example.com',
    getCatalog: async () => { if (unavailable) throw new Error('Offline'); return catalog; },
    library, audioStatus: id => status.get(id), now: () => clock,
  });
  const state = (xml) => {
    assert.doesNotMatch(xml, /<Hangup|[Pp]revious page|[Nn]ext page/);
    const action = xml.match(/<Gather[^>]+action="([^"]+)"/)[1];
    assert.ok(action.length < 1800);
    return decodeToken(new URL(action).searchParams.get('state'), secret, clock);
  };
  const step = (xml, digit, callId = 'call') => menu.respond({
    digit, callerId, callId, token:new URL(xml.match(/<Gather[^>]+action="([^"]+)"/)[1]).searchParams.get('state'),
  });
  const say = xml => xml.replace(/<sub alias="[^"]+">([^<]*)<\/sub>/g,'$1').replace(/shee-oo-rim/g,'shiurim').replace(/shee-oor/g,'shiur');
  const initial = menu.voice('call','https://example.com/intro.mp3',null,'First Name');
  assert.match(say(initial), /<Play>.*<\/Play>.*Welcome to Shivti Torah.*featured shiurim, press 1.*list of Rabbis, press 2.*categories, press 3.*Parsha, press 4.*advanced options, press 6.*playback tricks, press 7.*previously played shiurim, press 8/i);
  assert.doesNotMatch(initial, /First Name|press 5/i);
  const tricks = await step(initial, '7');
  assert.match(say(tricks), /star for the previous menu.*2 to pause.*0 for the previous shiur.*pound for the next shiur.*1 to go back one minute.*3 to skip one minute.*4 to rewind five minutes.*6 to skip five minutes.*8 to change speed.*7 to bookmark.*9 to go to your bookmark/);
  assert.equal(state(await step(tricks, '*')).mode,'main');
  const rabbis = await step(initial, '2');
  assert.match(rabbis,/numDigits="64"/);
  const directory = await step(rabbis,'#');
  assert.match(directory,/A to M, press 1.*N to Z, press 2/);
  assert.match(await step(directory,'1'),/Rabbi Zev Cohen/);
  assert.match(await step(directory,'2'),/Rabbi Aaron Weiss/);
  const rabbiTitles = await step(await step(rabbis,'264'),'1');
  assert.match(say(rabbiTitles),/For shiur title 1, press 1/i);
  assert.doesNotMatch(say(rabbiTitles),/Rabbi Zev Cohen|Bekiyus/);
  const categories = await step(initial,'3');
  assert.match(categories,/קִדּוּשִׁין/);
  const subcategories = await step(categories,'1');
  assert.match(say(subcategories),/Bekiyus, press 1/);
  const titles = await step(subcategories,'1');
  assert.match(say(titles),/For shiur title 1, press 1/i);
  assert.doesNotMatch(say(titles),/Rabbi Zev Cohen|Bekiyus/);
  const parshaRabbis = await step(initial,'4');
  assert.match(parshaRabbis,/Rabbi Zev Cohen/);
  assert.doesNotMatch(parshaRabbis,/shiur title 1/i);
  const parshaTitles = await step(parshaRabbis,'1');
  assert.match(say(parshaTitles),/shiur title 1/i);
  assert.doesNotMatch(parshaTitles,/Rabbi Zev Cohen/);
  assert.equal(state(await step(parshaTitles,'*')).list.kind,'shelf-rabbis');
  const advanced = await step(initial,'6');
  assert.match(advanced,/time frame, press 1.*daf, press 2/);
  assert.match(say(await step(await step(advanced,'1'),'10')),/Rabbi Zev Cohen, shiur title 1, Bekiyus/i);
  assert.match(say(await step(await step(advanced,'2'),'42')),/Daf 42a/);
  const featured = await step(initial,'1');
  assert.equal(state(featured).list.kind, 'featured');
  const fifteenth = await step(featured,'15');
  assert.equal(state(fifteenth).recordingId,'shiur-15');
  assert.match(fifteenth, /language="he-IL".*מָעוֹז צוּר.*חֲנֻכָּה/);
  assert.match(featured,/numDigits="64"/);
  assert.doesNotMatch(featured,/press 32/);
  assert.match(await step(featured,''),/press 13/);
  const importedOption = catalog.featured.findIndex(item => item.source === 'torahanytime') + 1;
  assert.ok(importedOption > 0);
  const importedPlay = await step(featured, String(importedOption));
  assert.equal(state(importedPlay).offsetSeconds, 4);
  const audioUrl = new URL(importedPlay.match(/<Play>([^<]+)/)[1]);
  assert.equal(audioUrl.pathname.split('/').pop(), 'audio.mp3', 'Media filename must not expose the signature as an extension');
  const importedAudio = decodeToken(audioUrl.pathname.split('/').at(-2), secret, clock);
  assert.equal(importedAudio.kind, 'external');
  assert.equal(importedAudio.offsetSeconds, 4);
  assert.equal(state(await step(importedPlay, '1')).offsetSeconds, 4);
  const play = await step(featured,'32');
  assert.equal(state(play).recordingId,'shiur-32');
  assert.equal(state(await step(play,'#')).recordingId,'shiur-33');
  assert.equal(state(await step(play,'0')).recordingId,'shiur-31');
  status.set(state(play).playbackId,{startedAt:clock});
  clock += 400_000;
  assert.equal(state(await step(play,'1')).offsetSeconds,340);
  assert.equal(state(await step(play,'3')).offsetSeconds,460);
  assert.equal(state(await step(play,'4')).offsetSeconds,100);
  assert.equal(state(await step(play,'6')).offsetSeconds,700);
  const paused = await step(play,'2');
  assert.doesNotMatch(paused,/<Play>/);
  assert.equal(state(await step(paused,'2')).offsetSeconds,400);
  const noBookmark = await step(paused,'9');
  assert.match(noBookmark,/No bookmark.*Resuming.*<Play>/);
  assert.equal(state(noBookmark).offsetSeconds,400);
  assert.ok(!state(noBookmark).paused);
  let unavailableJump = await step(play,'6');
  unavailableJump = await step(unavailableJump,'3'); // Another key before the first jump starts.
  unavailableJump = await step(unavailableJump,'');
  assert.match(unavailableJump,/jump did not load.*Resuming.*<Play>/);
  assert.equal(state(unavailableJump).offsetSeconds,400);
  const featuredStart = await step(featured, '30');
  const afterEarlyEnd = await step(featuredStart, '');
  assert.equal(state(afterEarlyEnd).offsetSeconds, 0);
  const retryUrl = new URL(afterEarlyEnd.match(/<Play>([^<]+)/)[1]);
  assert.equal(decodeToken(retryUrl.pathname.split('/').at(-2), secret, clock).originalSource, true);
  status.set(state(featuredStart).playbackId, { startedAt: clock - 601_000, segmentEnd: 600, duration: 1800 });
  const nextSection = await step(featuredStart, '');
  assert.equal(state(nextSection).offsetSeconds, 600);
  assert.equal(state(nextSection).recordingId, state(featuredStart).recordingId);
  assert.doesNotMatch(nextSection, /Now playing|could not load/);
  const fast = await step(await step(play,'8'),'4');
  assert.equal(state(fast).rate,1.5);
  const marked = await step(play,'7');
  assert.equal(state(marked).spot,400);
  assert.equal(state(await step(marked,'9')).offsetSeconds,400);
  assert.equal(state(await step(await step(marked,'#'),'0')).recordingId,'shiur-32');
  assert.equal(state(await step(await step(await step(marked,'#'),'0'),'9')).offsetSeconds,400);
  assert.equal(state(await step(marked,'*')).mode,'list');
  await step(marked,'*');
  const recent = await step(initial,'8');
  assert.match(say(recent),/Previously played shiurim/i);
  const recentItems = state(recent).list.ids;
  assert.equal(state(await step(recent,String(recentItems.indexOf('shiur-32')+1))).offsetSeconds,400);
  catalog.featured.reverse();
  assert.match(await step(featured,'32'),/The list changed/);
  assert.equal(state(await step(featured,'32','different-call')).mode,'main');
  unavailable = true;
  const pending = await step(initial,'3');
  assert.equal(state(pending).mode,'loading');
  unavailable = false;
  assert.match(await step(pending,''),/קִדּוּשִׁין/);
  console.log('Hotline layout, direct two-digit selection, playback keys, persisted bookmarks and history passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
