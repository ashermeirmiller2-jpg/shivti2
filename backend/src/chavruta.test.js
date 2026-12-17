'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {mountChavruta} = require('./chavruta');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'chavruta-'));
  try {
    let clock=1000, routes, calls=[];
    const env={CHAVRUTA_ENABLED:'true',CHAVRUTA_STATE_FILE:path.join(dir,'state.json'),
      CHAVRUTA_BASE_URL:'https://example.com',CHAVRUTA_FROM:'+12125550100',CHAVRUTA_OWNER:'+12125550101',
      CHAVRUTA_PARTNER:'+12125550102',CHAVRUTA_OWNER_PIN:'123456',CHAVRUTA_PARTNER_PIN:'345678',
      CHAVRUTA_TIMES:'7:30 PM,8:00 PM,8:30 PM',SIGNALWIRE_SPACE:'test.signalwire.com',
      SIGNALWIRE_PROJECT_ID:'11111111-1111-1111-1111-111111111111',SIGNALWIRE_API_TOKEN:'test',SIGNALWIRE_SIGNING_KEY:'test'};
    const mount=()=>{routes={};return mountChavruta({get(){},post(p,h){routes[p.split('/').pop()]=h}},x=>x.signature==='valid',
      env,()=>clock,async (_,opts)=>{if (!opts.body.has('Method')) calls.push(Object.fromEntries(opts.body));return {ok:true}})};
    const invoke=(route, body={}, query={}, signature='valid')=>{
      let result;
      const res={sendStatus(x){result=x},type(){return this},send(x){result=x}};
      routes[route]({body,query,originalUrl:'/api/chavruta/'+route,get:()=>signature},res);
      return result;
    };
    const owner={From:'+12125550188',CallSid:'owner'};
    const login=()=>invoke('pin',{...owner,Digits:env.CHAVRUTA_OWNER_PIN});
    const start=()=>invoke('owner',{...owner,Digits:'1'});
    const read=()=>invoke('owner',{...owner,Digits:'2'});
    const query=()=>Object.fromEntries(new URL(calls.at(-1).Url).searchParams);
    let worker=mount();
    assert.equal(invoke('pin',{}, {}, 'invalid'),403);
    assert.match(start(),/enter your PIN/);
    assert.match(worker.pinPrompt(), /Enter your PIN/);
    login(); assert.match(invoke('owner',{...owner,CallSid:'different',Digits:'1'}),/PIN/);
    assert.match(start(),/Request started/); start();
    await worker.tick();
    assert.equal(calls.length,1);
    assert.equal(calls[0].MachineDetection,'DetectMessageEnd');
    for (const [i,delay] of [120000,300000,300000].entries()) {
      if (i===0) {
        assert.match(invoke('answer',{},query()),/<Play>.*intro\.mp3/);
        invoke('amd',{AnsweredBy:'machine_end_beep',CallSid:'test-call-123456789'},query());
        assert.match(invoke('voicemail',{},query()),/Aharon Bakhshi/);
        invoke('status',{CallStatus:'completed'},query());
      } else if (i === 1) {
        invoke('answer',{},query());
        invoke('status',{CallStatus:'completed'},query());
      } else invoke('status',{CallStatus:'no-answer'},query());
      worker=mount();
      clock+=delay-1; await worker.tick(); assert.equal(calls.length,i+1);
      clock++; await worker.tick(); assert.equal(calls.length,i+2);
    }
    invoke('status',{CallStatus:'no-answer'},query());
    clock+=600000; await worker.tick(); assert.equal(calls.length,4);
    login(); assert.match(read(),/No response after four/);
    start(); await worker.tick();
    invoke('status',{CallStatus:'no-answer'},query());
    const partner={From:env.CHAVRUTA_PARTNER,CallSid:'partner'};
    invoke('pin',{...partner,Digits:env.CHAVRUTA_PARTNER_PIN});
    assert.match(invoke('response',{...partner,Digits:'862'}),/valid time/);
    assert.match(invoke('response',{...partner,Digits:'832'}),/8:32/);
    assert.match(read(),/suggested 8:32\./);
    invoke('status',{CallStatus:'completed'},query());
    clock+=600000; await worker.tick(); assert.equal(calls.length,5);
    login();
    assert.match(start(),/Request started/);
    await worker.tick();
    invoke('status',{CallStatus:'failed'},query());
    assert.match(read(),/request has closed/);
    assert.match(start(),/still be finishing/);
    clock+=180000;
    login();
    assert.match(start(),/Request started/);
    console.log('Chavruta tests passed');
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
