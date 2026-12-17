const assert = require('node:assert/strict');
const { driveErrorLog, logDriveError, redactText } = require('./drive-error');

const error = {
  code: 'ERR_BAD_REQUEST',
  message: 'request failed with Bearer secret-token',
  response: {
    status: 403,
    data: {
      error: {
        code: 403,
        status: 'PERMISSION_DENIED',
        message: 'The service account client_secret=hidden cannot access the folder',
        errors: [{ reason: 'insufficientPermissions' }],
      },
    },
  },
};

const details = driveErrorLog('list recordings', error);
assert.deepEqual(details, {
  operation: 'list recordings',
  status: 403,
  code: 403,
  reason: 'insufficientPermissions',
  message: 'The service account client_secret=[REDACTED] cannot access the folder',
});
assert.doesNotMatch(JSON.stringify(details), /secret-token|hidden/);
assert.equal(redactText('private_key=abc client_secret=def'), 'private_key=[REDACTED] client_secret=[REDACTED]');

let logged;
logDriveError('load homepage', error, (message) => { logged = message; });
assert.match(logged, /^\[drive-error\] /);
assert.doesNotMatch(logged, /secret-token|hidden/);
console.log('Drive error diagnostic redaction tests passed');
