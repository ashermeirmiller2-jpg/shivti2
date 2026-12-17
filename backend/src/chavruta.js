'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const waits = [120000, 300000, 300000];
function mountChavruta(app, verify, env = process.env, now = Date.now, send = fetch) {
  const fridayGreeting = require('./good-shabbos').mountGoodShabbos(app, env, now, send);
  if (env.CHAVRUTA_ENABLED !== 'true') return fridayGreeting;
  const { CHAVRUTA_STATE_FILE: file, CHAVRUTA_BASE_URL: base, CHAVRUTA_FROM: from,
    CHAVRUTA_PARTNER: partner, CHAVRUTA_OWNER_PIN: ownerPin,
    CHAVRUTA_PARTNER_PIN: partnerPin, SIGNALWIRE_SPACE: space, SIGNALWIRE_PROJECT_ID: project,
    SIGNALWIRE_API_TOKEN: token, SIGNALWIRE_SIGNING_KEY: key } = env;
  const number = s => /^\+[1-9]\d{7,14}$/.test(s || '');
  const invalid = [];
  const pin = value => /^\d{6,12}$/.test(value || '');
  if (!path.isAbsolute(file || '')) invalid.push('CHAVRUTA_STATE_FILE');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(base || '')) invalid.push('CHAVRUTA_BASE_URL');
  if (!number(from)) invalid.push('CHAVRUTA_FROM');
  if (!number(partner) || from === partner) invalid.push('CHAVRUTA_PARTNER');
  if (!pin(ownerPin)) invalid.push('CHAVRUTA_OWNER_PIN');
  if (!pin(partnerPin) || ownerPin === partnerPin) invalid.push('CHAVRUTA_PARTNER_PIN');
  if (!/^[a-z0-9-]+\.signalwire\.com$/i.test(space || '')) invalid.push('SIGNALWIRE_SPACE');
  if (!/^[a-f0-9-]{36}$/i.test(project || '')) invalid.push('SIGNALWIRE_PROJECT_ID');
  if (!token?.trim()) invalid.push('SIGNALWIRE_API_TOKEN');
  if (!key?.trim()) invalid.push('SIGNALWIRE_SIGNING_KEY');
  if (invalid.length) {
    console.error('Chavruta disabled. Check settings: ' + invalid.join(', '));
    return fridayGreeting;
  }
  const prefix = base + '/api/chavruta/';
  let introAudio;
  try {
    introAudio = Buffer.from(fs.readFileSync(path.join(__dirname, 'chavruta-intro.mp3.b64'), 'utf8'), 'base64');
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Chavruta intro could not be loaded');
  }
  const introToken = createHmac('sha256', key).update('chavruta-intro-v1').digest('hex');
  if (introAudio?.length) {
    app.get('/api/chavruta/intro.mp3', (req, res) => {
      const presented = Buffer.from(String(req.query?.token || ''));
      const expected = Buffer.from(introToken);
      if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
        return res.sendStatus(404);
      }
      res.type('audio/mpeg').set('Cache-Control', 'private, max-age=300').send(introAudio);
    });
  }

  let state;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  function save(next) {
    const tmp = file + '.' + randomUUID();
    fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
    state = next;
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const say = s => '<Say voice="Polly.Joey" language="en-US">' + esc(s) + '</Say>';
  const gather = (route, prompt, digits, audio = '') => '<Gather action="' + esc(prefix + route) +
    '" method="POST" ' + (digits ? 'numDigits="' + digits + '"' : 'finishOnKey="#"') + '>' + audio + say(prompt) + '</Gather>';
  const callUrl = 'https://'+space+'/api/laml/2010-04-01/Accounts/'+project+'/Calls';
  const headers = {Authorization:'Basic '+Buffer.from(project+':'+token).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'};
  const timePrompt = 'Enter a time, then press pound. For eight thirty two, press eight three two, then pound. If you cannot learn today, press nine, then pound.';
  const menu = gather('owner', 'Press 1 to request a time. Press 2 to hear the answer. Press 3 to cancel.', 1);
  const sessions = new Map();
  const failures = new Map();
  function route(name, fn) {
    app.post('/api/chavruta/'+name, (req,res) => {
      if (!verify({signature:req.get('x-signalwire-signature') || req.get('x-twilio-signature'),
        signingKey:key, url:base+req.originalUrl, params:req.body || {}})) return res.sendStatus(403);
      const out = fn(req.body || {},req.query || {});
      if (out === null) return res.sendStatus(204);
      res.type('text/xml').send('<Response>'+out+'<Hangup/></Response>');
    });
  }
  const active = () => state?.status === 'pending';
  route('pin', b => {
    if (!b.CallSid) return say('Access denied.');
    const entered = Buffer.from(String(b.Digits || ''));
    const matches = pin => {
      const expected = Buffer.from(pin);
      return entered.length === expected.length && timingSafeEqual(entered, expected);
    };
    const role = matches(ownerPin) ? 'owner' : matches(partnerPin) ? 'partner' : null;
    const count = failures.get('shared');
    if (count?.until > now() && count.n >= 8) return say('Try again in fifteen minutes.');
    if (!role) {
      failures.set('shared',{n:(count?.until > now() ? count.n : 0)+1,until:count?.until > now() ? count.until : now()+900000});
      if ((failures.get('shared')?.n || 0) >= 8) return say('Too many incorrect attempts. Please try again in fifteen minutes.');
      return gather('pin', 'That PIN did not match. Try again, then press pound.');
    }
    const session = { role, from:b.From, expires:now()+300000 };
    sessions.set(b.CallSid,session);
    return role === 'owner' ? menu : active() ? (session.id=state.id,gather('response',timePrompt)) : say('No pending request.');
  });
  function session(b, role) {
    const s = sessions.get(b.CallSid);
    return s?.role === role && s.from === b.From && s.expires > now() ? s : null;
  }
  route('owner', b => {
    if (!session(b,'owner')) return say('Please call back and press star at the main menu, then enter your PIN followed by pound.');
    if (b.Digits === '1') {
      if (active()) return say('A request is still running.')+menu;
      if (state?.status === 'uncertain' && state.claimedAt + 180000 > now()) {
        return say('The last call may still be finishing. Please try again shortly.')+menu;
      }
      save({id:randomUUID(),status:'pending',attempt:0,due:now()});
      return say('Request started.')+menu;
    }
    if (b.Digits === '3' && (active() || state?.status === 'uncertain')) { save({...state,status:'cancelled',due:null}); return say('Cancelled.')+menu; }
    if (b.Digits === '2') return say(!state ? 'No request yet.' : state.answer || ({
      pending:'No answer yet. Attempts made: '+state.attempt+'.',cancelled:'Request cancelled.',
      exhausted:'No response after four attempts.',uncertain:'Call delivery could not be verified. This request has closed.',
      answered:'Your partner picked up without selecting a time.'
    }[state.status]))+menu;
    return menu;
  });
  function matching(q) { return active() && q.id === state.id && q.attempt === String(state.attempt); }
  const action = () => 'response?id='+state.id+'&attempt='+state.attempt;
  route('answer', (b,q) => {
    if (!matching(q)) return say('This request is no longer active.');
    if (!introAudio?.length) return gather(action(),'Hey Moey! This is Aharon Bakhshi. What time works for you? '+timePrompt);
    const play = '<Play>'+esc(prefix+'intro.mp3?token='+introToken)+'</Play>';
    return gather(action(),timePrompt,undefined,play);
  });
  route('voicemail', (_b,q) => matching(q) && state.machine
    ? say('Hey Moey! This is Aharon Bakhshi calling to find a time to learn. Please call '+from.slice(1).split('').join(' ')+' and enter your PIN.') : '');
  route('amd', (b,q) => {
    if (!matching(q) || state.due !== null || state.machine ||
        !String(b.AnsweredBy || '').startsWith('machine_end_') ||
        !/^[a-zA-Z0-9-]{16,64}$/.test(b.CallSid || '')) return null;
    save({...state,machine:true});
    send(callUrl+'/'+b.CallSid,{
      method:'POST',headers,signal:AbortSignal.timeout(12000),
      body:new URLSearchParams({Url:prefix+'voicemail?id='+q.id+'&attempt='+q.attempt,Method:'POST'})
    }).then(result => { if (!result.ok) console.error('Chavruta voicemail redirect rejected'); })
      .catch(() => console.error('Chavruta voicemail redirect failed'));
    return null;
  });
  route('response',(b,q) => {
    if (!matching(q) && !(active() && session(b,'partner')?.id === state.id)) return say('This request is no longer active.');
    const digits = String(b.Digits || '');
    const match = /^(1[0-2]|[1-9])([0-5][0-9])$/.exec(digits);
    if (!match && digits !== '9') {
      return gather(matching(q) ? action() : 'response', 'Please enter a valid time. '+timePrompt);
    }
    const answer = match ? 'Your partner suggested '+match[1]+':'+match[2]+'.' : 'Your partner cannot learn today.';
    save({...state,status:'complete',answer,due:null});
    return say(answer.replace('Your partner suggested ', 'You suggested ').replace('Your partner cannot', 'You cannot')+' Your response was saved.');
  });
  route('status',(b,q) => {
    if (!matching(q) || state.due !== null) return null;
    const missed = ['no-answer','busy','completed'].includes(b.CallStatus);
    if (missed && state.attempt <= waits.length) save({...state,due:now()+waits[state.attempt-1]});
    else if (missed) save({...state,status:'exhausted'});
    else if (['failed','canceled'].includes(b.CallStatus)) save({...state,status:'uncertain'});
    return null;
  });
  let running = false;
  async function tick() {
    for (const [id,s] of sessions) if (s.expires <= now()) sessions.delete(id);
    if (running || !active()) return;
    if (state.due === null && state.claimedAt + 180000 <= now()) save({...state,status:'uncertain'});
    if (!active() || state.due === null || state.due > now()) return;
    running = true;
    try {
      const claim = {...state,attempt:state.attempt+1,due:null,claimedAt:now(),machine:false};
      save(claim);
      const q = '?id='+claim.id+'&attempt='+claim.attempt;
      try {
        const result = await send(callUrl, {
          method:'POST',signal:AbortSignal.timeout(12000),
          headers,
          body:new URLSearchParams({From:from,To:partner,Url:prefix+'answer'+q,StatusCallback:prefix+'status'+q,
            StatusCallbackEvent:'completed',AsyncAmd:'true',AsyncAmdStatusCallback:prefix+'amd'+q,MachineDetection:'DetectMessageEnd',MachineDetectionTimeout:'45',MachineDetectionSilenceTimeout:'2500',
            MachineDetectionSpeechEndThreshold:'800',Timeout:'45'})
        });
        if (!result.ok) throw Error('Provider rejected call');
      } catch {
        if (state.id === claim.id && active() && state.due === null) save({...state,status:'uncertain'});
      }
    } finally { running = false; }
  }
  return {pinPrompt: () => '<Response>'+gather('pin','Enter your PIN, then press pound.')+'<Hangup/></Response>',tick,start() { fridayGreeting?.start(); setInterval(() => tick().catch(() => console.error('Chavruta worker failed')),1000).unref(); }};
}
module.exports = { mountChavruta };
