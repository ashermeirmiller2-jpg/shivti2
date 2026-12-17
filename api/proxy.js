const UPSTREAM = (process.env.EXPO_PUBLIC_API_URL || 'https://darchei-torah.onrender.com').replace(/\/$/, '');

module.exports = async function handler(req, res) {
  const rawUrl = req.url || '/';
  // Extract target path from rewrite query (?path=/api/...) or direct req.url
  const parsed = new URL(rawUrl, 'https://shivti.vercel.app');
  const rewrittenPath = parsed.searchParams.get('path');
  let targetPath;
  if (rewrittenPath) {
    parsed.searchParams.delete('path');
    const qs = parsed.searchParams.toString();
    targetPath = `${rewrittenPath}${qs ? (rewrittenPath.includes('?') ? '&' : '?') + qs : ''}`;
  } else {
    targetPath = rawUrl;
  }

  if (!targetPath.startsWith('/api/')) {
    return res.status(400).json({ error: 'Invalid API path' });
  }

  // Never block or spam errors on pageview analytics.
  if (targetPath.startsWith('/api/analytics/pageview') && req.method === 'POST') {
    res.status(204).end();
    return;
  }

  // Redirect audio stream/download requests directly to Render so 206 byte-ranges & >4.5MB files work natively.
  if (/^\/api\/recordings\/[^/]+(?:\/download)?(?:\?|$)/.test(targetPath) && !targetPath.startsWith('/api/recordings/folder/')) {
    res.setHeader('Location', `${UPSTREAM}${targetPath}`);
    return res.status(307).end();
  }

  const upstreamUrl = `${UPSTREAM}${targetPath}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const headers = {};
    if (req.headers['accept']) headers['accept'] = req.headers['accept'];
    if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
    if (req.headers['authorization']) headers['authorization'] = req.headers['authorization'];

    const init = {
      method: req.method,
      headers,
      signal: controller.signal,
    };
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined) {
      init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }

    const upstream = await fetch(upstreamUrl, init);
    const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    res.setHeader('Content-Type', contentType);

    if (req.method === 'GET' && upstream.ok) {
      if (/\.(png|jpe?g|webp|gif|svg)/i.test(contentType) || targetPath.includes('/photo') || targetPath.includes('/image')) {
        res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      } else {
        res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=86400');
      }
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.status(upstream.status).send(buf);
  } catch {
    return res.status(502).json({ error: 'Upstream service temporarily unavailable' });
  } finally {
    clearTimeout(timeout);
  }
}
