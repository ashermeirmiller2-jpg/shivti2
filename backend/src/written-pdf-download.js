const PDF_ORIGIN = 'https://shivtitorah.com';
const MAX_BYTES = 1024 * 1024;
const editions = new Map([
  ['9335110230', {
    id: '1mjWT2w27Pa_zmk0CKgofSdCVERPUcXzh',
    displayName: 'פרשת בשלח תשפ״ו (Hebrew).pdf',
    fallbackName: 'Beshalach-5786-Hebrew.pdf',
  }],
]);

function createWrittenPdfDownload(fetchImpl = globalThis.fetch) {
  const stateByEdition = new Map();
  async function load(edition) {
    const url = `${PDF_ORIGIN}/shivti-transcripts/${edition.id}-written-draft-he.pdf`;
    const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(12_000) });
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!response.ok || type !== 'application/pdf' || !response.body) {
      await response.body?.cancel();
      throw new Error('PDF unavailable');
    }
    if (Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body.cancel();
      throw new Error('PDF too large');
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BYTES) throw new Error('PDF too large');
        chunks.push(value);
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    } finally {
      reader.releaseLock();
    }
    const data = Buffer.concat(chunks, size);
    if (data.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid PDF');
    return data;
  }
  return async (req, res) => {
    const edition = editions.get(req.params.code);
    if (!edition) return res.status(404).end();
    let state = stateByEdition.get(edition.id);
    if (!state) {
      state = {};
      stateByEdition.set(edition.id, state);
    }
    try {
      if (!state.data || state.until < Date.now()) {
        if (!state.inFlight) {
          state.inFlight = load(edition).then(data => {
            state.data = data;
            state.until = Date.now() + 60_000;
          }).finally(() => { state.inFlight = undefined; });
        }
        await state.inFlight;
      }
      const utf8Name = encodeURIComponent(edition.displayName).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      return res.status(200).set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${edition.fallbackName}"; filename*=UTF-8''${utf8Name}`,
        'Cache-Control': 'public, max-age=60',
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': String(state.data.byteLength),
      }).end(state.data);
    } catch {
      return res.status(503).set('Cache-Control', 'no-store').end('Download temporarily unavailable. Please try again.');
    }
  };
}
module.exports = { createWrittenPdfDownload };
