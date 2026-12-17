const productionApiUrl = 'https://darchei-torah.onrender.com';

export const apiBaseUrl = (process.env.EXPO_PUBLIC_API_URL || productionApiUrl).replace(/\/$/, '');

function isVercelWebHost() {
  if (process.env.EXPO_PUBLIC_API_URL) return false;
  if (typeof window === 'undefined' || !window.location?.hostname) return false;
  const host = window.location.hostname;
  return host.endsWith('.vercel.app') || host === 'shivtitorah.com' || host === 'www.shivtitorah.com';
}

function shouldUseSameOriginProxy(path: string) {
  if (!isVercelWebHost()) return false;
  // Admin endpoints talk directly to the origin backend.
  if (path.startsWith('/api/admin')) return false;
  if (/^\/api\/recordings\/[^/]+(?:\/download)?(?:\?|$)/.test(path) && !path.startsWith('/api/recordings/folder/')) return false;
  return path.startsWith('/api/');
}

export const apiUrl = (path: string) => {
  if (/^https?:\/\//i.test(path)) return path;
  if (isVercelWebHost()) {
    const streamMatch = /^\/api\/recordings\/([^/?]+)$/.exec(path);
    if (streamMatch && streamMatch[1] !== 'folder') {
      return `/api/stream?id=${encodeURIComponent(decodeURIComponent(streamMatch[1]))}`;
    }
  }
  if (shouldUseSameOriginProxy(path)) return path;
  return `${apiBaseUrl}${path}`;
};