const assert = require('node:assert/strict');
const {
  audioTokenFor,
  controlForDigit,
  decodeToken,
  encodeToken,
  exactWebhookUrl,
  introAudioUrlForCall,
  isHotlineEnabled,
  menuPrompt: rawMenuPrompt,
  menuSectionForDigit,
  normalizeCatalog,
  categorySelectionPrompt: rawCategorySelectionPrompt,
  playbackOffset,
  playbackPrompt: rawPlaybackPrompt,
  selectionForDigit,
  selectionPrompt: rawSelectionPrompt,
  say: rawSay,
  spokenRecordingLabel,
  verifySignalWireSignature,
} = require('./hotline');
// Keep label/structure assertions independent of SSML pronunciation markup.
const labelXml = (xml) => xml.replace(/<sub alias="[^"]*">([^<]*)<\/sub>/g, '$1');
const menuPrompt = (...args) => labelXml(rawMenuPrompt(...args));
const categorySelectionPrompt = (...args) => labelXml(rawCategorySelectionPrompt(...args));
const selectionPrompt = (...args) => labelXml(rawSelectionPrompt(...args));
const playbackPrompt = (...args) => labelXml(rawPlaybackPrompt(...args));
const say = (...args) => labelXml(rawSay(...args));
const { RestClient } = require('@signalwire/compatibility-api');

const secret = 'test-secret';
const recordings = [
  { id: 'drive-1', title: 'Sunday Nov 8 2026 Long original title', streamUrl: '/api/recordings/drive-1', recordingDate: '2026-11-08', rabbiName: 'Rabbi Cohen', rabbiId: 'cohen', categoryId: 'halacha', category: 'Halacha', categoryPath: [{ id: 'halacha', name: 'Halacha' }], durationSeconds: 600 },
  { id: 'drive-2', title: 'Saturday Nov 7 2026 Another long title', streamUrl: '/api/recordings/drive-2', recordingDate: '2026-11-07', rabbiName: 'Rabbi Cohen', rabbiId: 'cohen', categoryId: 'emunah', category: 'Emunah', categoryPath: [{ id: 'emunah', name: 'Emunah' }], featured: true, durationSeconds: 600 },
  { id: 'torahanytime-1', title: 'Wednesday Nov 5 2026 Pfeifer title', streamUrl: 'https://audio.example/pfeifer.mp3', source: 'torahanytime', recordingDate: '2026-11-05', rabbiName: 'Rabbi Pfeifer', rabbiId: 'pfeifer', categoryId: 'halacha', category: 'Halacha', categoryPath: [{ id: 'halacha', name: 'Halacha' }], durationSeconds: 600 },
];

function run() {
  const enabledEnv = {
    HOTLINE_ENABLED: 'true',
    SIGNALWIRE_SIGNING_KEY: secret,
    HOTLINE_PUBLIC_BASE_URL: 'https://example.com',
    SIGNALWIRE_VOICE_WEBHOOK_URL: 'https://example.com/api/hotline/voice',
    SIGNALWIRE_GATHER_WEBHOOK_URL: 'https://example.com/api/hotline/gather',
  };
  assert.equal(isHotlineEnabled({ ...enabledEnv, HOTLINE_ENABLED: 'false' }), false);
  assert.equal(isHotlineEnabled(enabledEnv), true);
  assert.equal(isHotlineEnabled({ ...enabledEnv, SIGNALWIRE_SIGNING_KEY: '' }), false);
  assert.equal(isHotlineEnabled({ ...enabledEnv, SIGNALWIRE_VOICE_WEBHOOK_URL: 'http://example.com/api/hotline/voice' }), false);
  const originalIntro = 'https://example.com/original.mp3';
  const alternateIntro = 'https://example.com/alternate.mp3';
  const thirdIntro = 'https://example.com/third.mp3';
  const rotation = new Set(Array.from({ length: 100 }, (_, index) => introAudioUrlForCall(originalIntro, alternateIntro, `rotation-${index}`, [thirdIntro])));
  assert.deepEqual(rotation, new Set([originalIntro, alternateIntro, thirdIntro]));
  assert.equal(introAudioUrlForCall(originalIntro, alternateIntro, 'same-call', [thirdIntro]), introAudioUrlForCall(originalIntro, alternateIntro, 'same-call', [thirdIntro]));
  const originalAssignment = introAudioUrlForCall(originalIntro, alternateIntro, 'CA123');
  const alternateAssignment = introAudioUrlForCall(originalIntro, alternateIntro, 'CA-A');
  assert.equal(originalAssignment, originalIntro);
  assert.equal(alternateAssignment, alternateIntro);
  assert.equal(introAudioUrlForCall(originalIntro, alternateIntro, 'CA123'), originalAssignment, 'CallSid retries keep the original assignment');
  assert.equal(introAudioUrlForCall(originalIntro, '', 'CA-A'), originalIntro, 'Missing alternate intro falls back to original');
  assert.equal(introAudioUrlForCall(originalIntro, 'http://example.com/alternate.mp3', 'CA-A'), originalIntro, 'Invalid alternate intro falls back to original');

  const token = encodeToken({ id: 'drive-1' }, secret, 1_000_000);
  assert.deepEqual(decodeToken(token, secret, 1_000_001), { id: 'drive-1', exp: 1_900 });
  assert.equal(decodeToken(`${token}x`, secret, 1_000_001), null);
  assert.equal(decodeToken(encodeToken({ id: 'old' }, secret, 1_000_000), secret, 2_000_000), null);

  const catalog = normalizeCatalog({
    recordings,
    featured: [recordings[1]],
    parsha: [recordings[0]],
    categories: [{ id: 'halacha', name: 'Halacha' }, { id: 'emunah', name: 'Emunah' }],
  });
  assert.equal(catalog.pfeifer[0].id, 'torahanytime-1');
  assert.equal(catalog.rabbis[0].recordings.length, 2);
  assert.equal(catalog.categories.length, 2);
  assert.equal(selectionForDigit(catalog.categories, '1').id, 'halacha');
  assert.deepEqual(catalog.categories[0].recordingIds, ['drive-1', 'torahanytime-1']);
  assert.equal(controlForDigit('1'), -30);
  assert.equal(controlForDigit('3'), 30);
  assert.equal(controlForDigit('4'), -60);
  assert.equal(controlForDigit('6'), 60);
  assert.equal(controlForDigit('7'), -300);
  assert.equal(controlForDigit('9'), 300);
  assert.equal(controlForDigit('*'), 'previous-menu');
  assert.equal(controlForDigit('2'), null);
  assert.equal(playbackOffset(10, -30, 600), 0);
  assert.equal(playbackOffset(10, 30, 600), 40);
  assert.equal(playbackOffset(590, 300, 600), 600);
  assert.equal(playbackOffset(10, 30, null), null);
  const playbackState = {
    mode: 'playback',
    ids: ['drive-1'],
    index: 0,
    offsetSeconds: 30,
    returnMenu: { kind: 'category', id: 'halacha', ids: ['drive-1'], prompt: 'Halacha.' },
  };
  const signedPlaybackState = encodeToken(playbackState, secret, 1_000_000);
  assert.deepEqual(decodeToken(signedPlaybackState, secret, 1_000_001), { ...playbackState, exp: 1_900 });

  const menu = menuPrompt('https://example.com/gather', 'https://example.com/shivti-intro.mp3');
  assert.equal(menu.indexOf('<Play>https://example.com/shivti-intro.mp3</Play>') < menu.indexOf('Welcome to Shivti Torah.'), true);
  assert.match(menu, /Press 1 for featured shee-oo-rim/);
  assert.match(menu, /Press 2 to browse by Rabbi/);
  assert.match(menu, /Press 3 to browse by Category/);
  assert.match(menu, /Press 4 for this week&apos;s Parsha/);
  assert.doesNotMatch(menu, /Press 5|Rabbi Pfeifer/);
  assert.match(menu, /<Say voice="Polly\.Joey">Welcome to Shivti Torah\.<\/Say>/);
  const menuWithoutIntro = menuPrompt('https://example.com/gather');
  assert.doesNotMatch(menuWithoutIntro, /<Play>/);
  assert.doesNotMatch(menuPrompt('https://example.com/gather', 'http://example.com/intro.mp3'), /<Play>/);
  assert.deepEqual(menuSectionForDigit('1', catalog), ['Featured shiurim', catalog.featured]);
  assert.deepEqual(menuSectionForDigit('4', catalog), ["This week's Parsha", catalog.parsha]);
  assert.equal(menuSectionForDigit('5', catalog), null);
  assert.match(categorySelectionPrompt(catalog.categories), /Choose a category/);
  assert.match(say('Featured shiurim. Please choose a shiur.'), /Featured shee-oo-rim\. Please choose a shee-oor\./);
  assert.equal(spokenRecordingLabel({ title: 'No metadata title' }), 'No metadata title');
  assert.equal(spokenRecordingLabel({ title: '  ', name: 'Recording filename' }), 'Recording filename');
  const selection = selectionPrompt(catalog.featured, 'Featured shiurim.');
  assert.match(selection, /Rabbi Cohen\. Nov 7 2026\. Emunah/);
  const dateRecording = { ...recordings[0], title: 'Sunday Nov 8 2026 Weekly shiur - Rabbi Cohen' };
  assert.equal(spokenRecordingLabel(dateRecording), 'Rabbi Cohen. Nov 8 2026. Halacha');
  assert.equal(spokenRecordingLabel(recordings[0]), 'Rabbi Cohen. Nov 8 2026. Halacha');
  assert.equal(spokenRecordingLabel({ title: 'Sunday November 8 2026 Weekly shiur' }), 'Nov 8 2026');
  assert.equal(spokenRecordingLabel({
    ...recordings[0], title: 'Nov 5 2026 25th day of Cheshvan, 5:43 PM',
  }), 'Rabbi Cohen. Nov 5 2026. Halacha');
  const recordedDateLabel = 'Wednesday, October 28, 2026, 5:43 PM — Parshas Vayeira — 17 Cheshvan 5787';
  assert.equal(spokenRecordingLabel({
    ...recordings[0], title: `Understanding the Mishnah — ${recordedDateLabel}`, recordedDateLabel,
  }), 'Rabbi Cohen. Understanding the Mishnah. Halacha');
  assert.equal(spokenRecordingLabel({
    ...recordings[0], title: '', category: ' ', categoryPath: [{ name: 'Shmuzin' }],
  }), 'Rabbi Cohen. Nov 8 2026. Shmuzin');
  const playbackAction = 'https://example.com/api/hotline/gather?state=playback-token';
  const playback = playbackPrompt(playbackAction, dateRecording, 'https://example.com/audio');
  assert.match(playback, /<Gather input="dtmf" numDigits="1" timeout="15" action="https:\/\/example.com\/api\/hotline\/gather\?state=playback-token" method="POST" actionOnEmptyResult="true" finishOnKey=""><Say voice="Polly\.Joey">Now playing: Rabbi Cohen\. Nov 8 2026\. Halacha\.<\/Say><Play>https:\/\/example.com\/audio<\/Play>/);
  assert.ok(playback.indexOf('<Play>') > playback.indexOf('<Gather'));
  assert.ok(playback.indexOf('</Play>') < playback.indexOf('</Gather>'));
  assert.match(playback, /Now playing/);
  assert.match(playback, /Press 1 to go back 30 seconds/);
  assert.match(playback, /Press 9 to go forward 5 minutes/);
  assert.doesNotMatch(playback, /Press 2|Press 5 to|Press 4 to return to the menu/);
  assert.equal((playback.match(/<Say /g) || []).length, (playback.match(/<Say voice="Polly\.Joey">/g) || []).length);
  assert.match(say('Test'), /^<Say voice="Polly\.Joey">Test<\/Say>$/);
  const khSpeech = rawSay('Chaim Machlokes Halacha Chanaka Pesach CHABURA Simchas Torah ch');
  for (const alias of ['Khaim', 'Makhlokes', 'Halakha', 'Kha-noo-kah', 'Peh-sakh', 'Kha-boo-rah', 'Sim-khat Torah']) {
    assert.ok(khSpeech.includes(`alias="${alias}"`), alias);
  }
  assert.doesNotMatch(khSpeech, /<sub[^>]*>[^<]*<sub/, 'Pronunciation overrides must not be nested');
  const ordinaryEnglish = 'Choose a chapter. Search your shortcuts, change your choice, and check the church schedule. Michael and Charles teach children.';
  assert.equal(rawSay(ordinaryEnglish), `<Say voice="Polly.Joey">${ordinaryEnglish}</Say>`, 'English words and names must retain normal pronunciation');
  for (const word of ['chummus', 'Chummus', 'hummus', 'chumus']) assert.match(rawSay(word), /<sub alias="Khoo-moos">/, word);
  assert.equal(rawSay('humus in the soil'), '<Say voice="Polly.Joey">humus in the soil</Say>', 'Do not confuse ordinary English humus with the food');
  assert.doesNotMatch(rawSay('Chaim sat on a chair'), /alias="Khaim"[^>]*>chair/);

  const escapedSpeech = rawSay('Chaim & <Chabad> "Chaim"');
  assert.match(escapedSpeech, /&amp; &lt;<sub alias="Khabad">Chabad<\/sub>&gt; &quot;/);
  assert.doesNotMatch(escapedSpeech, /<Chabad>/, 'Caller and catalog text must remain escaped');
  assert.equal(rawSay('mucho Chaim', { language: 'es-ES', voice: 'Polly.Enrique' }), '<Say voice="Polly.Enrique" language="es-ES">mucho Chaim</Say>');
  assert.match(rawSay('Rabbi Y Feldstein Chaim'), /<phoneme alphabet="ipa" ph="[^"]+">Rabbi Y Feldsteen<\/phoneme> <sub alias="Khaim">Chaim<\/sub>/);

  assert.match(say('Rabbi E. Feldstein, Rabbi Y Feldstein, and Reb Sruly Bornstein'),
    />Rabbi Y Feldsteen<\/phoneme>, .*?>Rabbi Y Feldsteen<\/phoneme>, and Reb Srooly Bornsteen</);
  assert.doesNotMatch(playback, /drive credentials|private key/i);
  assert.equal(decodeToken(audioTokenFor(recordings[0], secret, 30), secret).offsetSeconds, 30);

  const url = 'https://example.com/api/hotline/voice';
  const params = { CallSid: 'CA123', Digits: '1' };
  const crypto = require('node:crypto');
  const signatureData = Object.keys(params).sort().reduce((result, key) => `${result}${key}${params[key]}`, url);
  const signature = crypto.createHmac('sha1', secret).update(signatureData).digest('base64');
  assert.equal(verifySignalWireSignature({ signature, signingKey: secret, url, params }), true);
  assert.equal(verifySignalWireSignature({ signature: 'bad', signingKey: secret, url, params }), false);
  assert.equal(verifySignalWireSignature({ signature: undefined, signingKey: secret, url, params }), false);
  assert.equal(exactWebhookUrl('https://example.com/api/hotline/gather', '/api/hotline/gather?state=abc'), 'https://example.com/api/hotline/gather?state=abc');
  assert.equal(exactWebhookUrl('https://example.com/api/hotline/gather', '/api/hotline/voice?state=abc'), null);

  assert.match(audioTokenFor(recordings[0], secret), /^ey/);
  assert.deepEqual(decodeToken(audioTokenFor(recordings[2], secret), secret).kind, 'external');
  console.log('hotline menu, playback, security, and error handling tests passed');
}

run();
