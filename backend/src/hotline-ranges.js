// Give ffmpeg seekable input without putting a Drive credential in a URL or command.
// Each short-lived listener can serve only the already-selected recording.
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
async function seekableSource(size, readRange) {
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  const capability = '/' + randomBytes(24).toString('hex');
  const server = http.createServer(async (req, res) => {
    if (req.url !== capability || !['GET','HEAD'].includes(req.method)) { res.writeHead(404).end(); return; }
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (req.headers.range && !match) { res.writeHead(416).end(); return; }
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(size-1,Number(match[2])) : size-1;
    if (start > end || !Number.isSafeInteger(start)) { res.writeHead(416).end(); return; }
    const headers = {'Accept-Ranges':'bytes','Content-Length':end-start+1, ...(match ? {'Content-Range':`bytes ${start}-${end}/${size}`} : {})};
    if (req.method === 'HEAD') { res.writeHead(match ? 206 : 200, headers).end(); return; }
    const ctl = new AbortController();
    res.once('close',()=>ctl.abort());
    try {
      const stream = await readRange(start,end,ctl.signal);
      if (ctl.signal.aborted) { stream.destroy(); return; }
      res.writeHead(match ? 206 : 200, headers);
      await pipeline(stream,res);
    } catch { if (!res.headersSent) res.writeHead(503).end(); else res.destroy(); }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return { url:`http://127.0.0.1:${server.address().port}${capability}`, close() {server.close();server.closeAllConnections();} };
}
module.exports = {seekableSource};
