import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'expo-router';
import { adminFetch } from '@/components/admin-shell';

type Folder = {id:string;name:string;parentId?:string|null;folderPath?:Array<{id:string;name:string}>};
type FolderPayload = {folder:Folder;folders:Folder[];error?:string};
type UploadConfig = {enabled:boolean;maxBytes:number;error?:string};
async function readJson<T extends {error?:string}>(response:Response):Promise<T>{
  const value=await response.json().catch(()=>null) as T|null;
  if(!response.ok||!value)throw Error(value?.error||'Could not reach Shivti admin.');
  return value;
}
export function AdminRecordingUpload({ token }: {token:string}) {
  const [config,setConfig]=useState<UploadConfig|null>(null),[listing,setListing]=useState<FolderPayload|null>(null);
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[browsing,setBrowsing]=useState(false);
  const [message,setMessage]=useState(''),[uploaded,setUploaded]=useState<{name:string;id:string}|null>(null);
  const input=useRef<HTMLInputElement>(null);
  const active=useRef(false);
  useEffect(()=>{
    let current=true;
    void (async()=>{
      try{
        const setup=await readJson<UploadConfig>(await adminFetch(token,'/api/admin/recordings/upload'));
        if (!current) return;
        setConfig(setup);
        if (!setup.enabled) return;
        const root=await readJson<FolderPayload>(await adminFetch(token,'/api/admin/drive/folders?upload=1'));
        if(current)setListing(root);
      }catch(error){if(current)setMessage(error instanceof Error?error.message:'Could not load upload settings.');}
    })();
    return ()=>{current=false;};
  },[token]);
  async function browse(next:string|null){
    if (browsing||busy) return;
    setBrowsing(true);setMessage('');
    try{
      const query=new URLSearchParams({upload:'1'});
      if(next)query.set('parentId',next);
      setListing(await readJson<FolderPayload>(await adminFetch(token,'/api/admin/drive/folders?'+query)));
    }catch(error){setMessage(error instanceof Error?error.message:'Could not open that folder.');}
    finally{setBrowsing(false);}
  }
  async function upload(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!listReady || !file || !config || !listing || active.current) return;
    if(file.size>config.maxBytes){setMessage('The recording is larger than 100 MB.');return;}
    if(!file.size){setMessage('Choose a nonempty recording.');return;}
    active.current=true;setBusy(true);setUploaded(null);setMessage('');
    try{
      const data=new FormData();
      data.set('fileName',file.name);
      data.set('audio',file);
      const query=new URLSearchParams({folderId:listing.folder.id});
      const result=await readJson<{recording:{id:string;name:string};error?:string}>(await adminFetch(token,'/api/admin/recordings/upload?'+query,{method:'POST',body:data},330000));
      setUploaded(result.recording);
      setFile(null);
      if(input.current)input.current.value='';
    }catch(error){
      setMessage(error instanceof Error&&error.name!=='AbortError'?error.message:'Upload wasn’t confirmed. Check this Drive folder before trying again.');
    }finally{active.current=false;setBusy(false);}
  }
  const listReady=Boolean(config?.enabled&&listing&&!browsing&&!busy);
  return <section aria-label="Recording upload" style={{maxWidth:680,color:'#173c42',paddingBlock:'16px'}}>
    <p>Choose an audio file from this device and a folder in Shivti’s Google Drive. The recording will then appear in Shivti’s catalog.</p>
    {!config&&!message&&<p role="status">Checking the Drive connection…</p>}
    {config&&!config.enabled&&<p role="status">Drive upload isn’t connected yet. An administrator needs to configure the recording upload connection.</p>}
    {!!message&&<p role="alert" style={{color:'#94272c'}}>{message}</p>}
    {!!uploaded&&<p role="status"><strong>Uploaded:</strong> <bdi>{uploaded.name}</bdi>.{' '}<Link href={{pathname:'/admin/recordings',params:{edit:uploaded.id}}}>Edit recording details</Link></p>}
    {!!listing&&<>
      <h2 style={{fontSize:'1.12rem'}}>1. Choose the Drive folder</h2>
      <p aria-live="polite"><strong>Selected:</strong>{' '}{listing.folder.folderPath?.length ? <>Recordings / {listing.folder.folderPath.map(f=>f.name).join(' / ')}</> : listing.folder.name}</p>
      <fieldset disabled={busy||browsing} style={{border:'1px solid #d2e3df',borderRadius:10,padding:12,maxHeight:270,overflowY:'auto'}}>
        <legend>Browse folders</legend>
        {!!listing.folder.parentId&&<button type="button" onClick={()=>void browse(listing.folder.parentId||null)} style={{minHeight:44,margin:3}}>↑ Parent folder</button>}
        {listing.folders.map(folder=><button type="button" key={folder.id} onClick={()=>void browse(folder.id)} style={{minHeight:44,margin:3}}><bdi>{folder.name}</bdi> ›</button>)}
        {!listing.folders.length&&<p>No subfolders.</p>}
      </fieldset>
      <form onSubmit={upload} style={{marginTop:20,display:'grid',gap:10}}>
        <label htmlFor="shivti-recording-file" style={{fontWeight:700}}>2. Select an audio file</label>
        <input id="shivti-recording-file" ref={input} type="file" disabled={busy||browsing} accept=".mp3,.m4a,.wav,.oga,.ogg,.opus,.flac" onChange={event=>{setFile(event.currentTarget.files?.[0]||null);setUploaded(null);setMessage('');}}/>
        <small>MP3, M4A, WAV, OGA, OGG, Opus, or FLAC. Up to 100 MB.</small>
        <button disabled={!listReady||!file} type="submit" style={{minHeight:44,justifySelf:'start',paddingInline:20}}>
          {busy?'Uploading…':'Upload to selected folder'}
        </button>
        {busy&&<p role="status">Keep this page open until Google Drive confirms the upload.</p>}
      </form>
    </>}
  </section>;
}
