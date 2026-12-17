'use strict';
const {createHash}=require('node:crypto');
const idOK=id=>typeof id==='string'&&/^[-A-Za-z0-9_:]{10,180}$/.test(id);
const langOK=l=>l==='en'||l==='he';
const revOK=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const sha=b=>createHash('sha256').update(b).digest('hex');
const asBytes=value=>Buffer.from(JSON.stringify(value));
const LIMIT_BYTES=128*1024;
const ASSET_ORIGIN='https://shivtitorah.com';
function failure(status,code){return Object.assign(new Error(code),{status});}
function string(v,max){
  return typeof v==='string'&&v.length<=max&&v.trim()&& !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v) ? v : null;
}
function source(s){
  const label=string(s?.label,350);if(!label)return null;
  if(s.verified===true&&typeof s.url==='string'&&s.url.length<=2048){
    try{
      const u=new URL(s.url);
      if(u.protocol==='https:'&&['hebrewbooks.org','www.hebrewbooks.org','beta.hebrewbooks.org'].includes(u.hostname)&&!u.port&&!u.username&&!u.password)return {label,url:u.href,verified:true};
    }catch{}
  }
  return {label};
}
function stamp(id,lang,raw,unreviewed){
  const title=string(raw?.title,350);
  if(!title||!Array.isArray(raw.sections)||raw.sections.length<1||raw.sections.length>150)throw failure(404,'Written Shiur not available');
  const sections=raw.sections.map(s=>{
    if(!Array.isArray(s?.paragraphs)||!s.paragraphs.length||s.paragraphs.length>2000)throw failure(400,'Invalid Written Shiur');
    const paragraphs=s.paragraphs.map(p=>{
      const v=string(p,12000);if(!v)throw failure(400,'Invalid paragraph');return v;
    });
    const heading=string(s.heading,200);
    return {...(heading?{heading}:{}),paragraphs};
  });
  if(!sections.some(s=>s.paragraphs.length))throw failure(400,'Written Shiur is empty');
  const edition={title,sections,sources:unreviewed?[]:(Array.isArray(raw.sources)?raw.sources.slice(0,100).map(source).filter(Boolean):[])};
  if(lang==='he'&&raw.seferStyle===true)edition.seferStyle=true;
  const record={schema:1,recordingId:id,lang,unreviewed:Boolean(unreviewed),edition};
  const bytes=asBytes(record);
  if(bytes.length>LIMIT_BYTES)throw failure(413,'Written Shiur is too long');
  return {...record,revision:sha(bytes)};
}
function fromPacket(id,lang,packet){
  if(packet?.recordingId!==id||packet.version!==2||!Array.isArray(packet.paragraphs)||!packet.paragraphs.length)throw failure(404,'Written Shiur not available');
  if(packet.status==='ready'&&packet.reviewed===true&&packet.written?.[lang]?.reviewed===true)
    return stamp(id,lang,packet.written[lang],false);
  if(packet.status==='draft'&&packet.reviewed===false&&packet.writtenDraft?.[lang]?.reviewed===false)
    return stamp(id,lang,packet.writtenDraft[lang],true);
  throw failure(404,'Written Shiur not available');
}
async function fetchSeed(id,fetchImpl=globalThis.fetch){
  if(!idOK(id))throw failure(400,'Invalid recording');
  const url=ASSET_ORIGIN+'/shivti-transcripts/'+encodeURIComponent(id)+'.json';
  const r=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}});
  if(r.status===404|| (r.ok&&!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))) throw failure(404,'Written Shiur not available');
  if(!r.ok||!r.body)throw failure(503,'Could not load Written Shiur');
  const chunks=[];let n=0;
  for await(const chunk of r.body){
    n+=chunk.length;if(n>1024*1024)throw failure(503,'Written Shiur is unavailable');
    chunks.push(Buffer.from(chunk));
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw failure(503,'Written Shiur is unavailable');}
}
function createWrittenEditStore({read,write,seed=fetchSeed}){
  const tails=new Map();
  function key(id,lang){if(!idOK(id)||!langOK(lang))throw failure(400,'Invalid Written Shiur');return 'written-revisions/'+sha(id)+'/'+lang;}
  function parse(bytes){try{return JSON.parse(bytes.toString('utf8'));}catch{throw failure(503,'Could not read saved Written Shiur');}}
  function revisionPath(k,rev){if(!revOK(rev))throw failure(503,'Could not read saved Written Shiur');return k+'/'+rev+'.json';}
  async function snapshot(id,lang,k,rev){
    const bytes=await read(revisionPath(k,rev),{strict:true,fresh:true});
    if(!bytes)throw failure(503,'Could not read saved Written Shiur');
    const data=parse(bytes), value=stamp(id,lang,data.edition,data.unreviewed===true);
    if(data.recordingId!==id||data.lang!==lang||data.revision!==rev||value.revision!==rev)throw failure(503,'Saved Written Shiur did not match');
    return value;
  }
  async function current(id,lang,{overlayOnly=false}={}){
    const k=key(id,lang), pointer=await read(k+'/current.json',{fresh:true,strict:true});
    if(pointer){
      const {revision}=parse(pointer);
      return {...(await snapshot(id,lang,k,revision)),edited:true};
    }
    if(overlayOnly)return null;
    return {...fromPacket(id,lang,await seed(id)),edited:false};
  }
  async function immutable(k,value){
    const final={schema:value.schema,recordingId:value.recordingId,lang:value.lang,unreviewed:value.unreviewed,edition:value.edition,revision:value.revision};
    const path=revisionPath(k,value.revision), bytes=asBytes(final);
    const found=await read(path,{strict:true,fresh:true});
    if(found){if(!found.equals(bytes))throw failure(409,'Revision exists with different content');return;}
    try{await write(path,bytes,'Archive Written Shiur revision',{expectedBytes:null});}
    catch(err){
      const now=await read(path,{strict:true,fresh:true});
      if(!now||!now.equals(bytes))throw err;
    }
  }
  async function save(id,lang,body){
    const k=key(id,lang);
    if(!body||Object.keys(body).some(x=>!['baseRevision','section','paragraph','text'].includes(x))||!revOK(body.baseRevision)||!Number.isSafeInteger(body.section)||body.section<0||!Number.isSafeInteger(body.paragraph)||body.paragraph<0||(!string(body.text,12000)||Buffer.byteLength(body.text)>27000))throw failure(400,'Invalid edit');
    const previous=tails.get(k)||Promise.resolve();
    const pending=previous.catch(()=>{}).then(async()=>{
      const p=k+'/current.json',pointer=await read(p,{fresh:true,strict:true});
      const before=pointer?await snapshot(id,lang,k,parse(pointer).revision):fromPacket(id,lang,await seed(id));
      if(before.revision!==body.baseRevision)throw failure(409,'This text changed. Reload before saving.');
      if(!before.edition.sections[body.section]?.paragraphs[body.paragraph])throw failure(400,'Paragraph not found');
      const raw=structuredClone(before.edition);
      raw.sections[body.section].paragraphs[body.paragraph]=body.text.trim();
      const after=stamp(id,lang,raw,before.unreviewed);
      if(after.revision===before.revision)return {...before,edited:!!pointer};
      await immutable(k,before);
      await immutable(k,after);
      await write(p,asBytes({revision:after.revision,previous:before.revision}),'Publish Written Shiur text edit',{expectedBytes:pointer||null});
      return {...after,edited:true};
    });
    tails.set(k,pending);
    try{return await pending;}finally{if(tails.get(k)===pending)tails.delete(k);}
  }
  return {current,save};
}
module.exports={createWrittenEditStore,fetchSeed,fromPacket,idOK,langOK,revOK};
