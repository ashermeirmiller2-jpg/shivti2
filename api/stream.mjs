const UPSTREAM = 'https://darchei-torah.onrender.com';
const PRODUCTION_ORIGIN = 'https://shivti.vercel.app';
const HEAD_CHUNK_SIZE = 393216; // 384 KB
const BODY_CHUNK_SIZE = 1572864; // 1.5 MB

export const config = {
  runtime: 'edge',
};

function isValidId(id) {
  return typeof id === 'string' && /^[-A-Za-z0-9_:]{1,180}$/.test(id);
}

function canonicalChunkStart(byteOffset) {
  if (byteOffset < HEAD_CHUNK_SIZE) return 0;
  return HEAD_CHUNK_SIZE + Math.floor((byteOffset - HEAD_CHUNK_SIZE) / BODY_CHUNK_SIZE) * BODY_CHUNK_SIZE;
}

async function fetchChunk(origin, id, start, cookie) {
  const chunkUrl = `${origin}/api/audio-chunk?id=${encodeURIComponent(id)}&start=${start}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const headers = cookie ? { cookie } : undefined;
    let res = await fetch(chunkUrl, { headers, signal: controller.signal });
    // If preview SSO blocked internal fetch on preview origin, fall back to production CDN alias.
    if ((res.status === 401 || res.status === 403) && origin !== PRODUCTION_ORIGIN) {
      res = await fetch(`${PRODUCTION_ORIGIN}/api/audio-chunk?id=${encodeURIComponent(id)}&start=${start}`, {
        signal: controller.signal,
      });
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, Content-Type',
      },
    });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405 });
  }

  const url = new URL(req.url);
  const id = url.searchParams.get('id') || '';
  if (!isValidId(id)) {
    return new Response('Invalid recording ID', { status: 400 });
  }

  const upstreamUrl = `${UPSTREAM}/api/recordings/${encodeURIComponent(id)}`;
  const rangeHeader = req.headers.get('range');
  let reqStart = 0;
  let reqEnd = null;
  let hasExplicitRange = false;

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) {
      // Suffix or multi-range: forward directly to upstream.
      return Response.redirect(upstreamUrl, 307);
    }
    hasExplicitRange = true;
    reqStart = Number(match[1]);
    reqEnd = match[2] !== '' ? Number(match[2]) : null;
    if (!Number.isFinite(reqStart) || reqStart < 0 || (reqEnd !== null && (!Number.isFinite(reqEnd) || reqEnd < reqStart))) {
      return new Response('Invalid Range', { status: 416 });
    }
  }

  const chunkStart = canonicalChunkStart(reqStart);
  const cookie = req.headers.get('cookie') || '';
  let chunkRes;
  try {
    chunkRes = await fetchChunk(url.origin, id, chunkStart, cookie);
  } catch {
    return Response.redirect(upstreamUrl, 307);
  }

  if (!chunkRes || !chunkRes.ok) {
    if (chunkRes?.status === 416) {
      const cr = chunkRes.headers.get('content-range');
      return new Response(null, { status: 416, headers: cr ? { 'Content-Range': cr } : undefined });
    }
    return Response.redirect(upstreamUrl, 307);
  }

  const contentType = chunkRes.headers.get('content-type') || 'audio/mpeg';
  const totalBytes = Number(chunkRes.headers.get('x-total-bytes') || '0');
  const actualStart = Number(chunkRes.headers.get('x-chunk-start') ?? chunkStart);

  const noStoreHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'CDN-Cache-Control': 'no-store',
    'Vercel-CDN-Cache-Control': 'no-store',
  };

  if (req.method === 'HEAD') {
    await chunkRes.body?.cancel?.();
    const headers = new Headers({
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      ...noStoreHeaders,
    });
    if (totalBytes > 0) headers.set('Content-Length', String(totalBytes));
    return new Response(null, { status: 200, headers });
  }

  const buf = new Uint8Array(await chunkRes.arrayBuffer());
  const chunkLen = buf.byteLength;
  const resolvedTotal = totalBytes > 0 ? totalBytes : actualStart + chunkLen;

  if (reqStart >= resolvedTotal) {
    return new Response(null, {
      status: 416,
      headers: {
        'Content-Range': `bytes */${resolvedTotal}`,
        ...noStoreHeaders,
      },
    });
  }

  const offsetInChunk = Math.max(0, reqStart - actualStart);
  if (offsetInChunk >= chunkLen) {
    return Response.redirect(upstreamUrl, 307);
  }

  const maxAvailEnd = actualStart + chunkLen - 1;
  const boundedEnd = reqEnd !== null ? Math.min(maxAvailEnd, reqEnd, resolvedTotal - 1) : Math.min(maxAvailEnd, resolvedTotal - 1);
  const sliceLen = boundedEnd - reqStart + 1;
  if (sliceLen <= 0) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${resolvedTotal}`, ...noStoreHeaders },
    });
  }

  const outSlice = buf.subarray(offsetInChunk, offsetInChunk + sliceLen);

  // If browser requested a specific range (almost all HTML5 <audio> calls), return a fast 206 chunk.
  if (hasExplicitRange) {
    return new Response(outSlice, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${reqStart}-${boundedEnd}/${resolvedTotal}`,
        'Content-Length': String(outSlice.byteLength),
        ...noStoreHeaders,
      },
    });
  }

  // No Range header on GET: return 200 OK streaming initial chunk immediately, then pipe remainder from origin.
  if (boundedEnd + 1 >= resolvedTotal) {
    return new Response(outSlice, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(outSlice.byteLength),
        ...noStoreHeaders,
      },
    });
  }

  const nextOffset = boundedEnd + 1;
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(outSlice);
      try {
        const tailRes = await fetch(upstreamUrl, {
          headers: { Range: `bytes=${nextOffset}-` },
        });
        if (!tailRes.ok || !tailRes.body) {
          controller.close();
          return;
        }
        const reader = tailRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) controller.enqueue(value);
        }
      } catch {
        // Ignore downstream close or tail errors after initial chunk delivery.
      } finally {
        try {
          controller.close();
        } catch {
          // Ignore double close.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(resolvedTotal),
      ...noStoreHeaders,
    },
  });
}
