const sensitiveKeyPattern = /authorization|credential|private.?key|refresh.?token|access.?token|client.?secret|password|token/i;
const sensitiveValuePattern = /(Bearer\s+)[^\s,;]+/gi;

function redactText(value) {
  return String(value)
    .replace(sensitiveValuePattern, '$1[REDACTED]')
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/gi, '[REDACTED_PRIVATE_KEY]')
    .replace(/(client_secret|refresh_token|access_token|private_key|password)(\s*[=:]\s*)["']?[^"',\s}]+/gi, '$1$2[REDACTED]');
}

function redactValue(value, key = '') {
  if (sensitiveKeyPattern.test(key)) return '[REDACTED]';
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
      childKey,
      redactValue(childValue, childKey),
    ]));
  }
  return value;
}

function googleErrorDetails(error) {
  const response = error?.response;
  const apiError = response?.data?.error;
  const nestedErrors = Array.isArray(apiError?.errors) ? apiError.errors : [];
  return {
    status: response?.status ?? error?.status ?? null,
    code: apiError?.code ?? apiError?.status ?? error?.code ?? null,
    reason: nestedErrors[0]?.reason ?? null,
    message: redactText(apiError?.message ?? response?.data?.error_description ?? error?.message ?? 'Unknown error'),
  };
}

function driveErrorLog(operation, error) {
  return redactValue({
    operation,
    ...googleErrorDetails(error),
  });
}

function logDriveError(operation, error, logger = console.error) {
  logger(`[drive-error] ${JSON.stringify(driveErrorLog(operation, error))}`);
}

module.exports = { driveErrorLog, googleErrorDetails, logDriveError, redactText, redactValue };
