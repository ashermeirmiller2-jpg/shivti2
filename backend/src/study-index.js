const validId=/^[-A-Za-z0-9_:]{1,180}$/;
function createStudyIndex(read) {
  let cached,expires=0,pending;
  return async function index() {
    if(cached && Date.now()<expires)return cached;
    if(pending)return pending;
    pending=(async()=>{
      const base='/repos/DTorah/Darchei-Torah/contents/darchei-torah-app/';
      const [source,files]=await Promise.all([
        read(base+'src/lib/generated-transcript-availability.ts?ref=main'),
        read(base+'public/shivti-transcripts?ref=main')]);
      const text=Buffer.from(source.body?.content||'','base64').toString('utf8');
      const match=text.match(/new Set<string>\((\[[\s\S]*?\])\)/);
      if(!match || !Array.isArray(files.body))throw Error('Study index unavailable');
      const ids=JSON.parse(match[1]);
      const byName=new Map(files.body.map(f=>[f.name,f]));
      const entries=ids.filter(id=>typeof id==='string'&&validId.test(id)).map(id=>({id,file:byName.get(id+'.json')}))
        .filter(e=>e.file?.type==='file'&&/^[a-f0-9]{40}$/.test(e.file.sha)&&e.file.size>0&&e.file.size<=8*1024*1024)
        .map(e=>({id:e.id,sha:e.file.sha,size:e.file.size}));
      cached={version:1,entries};expires=Date.now()+60000;return cached;
    })();
    try{return await pending;}catch(e){if(cached)return cached;throw e;}finally{pending=null;}
  };
}
module.exports={createStudyIndex};
