const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { configureHotlineFailover } = require('./hotline-failover');

const primary = 'https://darchei-torah.onrender.com/api/hotline/voice';
const fallback = 'https://darchei-torah-1.onrender.com/shivti-hotline-fallback.xml';
const resourceId = '71dffa02-660e-44f8-a717-5c0469e2da6a';
const numberId = '29be9ccc-cc48-4c94-ac0f-8f67ac6164ae';
const env = { SIGNALWIRE_VOICE_WEBHOOK_URL: primary, SIGNALWIRE_PROJECT_ID: 'test', SIGNALWIRE_API_TOKEN: 'fixture' };
const xml = readFileSync(join(__dirname, '../../public/shivti-hotline-fallback.xml'), 'utf8');

function mockCarrier({ xmlBody = xml, existingFallback = null, primaryUrl = primary } = {}) {
  const updates = [];
  let config = { name: primary, primary_request_url: primaryUrl, primary_request_method: 'POST', fallback_request_url: existingFallback };
  const send = async (url, options = {}) => {
    if (url === fallback) return new Response(xmlBody, { headers: { 'Content-Type': 'application/xml' } });
    if (url.endsWith('/api/relay/rest/phone_numbers')) {
      return Response.json({ data: [{ number: '+12097744884', id: numberId }] });
    }
    if (url.endsWith('/api/relay/rest/phone_numbers/' + numberId)) return Response.json({ calling_handler_resource_id: resourceId });
    assert.equal(url, 'https://shivti.signalwire.com/api/fabric/resources/cxml_webhooks/' + resourceId);
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      updates.push(patch);
      config = { ...config, ...patch };
    }
    return Response.json({ cxml_webhook: config });
  };
  return { send, updates };
}

(async () => {
  assert.equal(await configureHotlineFailover({}, () => assert.fail('Unrelated deployments must never touch the carrier')), 'skipped');
  const live = mockCarrier();
  assert.equal(await configureHotlineFailover(env, live.send), 'configured and verified');
  assert.deepEqual(live.updates, [{ name: 'Shivti Torah Hotline', primary_request_url: primary, primary_request_method: 'POST', script_type: 'calling', fallback_request_url: fallback, fallback_request_method: 'GET' }]);
  assert.equal(await configureHotlineFailover(env, live.send), 'verified');
  assert.equal(live.updates.length, 1);
  const building = mockCarrier({ xmlBody: '<html>Building</html>' });
  assert.equal(await configureHotlineFailover(env, building.send), 'waiting');
  assert.deepEqual(building.updates, []);
  const differentRoute = mockCarrier({ primaryUrl: 'https://example.com/voice' });
  await assert.rejects(configureHotlineFailover(env, differentRoute.send), /expected Shivti webhook/);
  assert.deepEqual(differentRoute.updates, []);
  const ownerFallback = mockCarrier({ existingFallback: 'https://example.com/fallback' });
  await assert.rejects(configureHotlineFailover(env, ownerFallback.send), /different fallback/);
  assert.deepEqual(ownerFallback.updates, []);
  console.log('Hotline failover verifies the real route and published XML before updating the carrier');
})().catch(error => { console.error(error); process.exitCode = 1; });
