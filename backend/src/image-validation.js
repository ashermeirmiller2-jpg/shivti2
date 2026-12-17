const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxImageBytes = 5 * 1024 * 1024;

function validSignature(buffer, mime) {
  return mime === 'image/png'
    ? buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : mime === 'image/jpeg'
      ? buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
}

function isValidImage(buffer, mime) {
  return allowedMimeTypes.has(mime) && validSignature(buffer, mime);
}

module.exports = { allowedMimeTypes, isValidImage, maxImageBytes, validSignature };
