'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHmac, timingSafeEqual } = require('node:crypto');

const easternDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const recipient = '+19296331251';
function mountGoodShabbos(app, env = process.env, now = Date.now, send = fetch) {
  if (env.GOOD_SHABBOS_ENABLED !== 'true') return;
  const { CHAVRUTA_BASE_URL: origin, CHAVRUTA_FROM: from, CHAVRUTA_STATE_FILE: stateFile,
    SIGNALWIRE_SPACE: space, SIGNALWIRE_PROJECT_ID: project,
    SIGNALWIRE_API_TOKEN: token, SIGNALWIRE_SIGNING_KEY: key } = env;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin || '') || !/^\+[1-9]\d{7,14}$/.test(from || '') ||
      !path.isAbsolute(stateFile || '') || !/^[a-z0-9-]+\.signalwire\.com$/i.test(space || '') ||
      !/^[a-f0-9-]{36}$/i.test(project || '') || !token?.trim() || !key?.trim()) {
    console.error('Good Shabbos call disabled: incomplete settings');
    return;
  }
  let audio;
  try {
    audio = Buffer.from(fs.readFileSync(path.join(__dirname, 'good-shabbos.mp3.b64'), 'utf8'), 'base64');
    if (!audio.length) throw Error('empty recording');
  } catch {
    console.error('Good Shabbos call disabled: recording unavailable');
    return;
  }
  const audioPath = '/api/good-shabbos/greeting.mp3';
  const playbackToken = createHmac('sha256', key).update('good-shabbos-audio-v1').digest('hex');
  const expected = Buffer.from(playbackToken);
  app.get(audioPath, (req, res) => {
    const supplied = Buffer.from(String(req.query?.token || ''));
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return res.sendStatus(404);
    res.type('audio/mpeg').set('Cache-Control', 'private, max-age=300').send(audio);
  });
  let dayChecked = '';
  let dueAt = NaN;
  let running = false;
  async function tick() {
    if (running) return;
    const date = easternDate.format(new Date(now()));
    if (new Date(date + 'T00:00:00Z').getUTCDay() !== 5) return;
    running = true;
    try {
      if (dayChecked !== date) {
        const response = await send('https://www.hebcal.com/zmanim?cfg=json&zip=11021&date='+date, {
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw Error('Sunset lookup failed');
        const info = await response.json();
        const sunset = info.times?.sunset;
        if (typeof sunset !== 'string' || !sunset.startsWith(date+'T') || !Number.isFinite(Date.parse(sunset))) {
          throw Error('Invalid sunset response');
        }
        dueAt = Date.parse(sunset) - 3600000;
        dayChecked = date;
      }
      // A short grace period covers a restart or timer jitter without dialing hours late.
      if (now() < dueAt || now() >= dueAt + 60000) return;
      const claim = path.join(path.dirname(stateFile), 'good-shabbos-'+date+'.sent');
      try {
        fs.writeFileSync(claim, new Date(now()).toISOString(), { mode:0o600, flag:'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') return;
        throw error;
      }
      const result = await send('https://'+space+'/api/laml/2010-04-01/Accounts/'+project+'/Calls', {
        method:'POST', signal:AbortSignal.timeout(12000),
        headers:{Authorization:'Basic '+Buffer.from(project+':'+token).toString('base64'),
          'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({From:from,To:recipient,Timeout:'40',
          Laml:'<Response><Play>'+origin+audioPath+'?token='+playbackToken+'</Play><Hangup/></Response>'}),
      });
      if (!result.ok) throw Error('SignalWire rejected call with HTTP '+result.status);
      console.info('Good Shabbos call accepted for '+date);
    } finally {
      running = false;
    }
  }
  return {tick,start() {
    const run = () => tick().catch(error => console.error('Good Shabbos timer failed:', error.message));
    run();
    setInterval(run,10000).unref();
  }};
}
module.exports = {mountGoodShabbos};
