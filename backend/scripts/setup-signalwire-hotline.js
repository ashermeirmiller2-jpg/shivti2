'use strict';

const { stdin, stdout } = require('node:process');
const readline = require('node:readline/promises');
const { RestClient } = require('@signalwire/compatibility-api');

const spaceUrl = String(process.env.SIGNALWIRE_SPACE_URL || 'https://shivti.signalwire.com').replace(/\/+$/, '');
const phoneNumber = String(process.env.SIGNALWIRE_PHONE_NUMBER || '+12097744884').trim();
const webhookUrl = String(
  process.env.SIGNALWIRE_PRIMARY_REQUEST_URL
    || 'https://darchei-torah.onrender.com/api/hotline/voice',
).trim();
const yes = process.argv.includes('--yes');

if (!/^https:\/\//i.test(spaceUrl) || !/^https:\/\//i.test(webhookUrl)) {
  throw new Error('SIGNALWIRE_SPACE_URL and SIGNALWIRE_PRIMARY_REQUEST_URL must use HTTPS.');
}

function hiddenQuestion(prompt) {
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error('Missing credentials and no interactive terminal is available. Set them in the local shell.');
  }
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (chunk) => {
      for (const character of String(chunk)) {
        if (character === '\u0003') {
          cleanup();
          reject(new Error('Credential entry cancelled.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value.trim());
          return;
        }
        if (character === '\u007f') {
          value = value.slice(0, -1);
        } else {
          value += character;
        }
      }
    };
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
  });
}

async function credentials() {
  const projectId = String(process.env.SIGNALWIRE_PROJECT_ID || '').trim()
    || await hiddenQuestion('SignalWire Project ID: ');
  const apiToken = String(process.env.SIGNALWIRE_API_TOKEN || '').trim()
    || await hiddenQuestion('SignalWire API token: ');
  if (!projectId || !apiToken) throw new Error('Both SignalWire credentials are required.');
  return { projectId, apiToken };
}

function authHeaders({ projectId, apiToken }) {
  return {
    Authorization: `Basic ${Buffer.from(`${projectId}:${apiToken}`, 'utf8').toString('base64')}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

async function request(path, credentialsValue, options = {}) {
  const response = await fetch(`${spaceUrl}${path}`, {
    ...options,
    headers: {
      ...authHeaders(credentialsValue),
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { message: text.slice(0, 500) };
  }
  if (!response.ok) {
    const detail = body?.errors?.map((error) => error.message || error.detail).filter(Boolean).join('; ');
    throw new Error(`SignalWire ${response.status}: ${detail || body?.message || 'request failed'}`);
  }
  return body;
}

async function confirm(message) {
  if (yes) return true;
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const answer = await rl.question(`${message} Type "yes" to continue: `);
    return answer.trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}

function findNumber(body) {
  const numbers = Array.isArray(body) ? body : body?.data || body?.phone_numbers || [];
  return numbers.find((entry) => entry?.number === phoneNumber);
}

function resourceConfig(body) {
  return body?.cxml_webhook || body;
}

async function configureStatusCallback({ projectId, apiToken }) {
  const statusUrl = new URL('/api/hotline/status', webhookUrl).toString();
  const client = RestClient(projectId, apiToken, { signalwireSpaceUrl: new URL(spaceUrl).host });
  const numbers = await client.incomingPhoneNumbers.list({ phoneNumber, limit: 2 });
  const number = numbers.find((entry) => entry.phoneNumber === phoneNumber);
  if (!number) throw new Error('The hotline number was not found in the Compatibility API.');
  if (number.statusCallback && number.statusCallback !== statusUrl) {
    throw new Error('The number already uses a different status callback. Review its configuration before replacing it.');
  }
  if (number.statusCallback === statusUrl && number.statusCallbackMethod === 'POST') {
    console.log('The hotline status callback is already configured.');
    return;
  }
  if (!(await confirm(`Set the completed-call webhook for ${phoneNumber} to ${statusUrl}?`))) return;
  const resource = client.incomingPhoneNumbers(number.sid);
  await resource.update({ statusCallback: statusUrl, statusCallbackMethod: 'POST' });
  const verified = await resource.fetch();
  if (verified.statusCallback !== statusUrl || verified.statusCallbackMethod !== 'POST') {
    throw new Error('The status callback update could not be verified.');
  }
  console.log(`Verified hotline status callback: ${statusUrl}`);
}

async function main() {
  const credentialsValue = await credentials();
  if (process.argv.includes('--configure-status')) return configureStatusCallback(credentialsValue);
  const numbers = await request('/api/relay/rest/phone_numbers', credentialsValue);
  const number = findNumber(numbers);
  if (!number?.id) {
    throw new Error(`Could not find ${phoneNumber} in this SignalWire space; no changes were made.`);
  }

  console.log(`Found existing phone number ${phoneNumber}.`);
  if (!(await confirm('Create a new cXML Webhook resource?'))) {
    console.log('Cancelled before resource creation; no changes were made.');
    return;
  }

  const webhookResources = await request('/api/fabric/resources/cxml_webhooks', credentialsValue);
  const resources = Array.isArray(webhookResources)
    ? webhookResources
    : webhookResources?.data || webhookResources?.resources || [];
  const existing = resources
    .map(resourceConfig)
    .find((resource) => (
      resource?.primary_request_url === webhookUrl
      && resource?.primary_request_method === 'POST'
    ));
  let resourceId = String(existing?.id || '').trim();
  if (resourceId) {
    console.log(`Using existing matching cXML Webhook resource ${resourceId}.`);
  } else {
    const created = await request('/api/fabric/resources/cxml_webhooks', credentialsValue, {
      method: 'POST',
      body: JSON.stringify({
        primary_request_url: webhookUrl,
        primary_request_method: 'POST',
        script_type: 'calling',
        used_for: 'calling',
      }),
    });
    resourceId = String(created?.id || created?.cxml_webhook?.id || '').trim();
  }
  if (!resourceId) {
    throw new Error('SignalWire created a response without a resource ID; assignment was not attempted.');
  }
  if (!existing) console.log(`Created cXML Webhook resource ${resourceId}.`);

  const resource = await request(`/api/fabric/resources/${encodeURIComponent(resourceId)}`, credentialsValue);
  const config = resourceConfig(resource);
  if (config?.primary_request_url !== webhookUrl || config?.primary_request_method !== 'POST') {
    throw new Error('Created resource did not verify with the expected HTTPS POST webhook; assignment was not attempted.');
  }

  if (!(await confirm(`Assign resource ${resourceId} to ${phoneNumber}?`))) {
    console.log('Cancelled before phone assignment. The new resource remains unassigned.');
    return;
  }

  await request(`/api/fabric/resources/${encodeURIComponent(resourceId)}/phone_routes`, credentialsValue, {
    method: 'POST',
    body: JSON.stringify({
      phone_route_id: number.id,
      handler: 'calling',
    }),
  });

  const verifiedNumber = await request(`/api/relay/rest/phone_numbers/${encodeURIComponent(number.id)}`, credentialsValue);
  if (
    verifiedNumber?.calling_handler_resource_id !== resourceId
  ) {
    throw new Error('Phone assignment response did not verify the expected cXML resource ID.');
  }

  console.log(`Verified ${phoneNumber} is assigned for calling.`);
  console.log(`Verified webhook URL: ${webhookUrl}`);
  console.log('SignalWire setup completed. Keep HOTLINE_ENABLED=false until Render variables and an incoming call are tested.');
}

main().catch((error) => {
  console.error(`SignalWire setup failed: ${error.message}`);
  process.exitCode = 1;
});
