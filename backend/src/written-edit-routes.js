'use strict';
const {createWrittenEditStore}=require('./written-edits');
function safeFilename(title,lang){
  const t=String(title).normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/gu,' ').trim().replace(/[. ]+$/gu,'');
  const stem=Array.from(t).slice(0,65).join('').replace(/[. ]+$/gu,'')||'Written Shiur';
  const suffix=lang==='he'?'Hebrew':'English';
  return 'attachment; filename="Written Shiur ('+suffix+').pdf"; filename*=UTF-8\'\''+encodeURIComponent(stem+' ('+suffix+').pdf').replace(/['()*]/g,x=>'%'+x.charCodeAt(0).toString(16).toUpperCase());
}
function addWrittenEditRoutes(app,{requireAdmin,read,write,seed,metadata,checkPublic=async()=>{},renderPdf,html}){
  const store=createWrittenEditStore({read,write,seed});
  const base='/api/written-editions/:id/:lang';
  const publicCache=new Map(),reads=new Map();
  const keyOf=req=>req.params.id+':'+req.params.lang;
  async function loadOverlay(req) {
    const k=keyOf(req), cached=publicCache.get(k);
    if(cached && Date.now()<cached.until)return cached.value;
    if(reads.has(k))return reads.get(k);
    if(reads.size>=32)throw failureBusy();
    const p=store.current(req.params.id,req.params.lang,{overlayOnly:true}).then(v=>{
      if(publicCache.size>=384)publicCache.delete(publicCache.keys().next().value);
      publicCache.set(k,{value:v,until:Date.now()+15000});return v;
    }).finally(()=>{if(reads.get(k)===p)reads.delete(k)});
    reads.set(k,p);return p;
  }
  function failureBusy(){return Object.assign(new Error('Busy'),{status:429});}
  const admin='/api/admin/written-editions/:id/:lang';
  const helpers=(handler)=>async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{return await handler(req,res);}
    catch(e){
      const status=[400,404,409,413,429].includes(e?.status)?e.status:503;
      if(status===503)res.set('Retry-After','3');
      return res.status(status).json({error:status===409?'This text changed. Reload before saving.':status===404?'Written Shiur not available':status===400?'Invalid Written Shiur edit':status===413?'Written Shiur is too long':status===429?'Please try again in a moment.':'Written Shiur is temporarily unavailable.'});
    }
  };
  app.get(base,helpers(async(req,res)=>{
    const value=await loadOverlay(req);
    if(!value)return res.status(404).end();
    await checkPublic(req.params.id);
    return res.json({...value,directPdf:typeof renderPdf==='function'});
  }));
  app.get(admin,requireAdmin,helpers(async(req,res)=>{
    const value=await store.current(req.params.id,req.params.lang);
    return res.json({...value,directPdf:typeof renderPdf==='function'});
  }));
  app.patch(admin,requireAdmin,helpers(async(req,res)=>{
    const value=await store.save(req.params.id,req.params.lang,req.body);
    const k=keyOf(req);
    if(reads.has(k))await reads.get(k).catch(()=>{});
    publicCache.delete(k);
    return res.json({...value,directPdf:typeof renderPdf==='function'});
  }));
  const loadPublication=async(req)=>{
    const {id,lang}=req.params;
    const value=await store.current(id,lang);
    const meta=await metadata(id);
    return {title:value.edition.title,lang,publication:{...meta,recordingId:id,[lang]:value.edition,unreviewed:value.unreviewed}};
  };
  app.get(base+'/download',helpers(async(req,res)=>{
    if(typeof renderPdf!=='function')return res.status(503).json({error:'Direct PDF downloads are unavailable.'});
    const {title,lang,publication}=await loadPublication(req);
    const bytes=await renderPdf(publication,lang);
    if(!Buffer.isBuffer(bytes)||bytes.length>3*1024*1024||bytes.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid generated PDF');
    return res.set({'Content-Type':'application/pdf','Content-Disposition':safeFilename(title,lang),'X-Content-Type-Options':'nosniff'}).send(bytes);
  }));
  app.get(base+'/print',helpers(async(req,res)=>{
    const {lang,publication}=await loadPublication(req);
    return res.type('html').set({'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https://shivtitorah.com; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff'}).send(await html(publication,lang));
  }));
  return store;
}
module.exports={addWrittenEditRoutes,safeFilename};
