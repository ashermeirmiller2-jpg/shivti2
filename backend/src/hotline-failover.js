'use strict';

const primary = 'https://darchei-torah.onrender.com/api/hotline/voice';
const fallback = 'https://darchei-torah-1.onrender.com/shivti-hotline-fallback.xml';
const defaultHotlineNumber = '+12097744884';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function configureHotlineFailover(env = process.env, send = fetch) {
  // This migration applies only to the Shivti production route.
  if (env.SIGNALWIRE_VOICE_WEBHOOK_URL !== primary) return 'skipped';
  const project = env.SIGNALWIRE_PROJECT_ID?.trim();
  const token = env.SIGNALWIRE_API_TOKEN?.trim();
  const space = env.SIGNALWIRE_SPACE?.trim() || 'shivti.signalwire.com';
  const phone = env.SIGNALWIRE_PHONE_NUMBER?.trim() || defaultHotlineNumber;
  if (!project || !token) throw new Error('SignalWire management credentials are unavailable');
  if (!/^[a-z0-9-]+\.signalwire\.com$/i.test(space) || phone !== defaultHotlineNumber) {
    throw new Error('Unexpected Shivti routing configuration');
  }

  async function request(route, options = {}) {
    const response = await send(`https://${space}${route}`, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(7000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${project}:${token}`).toString('base64')}`,
        Accept: 'application/json', 'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      const operation = options.method || 'GET';
      if (response.status !== 422) {
        await response.body?.cancel().catch(() => {});
        throw new Error(`SignalWire routing ${operation} returned HTTP ${response.status}`);
      }
      const body = await response.json().catch(() => null);
      const errors = Array.isArray(body?.errors) ? body.errors : [];
      const detail = errors.map(error => error.detail || error.message || error.title).filter(Boolean).join(' ')
        || (typeof body?.message === 'string' ? body.message : '');
      const safeDetail = detail.replaceAll(token, '[redacted]').replaceAll(project, '[redacted]').replace(/[\r\n]/g, ' ').slice(0, 220);
      throw new Error(`SignalWire routing ${operation} returned HTTP 422${safeDetail ? ': ' + safeDetail : ''}`);
    }
    return response.status === 204 ? null : response.json();
  }

  const numbers = await request('/api/relay/rest/phone_numbers');
  const list = Array.isArray(numbers) ? numbers : numbers?.data || numbers?.phone_numbers || [];
  const number = list.find(entry => entry.number === phone);
  if (!uuid.test(number?.id || '')) throw new Error('The Shivti number was not found in this SignalWire project');
  const assignment = await request(`/api/relay/rest/phone_numbers/${number.id}`);
  const resourceId = assignment?.calling_handler_resource_id;
  if (!uuid.test(resourceId || '')) throw new Error('The hotline number has no matching cXML handler');
  const route = `/api/fabric/resources/cxml_webhooks/${resourceId}`;
  const readConfig = async () => {
    const resource = await request(route);
    const config = resource?.cxml_webhook || resource;
    if (config?.primary_request_url !== primary || config?.primary_request_method !== 'POST') {
      throw new Error('The assigned handler does not use the expected Shivti webhook');
    }
    return config;
  };

  const config = await readConfig();
  if (config.fallback_request_url && config.fallback_request_url !== fallback) {
    throw new Error('A different fallback is already configured');
  }
  if (config.fallback_request_url === fallback && config.fallback_request_method === 'GET') return 'verified';

  // Never point the carrier at a site that is still building or returning an HTML error page.
  const response = await send(fallback, { redirect: 'error', signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!response) return 'waiting';
  if (!response.ok || !/(?:^|[+/])xml(?:;|$)/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel().catch(() => {});
    return 'waiting';
  }
  const xml = await response.text().catch(() => '');
  if (!xml.includes('<Response>') || !xml.includes(`<Redirect method="POST">${primary}?reconnect=1</Redirect>`)) {
    return 'waiting';
  }
  await request(route, {
    method: 'PATCH',
    // Preserve the known live route explicitly. Older versions of the Fabric API
    // validate the primary request fields even when only the fallback changes.
    body: JSON.stringify({
      name: config.name && config.name.length <= 50 ? config.name : 'Shivti Torah Hotline',
      primary_request_url: config.primary_request_url,
      primary_request_method: config.primary_request_method,
      script_type: config.script_type || config.used_for || 'calling',
      fallback_request_url: fallback,
      fallback_request_method: 'GET',
    }),
  });
  const verified = await readConfig();
  if (verified.fallback_request_url !== fallback || verified.fallback_request_method !== 'GET') {
    throw new Error('SignalWire did not save the fallback settings');
  }
  return 'configured and verified';
}

function startHotlineFailoverSetup() {
  let attempts = 0;
  const attempt = async () => {
    try {
      const result = await configureHotlineFailover();
      if (result === 'waiting' && ++attempts < 15) {
        setTimeout(attempt, 30_000).unref();
      } else if (result !== 'skipped') {
        console.info('Shivti hotline fallback:', result);
      }
    } catch (error) {
      console.error('Shivti hotline fallback setup:', error.message);
    }
  };
  setTimeout(attempt, 5000).unref();
}

module.exports = { configureHotlineFailover, startHotlineFailoverSetup };
