const assert = require('node:assert/strict');
const { createHotlineDirectory, speakerCode } = require('./hotline-directory');
(async () => {
  assert.equal(speakerCode('Rabbi Y Feldstein'), '9335');
  assert.equal(speakerCode('Reb Sruly Bornstein'), '7267');
  const storage = new Map();
  const options = { read: async key => storage.get(key), write: async (key, data) => storage.set(key, Buffer.from(data)) };
  const directory = createHotlineDirectory(options);
  const row = (id, date, folder = 'leaf') => ({ id, rabbiId: 'feldstein', rabbiName: 'Rabbi Y Feldstein', recordedAt: date,
    folderPath: [{id:'feldstein',name:'Rabbi Y Feldstein'},{id:'year',name:'5786'},{id:folder,name:folder}] });
  const records = [row('newer','2026-02-01'),row('oldest','2026-01-01')];
  let numbered = await directory.assign(records);
  assert.equal(directory.rabbiCode({id:'feldstein'}),'9335');
  assert.equal(numbered.find(r=>r.id==='oldest').hotlineId,'9335111');
  assert.equal(numbered.find(r=>r.id==='newer').hotlineId,'9335112');
  assert.equal(directory.resolve('9335112').id,'newer');
  assert.equal(directory.resolve('93351').kind,'folder');
  assert.equal(directory.resolve('9335').kind,'rabbi');
  const restarted = createHotlineDirectory(options);
  numbered = await restarted.assign([...records,row('older-import','2025-01-01'),...Array.from({length:20},(_,i)=>row('extra'+i,'2026-03-01'))]);
  assert.equal(numbered.find(r=>r.id==='newer').hotlineId,'9335112');
  assert.equal(new Set(numbered.map(r=>r.hotlineId)).size,numbered.length);
  assert.equal(restarted.resolve('9335110210').kind,'recording');
  console.log('Stable codes, oldest-first assignment, restart, later imports and more than nine siblings passed.');
})().catch(error => { console.error(error); process.exitCode=1; });
