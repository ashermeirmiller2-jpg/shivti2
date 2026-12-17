const UPSTREAM = (process.env.EXPO_PUBLIC_API_URL || 'https://darchei-torah.onrender.com').replace(/\/$/, '');

export const HEAD_CHUNK_SIZE = 393216; // 384 KB for ultra-fast startup
export const BODY_CHUNK_SIZE = 1572864; // 1.5 MB subsequent chunks (< 4.5 MB limit)

export const config = {
  maxDuration: 60,
};

function isValidId(id) {
  return typeof id === 'string' && /^[-A-Za-z0-9_:]{1,180}$/.test(id);
}

function isCanonicalStart(start) {
  if (!Number.isInteger(start) || start < 0) return false;
  if (start === 0) return true;
  return start >= HEAD_CHUNK_SIZE && (start - HEAD_CHUNK_SIZE) % BODY_CHUNK_SIZE === 0;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const parsed = new URL(req.url || '/', 'https://shivti.vercel.app');
  const id = parsed.searchParams.get('id') || '';
  const startRaw = parsed.searchParams.get('start') ?? '0';
  const start = Number(startRaw);

  if (!isValidId(id) || !isCanonicalStart(start)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ error: 'Invalid recording chunk parameters' });
  }

  const chunkLen = start === 0 ? HEAD_CHUNK_SIZE : BODY_CHUNK_SIZE;
  const requestedEnd = start + chunkLen - 1;
  const upstreamUrl = `${UPSTREAM}/api/recordings/${encodeURIComponent(id)}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55_000);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        Range: `bytes=${start}-${requestedEnd}`,
      },
      signal: controller.signal,
    });

    if (upstream.status === 416) {
      res.setHeader('Cache-Control', 'no-store');
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);
      return res.status(416).end();
    }

    if (!upstream.ok) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(upstream.status).json({ error: 'Upstream recording unavailable' });
    }

    const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
    if (contentType.startsWith('text/') || contentType.includes('json')) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({ error: 'Invalid upstream audio content type' });
    }

    const fullBuf = Buffer.from(await upstream.arrayBuffer());
    const contentRange = upstream.headers.get('content-range') || '';
    let actualStart = start;
    let totalBytes = 0;
    let outBuf = fullBuf;

    const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRange.trim());
    if (upstream.status === 206 && match) {
      const rangeStart = Number(match[1]);
      const rangeEnd = Number(match[2]);
      totalBytes = match[3] === '*' ? rangeEnd + 1 : Number(match[3]);
      if (rangeStart < start) {
        const skip = start - rangeStart;
        outBuf = fullBuf.subarray(skip, skip + chunkLen);
      } else if (outBuf.byteLength > chunkLen) {
        outBuf = outBuf.subarray(0, chunkLen);
      }
      actualStart = Math.max(start, rangeStart);
    } else {
      // Upstream returned 200 OK (e.g. tiny file or Range ignored).
      totalBytes = fullBuf.byteLength;
      if (start >= totalBytes) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(416).end();
      }
      outBuf = fullBuf.subarray(start, Math.min(totalBytes, start + chunkLen));
      actualStart = start;
    }

    if (outBuf.byteLength === 0) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(416).end();
    }

    const actualEnd = actualStart + outBuf.byteLength - 1;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(outBuf.byteLength));
    res.setHeader('X-Total-Bytes', String(totalBytes));
    res.setHeader('X-Chunk-Start', String(actualStart));
    res.setHeader('X-Chunk-End', String(actualEnd));
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Bytes, X-Chunk-Start, X-Chunk-End, Content-Type');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=604800, stale-while-revalidate=2592000');
    res.setHeader('Vercel-CDN-Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
    res.setHeader('CDN-Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');

    if (req.method === 'HEAD') {
      return res.status(200).end();
    }
    return res.status(200).send(outBuf);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'Upstream recording timed out' });
  } finally {
    clearTimeout(timeout);
  }
}
