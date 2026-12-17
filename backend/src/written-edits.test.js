'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWrittenEditStore,fromPacket}=require('./written-edits');
const {addWrittenEditRoutes,safeFilename}=require('./written-edit-routes');
const id='SyntheticRecording-12345';
const he='דברי תורה ברורים';
const base={version:2,recordingId:id,reviewed:false,status:'draft',paragraphs:['Transcript must remain byte-for-byte untouched.'],writtenDraft:{
  en:{title:'Demo written shiur',reviewed:false,sections:[{heading:'Opening',paragraphs:['Original chapter.','Second paragraph.']}]},
  he:{title:'שיעור לדוגמה',reviewed:false,seferStyle:true,sections:[{heading:'א] פתיחה',paragraphs:[he]}]}
}};
const freeze=JSON.stringify(base);
function make(){
 const files=new Map(),ops=[];
 const read=async f=>files.get(f)??null;
 const write=async(f,bytes,_message,{expectedBytes})=>{
  const before=files.get(f)??null;
  if(before===null?expectedBytes!==null:!expectedBytes||!before.equals(expectedBytes))throw Object.assign(Error('Conflict'),{status:409});
  files.set(f,bytes);ops.push(f);
 };
 return {files,ops,seed:async()=>base,read,write};
}
test('first edit saves new and old exact language revisions without touching original, other language, or transcript',async()=>{
 const m=make(), s=createWrittenEditStore(m);
 const en=await s.current(id,'en'), h=await s.current(id,'he');
 assert.equal(await s.current(id,'en',{overlayOnly:true}),null);
 const next=await s.save(id,'en',{baseRevision:en.revision,section:0,paragraph:0,text:'Corrected chapter.'});
 assert.notEqual(next.revision,en.revision);
 assert.equal(m.ops.length,3);
 assert.equal(JSON.stringify(base),freeze);
 assert.equal((await s.current(id,'he')).revision,h.revision);
 assert.equal((await s.current(id,'en',{overlayOnly:true})).edition.sections[0].paragraphs[0],'Corrected chapter.');
 assert.equal(next.unreviewed,true);
 assert.ok([...m.files.values()].some(buf=>buf.toString().includes('Original chapter.')));
});
test('concurrent edits at one base permit only one; save no-op never creates a revision',async()=>{
 const m=make(), s=createWrittenEditStore(m), en=await s.current(id,'en');
 const input={baseRevision:en.revision,section:0,paragraph:0,text:'Original chapter.'};
 await s.save(id,'en',input);assert.equal(m.ops.length,0);
 const q=await Promise.allSettled([s.save(id,'en',{...input,text:'One'}),s.save(id,'en',{...input,text:'Two'})]);
 assert.deepEqual(q.map(x=>x.status),['fulfilled','rejected']);assert.equal(q[1].reason.status,409);
 assert.equal((await s.current(id,'en')).edition.sections[0].paragraphs[0],'One');
});
test('reject unauthorized shapes, invalid languages, absent editions and unverifiable draft state',async()=>{
 const m=make(), s=createWrittenEditStore(m), en=await s.current(id,'en'); const x={baseRevision:en.revision,section:0,paragraph:0,text:'Text'};
 for(const patch of [{reviewed:true},{text:' '},{section:100},{paragraph:-1},{text:'a\u0000b'}])await assert.rejects(s.save(id,'en',{...x,...patch}));
 await assert.rejects(s.current(id,'yi'),{status:400});
 assert.throws(()=>fromPacket(id,'en',{...base,writtenDraft:{en:{...base.writtenDraft.en,reviewed:true}}}),{status:404});
 assert.equal(m.ops.length,0);
});
test('admin route uses server gate; current download selects canonical revision, never a caller edit',async()=>{
 const saved=make(),routes=new Map();
 const app=Object.fromEntries(['get','patch'].map(verb=>[verb,(url,...fn)=>routes.set(verb+':'+url,fn)]));
 const requireAdmin=(req,res,next)=>req.auth?next():res.status(401).json({error:'unauthorized'});
 let rendered;
 addWrittenEditRoutes(app,{...saved,requireAdmin,metadata:async()=>({rabbi:'Synthetic example'}),renderPdf:async(p,l)=>{rendered={p,l};return Buffer.from('%PDF-example');},html:()=>'<h1>Print</h1>'});
 async function call(verb,path,{auth=false,body,lang='en'}={}){
   const fn=routes.get(verb+':'+path);
   const response={statusCode:200,headers:{},b:null,status(s){this.statusCode=s;return this;},json(b){this.b=b;return this;},set(k,v){if(typeof k==='string')this.headers[k]=v;else Object.assign(this.headers,k);return this;},type(v){this.headers.type=v;return this;},send(b){this.b=b;return this;},end(){return this;}};
   const req={params:{id,lang},auth,body};
   const step=i=>()=>fn[i](req,response,step(i+1));
   await step(0)();return response;
 }
 const admin='/api/admin/written-editions/:id/:lang',pub='/api/written-editions/:id/:lang';
 const bad=await call('patch',admin,{body:{text:'never save this'}});
 assert.equal(bad.statusCode,401);assert.equal(saved.ops.length,0);
 assert.equal((await call('get',pub)).statusCode,404);
 const adminGet=await call('get',admin,{auth:true});
 assert.equal(adminGet.statusCode,200);
 const ok=await call('patch',admin,{auth:true,body:{baseRevision:adminGet.b.revision,section:0,paragraph:0,text:'Same in reader and PDF.'}});
 assert.equal(ok.statusCode,200);
 assert.equal((await call('get',pub)).b.edition.sections[0].paragraphs[0],'Same in reader and PDF.');
 const pdf=await call('get',pub+'/download',{body:{text:'ignore me'}});
 assert.equal(pdf.headers['Content-Type'],'application/pdf');
 assert.equal(rendered.p.en.sections[0].paragraphs[0],'Same in reader and PDF.');
 assert.equal(rendered.p.unreviewed,true);
 assert.match(safeFilename('שיעור\r\n X','he'),/filename\*=UTF-8''/);
 assert.doesNotMatch(safeFilename('שיעור\r\n X','he'),/[\r\n]/);
});
