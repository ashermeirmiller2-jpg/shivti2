const assert = require('node:assert/strict');
const { createHotlineMenu } = require('./hotline-menu');
const { normalizeCatalog, decodeToken } = require('./hotline');
(async () => {
  const secret = 'directory-menu-test';
  const recording = {id:'shiur',title:'Second shiur',rabbiId:'feldstein',rabbiName:'Rabbi Y Feldstein',streamUrl:'/audio',
    folderPath:[{id:'feldstein',name:'Rabbi Y Feldstein'},{id:'year',name:'5786'},{id:'leaf',name:'Iyun'}]};
  const catalog = normalizeCatalog({recordings:[recording],featured:[recording]});
  const targets = {'9335':{kind:'rabbi',id:'feldstein'},'93351':{kind:'folder',id:'year',rabbiId:'feldstein'},'9335112':{kind:'recording',id:'shiur'}};
  const menu = createHotlineMenu({secret:()=>secret,actionUrl:()=> 'https://example.com/gather',audioBaseUrl:()=> 'https://example.com',
    getCatalog:async()=>catalog,resolveHotlineId:code=>targets[code]});
  const state = xml => new URL(xml.match(/<Gather[^>]+action="([^"]+)"/)[1]).searchParams.get('state');
  const step = (xml,digit) => menu.respond({token:state(xml),callId:'call',digit});
  const main = menu.voice('call');
  assert.match(main,/numDigits="64" timeout="3"/);
  assert.match(main,/finishOnKey="#"/);
  const play = await step(main,'9335112');
  const decoded = decodeToken(state(play),secret);
  assert.equal(decoded.recordingId,'shiur');
  assert.equal(decoded.mode,'playing');
  assert.equal(decodeToken(state(await step(main,'9335112#')),secret).recordingId,'shiur');
  assert.equal(decodeToken(state(await step(main,'9335')),secret).list.id,'feldstein');
  assert.equal(decodeToken(state(await step(main,'93351')),secret).list.folderId,'year');
  const search = await step(main,'2');
  assert.match(search,/numDigits="64" timeout="3"/);
  assert.equal(decodeToken(state(await step(search,'9335112')),secret).recordingId,'shiur');
  assert.equal(decodeToken(state(await step(play,'*')),secret).mode,'main');
  console.log('Full direct IDs, speaker and folder lookup, pound submission, and three-second Gather passed.');
})().catch(error=>{console.error(error);process.exitCode=1});
