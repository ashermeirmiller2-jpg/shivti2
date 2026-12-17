const assert = require('node:assert/strict');
const { createHotlineContacts, normalizePhone, parseContacts } = require('./hotline-contacts');
const { createHotlineMenu } = require('./hotline-menu');
(async () => {
  const text = 'First Name\tPhone 1 - Value\nTest Person\t(202) 555-0100\nTest Other\t1 202 555 0100\nOther Person\t+12025550101\nDifferent Person\t+12025550101\nMissing\t1.234E+11\nMom\t+12025550102';
  assert.equal(normalizePhone('(202) 555-0100'), '+12025550100');
  assert.equal(normalizePhone('1.234E+11'), null);
  assert.equal(parseContacts(text).contacts.size, 1);
  const store = new Map();
  const library = createHotlineContacts({
    read: async (path) => store.get(path),
    write: async (path, bytes) => store.set(path, bytes),
    secret: () => 'test-contact-key',
  });
  assert.equal((await library.importText(text)).imported, 1);
  assert.equal(await library.firstName('+12025550100'), 'Test');
  assert.equal(await library.firstName('+12025550101'), null);
  assert.ok([...store.values()].every((bytes) => !bytes.includes('Test') && !bytes.includes('202555')));
  const menu = createHotlineMenu({ secret: () => 'test', actionUrl: () => 'https://example.com/gather' });
  const xml = menu.voice('test-call', 'https://example.com/intro.mp3', null, 'Test');
  assert.ok(xml.indexOf('<Play>') < xml.indexOf('Welcome to Shivti Torah.'));
  assert.doesNotMatch(xml, /Hey Test/);
  assert.doesNotMatch(menu.voice('unknown'), /Hey /);
  const csv = parseContacts('First Name,Phone 1 - Value\r\n"Test, Person",+12025550100');
  assert.equal(csv.contacts.size, 0);
  const titled = parseContacts([
    'First Name,Middle Name,Last Name,Name Prefix,Phone 1 - Value',
    'Rabbi,Dovid,Example,,+12025550103',
    'Rabbi Daniel Example,,,,+12025550104',
    'Mr.,,Example,,+12025550105',
    ',,Example,Mr.,+12025550106',
    'Mr.Example,,,,+12025550107',
    'Mr. Test Example,,,,+12025550108',
    'Mr. Furniture,,,,+12025550109',
  ].join('\n'));
  assert.equal(titled.contacts.get('+12025550103'), undefined);
  assert.equal(titled.contacts.get('+12025550104'), undefined);
  assert.equal(titled.contacts.get('+12025550105'), 'Mr. Example');
  assert.equal(titled.contacts.get('+12025550106'), 'Mr. Example');
  assert.equal(titled.contacts.get('+12025550107'), 'Mr. Example');
  assert.equal(titled.contacts.get('+12025550108'), 'Mr. Test Example');
  assert.equal(titled.contacts.has('+12025550109'), false);
  console.log('Contact import, normalization, encryption, and greeting tests passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
