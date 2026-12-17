const assert = require('node:assert/strict');
const { isValidImage, validSignature } = require('./image-validation');

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const jpeg = Buffer.from([255, 216, 255, 0]);
const webp = Buffer.from('RIFFxxxxWEBP');

assert.equal(validSignature(png, 'image/png'), true);
assert.equal(validSignature(jpeg, 'image/jpeg'), true);
assert.equal(validSignature(webp, 'image/webp'), true);
assert.equal(isValidImage(Buffer.from('not-an-image'), 'image/png'), false);
assert.equal(isValidImage(png, 'image/gif'), false);
console.log('image validation tests passed');
