import { hasFullTranscript } from '@/lib/generated-transcript-availability';
import { Link, usePathname } from 'expo-router';
import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, memo, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { adminFetch, useAdminSession } from '@/components/admin-shell';
import { apiUrl } from '@/lib/api';
import { useListenerActions, useListenerPlayback, useListenerStatus, type ListenerRecording } from '@/components/listener-provider';

const packetCache = new Map<string, Packet | null>();
const packetPending = new Map<string, Promise<Packet | null>>();

export function prefetchTranscript(recordingId: string): Promise<Packet | null> {
  if (!/^[-A-Za-z0-9_:]{1,180}$/.test(recordingId)) return Promise.resolve(null);
  if (packetCache.has(recordingId)) return Promise.resolve(packetCache.get(recordingId) ?? null);
  const existing = packetPending.get(recordingId);
  if (existing) return existing;
  const req = fetch('/shivti-transcripts/' + encodeURIComponent(recordingId) + '.json')
    .then(async (r) => {
      if (r.status === 404 || (r.ok && !r.headers.get('content-type')?.includes('application/json'))) return null;
      if (!r.ok) throw Error('Transcript fetch failed');
      const parsed = parsePacket(await r.json(), recordingId);
      return parsed?.status === 'excerpt' ? null : parsed;
    })
    .then((parsed) => {
      if (parsed?.words) groupCueLines(parsed.words);
      packetCache.set(recordingId, parsed);
      return parsed;
    })
    .finally(() => {
      packetPending.delete(recordingId);
    });
  packetPending.set(recordingId, req);
  return req;
}

type Source = {label: string; href?: string};
type Section = {heading?: string; paragraphs: string[]};
type Edition = {title: string; sections: Section[]; sources: Source[]; pdf?: string; seferStyle?: true};
type Speaker = 'rabbi'|'audience'|'unclear';
type Turn = {speaker: Speaker; text: string};
type Packet = {words?: Cue[]; status: 'ready'|'excerpt'|'draft'; paragraphs: string[]; turns?: Turn[]; written: Partial<Record<'en'|'he',Edition>>; writtenDraft?: Partial<Record<'en'|'he',Edition>>};
type StudyInfo = {recordingId: string; title: string; rabbi?: string; rabbiHref?: string};
type Props = StudyInfo & {startOpen?: boolean; onPlay?: () => void};
type Request = StudyInfo & {pathname: string; revision: number; trigger: HTMLElement|null};
type StudyController = {
  selectedId?: string;
  open: (info: StudyInfo, trigger?: unknown) => void;
  refresh: (info: StudyInfo) => void;
};
const StudyContext = createContext<StudyController>({open:()=>{},refresh:()=>{}});
export const useShiurStudy = () => useContext(StudyContext);
export function usePlayShiurForStudy() {
  const {activeRecording,isPlaying}=useListenerPlayback();
  const {play,resumePlayback}=useListenerActions();
  return (recording: ListenerRecording, queue: ListenerRecording[] = [recording]) => {
    if(activeRecording?.id===recording.id) {
      if(!isPlaying) resumePlayback();
    } else play(recording,queue);
  };
}
export function ShiurStudyProvider({children}: {children: ReactNode}) {
  const pathname=usePathname();
  const [request,setRequest]=useState<Request|null>(null);
  const nextRevision=useRef(0);
  const open=useCallback((info:StudyInfo, trigger?:unknown)=>{
    if(!hasFullTranscript(info.recordingId))return;
    const element=typeof HTMLElement!=='undefined'&&trigger instanceof HTMLElement?trigger:
      typeof document!=='undefined'&&typeof HTMLElement!=='undefined'&&document.activeElement instanceof HTMLElement?document.activeElement:null;
    setRequest({...info,pathname,revision:++nextRevision.current,trigger:element});
  },[pathname]);
  const refresh=useCallback((info:StudyInfo)=>{
    setRequest(current=>current?.recordingId===info.recordingId&&current.pathname===pathname&&
      (current.title!==info.title||current.rabbi!==info.rabbi||current.rabbiHref!==info.rabbiHref)
      ? {...current,...info}:current);
  },[pathname]);
  useEffect(()=>{setRequest(current=>current&&current.pathname!==pathname?null:current)},[pathname]);
  const selected=request?.pathname===pathname?request:null;
  const close=useCallback(()=>{
    setRequest(null);
    if(selected?.trigger?.isConnected)selected.trigger.focus();
  },[selected]);
  const styleElement = useMemo(() => <style>{styles}</style>, []);
  const contextValue = useMemo(() => ({selectedId:selected?.recordingId,open,refresh}), [selected?.recordingId,open,refresh]);
  return <StudyContext.Provider value={contextValue}>
    {children}
    {styleElement}
    {selected&&typeof document!=='undefined'&&createPortal(<ShiurStudyDrawer key={selected.revision} {...selected} onClose={close}/>,document.body)}
  </StudyContext.Provider>;
}
type Mode = 'transcript'|'written';
type Progress = 'idle'|'loading'|'missing'|'error'|'loaded';
const isRecord=(v: unknown): v is Record<string,unknown> => !!v && typeof v==='object' && !Array.isArray(v);
const txt=(v: unknown, n=12000): v is string => typeof v==='string' && v.trim().length>0 && v.length<=n;
const paragraphs=(p:unknown): p is string[] => Array.isArray(p)&&p.length>0&&p.length<=2000&&p.every(t=>txt(t));
function sourceHref(s:Record<string,unknown>) {
  if(s.verified!==true||typeof s.url!=='string')return undefined;
  try {
    const u=new URL(s.url);
    if(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&['hebrewbooks.org','www.hebrewbooks.org','beta.hebrewbooks.org'].includes(u.hostname))return u.href;
  } catch {}
  return undefined;
}
function parseEdition(v:unknown, id:string, lang:'en'|'he'): Edition|undefined {
  if(!isRecord(v)||v.reviewed!==true||!txt(v.title,350)||!Array.isArray(v.sections)||v.sections.length<1||v.sections.length>150)return undefined;
  const sections:Section[]=[];
  for(const s of v.sections){
    if(!isRecord(s)||!paragraphs(s.paragraphs))return undefined;
    sections.push({heading:txt(s.heading,200)?s.heading:undefined,paragraphs:s.paragraphs});
  }
  const sources:Source[]=[];
  if(Array.isArray(v.sources))for(const s of v.sources.slice(0,200)){
    if(isRecord(s)&&txt(s.label,350))sources.push({label:s.label,href:sourceHref(s)});
  }
  const pdf='/shivti-transcripts/'+encodeURIComponent(id)+'-written-'+lang+'.pdf';
  return {title:v.title,sections,sources,pdf:v.pdf===pdf?pdf:undefined};
}
function transcriptRuns(text: string) {
  const rtlScript = /[\p{Script=Hebrew}\p{Script=Arabic}]/u;
  const spans: Array<{direction: 'ltr'|'rtl'; start: number; end: number}> = [];
  for (const match of text.matchAll(/\p{L}/gu)) {
    const start = match.index!;
    const end = start + match[0].length;
    const direction = rtlScript.test(match[0]) ? 'rtl' : 'ltr';
    const prior = spans[spans.length - 1];
    if (prior?.direction === direction && !/[\r\n]/u.test(text.slice(prior.end, start))) prior.end = end;
    else spans.push({direction, start, end});
  }
  const first = text.replace(/^\s*(?:\[[^\]\r\n]{1,60}\]\s*)+/u, '').match(/\p{L}/u);
  // A short opening quotation should not reverse the entire paragraph.
  const latin=(text.match(/\p{Script=Latin}/gu)||[]).length;
  const rtl=(text.match(/[\p{Script=Hebrew}\p{Script=Arabic}]/gu)||[]).length;
  const base = latin>rtl*1.4?'ltr':rtl>latin*1.4?'rtl':first ? (rtlScript.test(first[0]) ? 'rtl' : 'ltr') : spans[0]?.direction ?? 'ltr';
  const mixed = spans.some(span => span.direction === 'rtl') && spans.some(span => span.direction === 'ltr');
  return {base, spans: mixed ? spans : []};
}
type Cue = {word:string; start:number; end:number; paragraphIndex:number};

function readCues(value:unknown, paragraphs:string[]):Cue[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const cues:Cue[]=[];
  const lines=paragraphs.map(()=>[] as string[]);
  let previousEnd=0;
  let previousParagraph=0;
  for (const item of value) {
    if (!isRecord(item)) return;
    const {word,start,end,paragraphIndex}=item;
    if (typeof word!=='string' || !word.trim() ||
        typeof start!=='number' || typeof end!=='number' ||
        !Number.isFinite(start) || !Number.isFinite(end) || start<previousEnd || end<=start ||
        typeof paragraphIndex!=='number' || !Number.isInteger(paragraphIndex) ||
        paragraphIndex<previousParagraph || paragraphIndex>=lines.length) return;
    lines[paragraphIndex].push(word);
    cues.push({word,start,end,paragraphIndex});
    previousEnd=end;
    previousParagraph=paragraphIndex;
  }
  if (lines.every((line,i)=>line.join(' ')===paragraphs[i])) return cues;
}

const lineCache = new WeakMap<Cue[], Cue[][][]>();

function hasHebrewChar(word: string): boolean {
  for (let i = 0; i < word.length; i++) {
    const code = word.charCodeAt(i);
    if (code >= 0x0590 && code <= 0x05ff) return true;
  }
  return false;
}

function endsSentence(word: string): boolean {
  for (let i = word.length - 1; i >= 0; i--) {
    const code = word.charCodeAt(i);
    // Skip trailing quotes/brackets: " ' ” ’ » ) ]
    if (code === 34 || code === 39 || code === 8221 || code === 8217 || code === 187 || code === 41 || code === 93) continue;
    return code === 46 || code === 33 || code === 63 || code === 8230 || code === 0x05c3;
  }
  return false;
}

function groupCueLines(cues: Cue[]): Cue[][][] {
  const cached = lineCache.get(cues);
  if (cached) return cached;
  const grouped: Cue[][][] = [];
  for (let index = 0; index < cues.length; index++) {
    const cue = cues[index];
    const line = grouped[cue.paragraphIndex] ??= [];
    const previous = cues[index - 1];
    const continues = line.length > 0 && hasHebrewChar(cue.word) && hasHebrewChar(previous.word)
      && cue.start < previous.end + 2 && !endsSentence(previous.word);
    if (continues) line[line.length - 1].push(cue);
    else line.push([cue]);
  }
  lineCache.set(cues, grouped);
  return grouped;
}

function TimedTranscript({cues,recordingId}:{cues:Cue[];recordingId:string}) {
  const {activeRecording}=useListenerPlayback();
  const {player}=useListenerStatus();
  const root=useRef<HTMLDivElement>(null);
  const selected=activeRecording?.id===recordingId;
  const lines=useMemo(()=>groupCueLines(cues),[cues]);

  const [shown,setShown]=useState(12);
  useEffect(()=>{
    if (lines.length<=12) { setShown(lines.length); return; }
    setShown(12);
    const timer=setTimeout(()=>setShown(lines.length),48);
    return ()=>clearTimeout(timer);
  },[lines.length]);

  const handleClick=useCallback((event:React.MouseEvent<HTMLDivElement>)=>{
    if (!selected) return;
    const target=(event.target as HTMLElement|null)?.closest('button[data-s]') as HTMLButtonElement|null;
    if (!target) return;
    const start=Number(target.dataset.s);
    if (!Number.isFinite(start)) return;
    void player.seekTo(start);
    player.play();
  },[player,selected]);

  useEffect(()=>{
    const container=root.current;
    if (!container || !selected) return;
    const nodes=container.querySelectorAll('button');
    const panel=container.closest<HTMLElement>('.sh-body');
    let current=-1;
    let frame=0;
    function sync(){
      const time=player.currentTime;
      let low=0, high=cues.length;
      while (low<high) {
        const mid=Math.floor((low+high)/2);
        if (cues[mid].start<=time) low=mid+1;
        else high=mid;
      }
      const index=low && time<cues[low-1].end ? low-1 : -1;
      if (index!==current) {
        nodes[current]?.removeAttribute('aria-current');
        current=index;
        const node=nodes[index];
        if (node && panel) {
          node.setAttribute('aria-current','true');
          const rect=node.getBoundingClientRect();
          const view=panel.getBoundingClientRect();
          if (rect.top<view.top+8 || rect.bottom>view.bottom-16) {
            panel.scrollTop+=rect.top-view.top-view.height*0.38;
          }
        }
      }
      frame=requestAnimationFrame(sync);
    }
    frame=requestAnimationFrame(sync);
    return ()=>{
      cancelAnimationFrame(frame);
      nodes[current]?.removeAttribute('aria-current');
    };
  },[cues,player,selected,shown]);

  return <div ref={root} className="sh-timed" onClick={handleClick}>
    {lines.slice(0,shown).map((line,i)=><p key={i} dir="ltr">
      {line.map((phrase,j)=><Fragment key={j}>
        {j>0 && ' '}
        <bdi dir={hasHebrewChar(phrase[0].word)?'rtl':'ltr'}>
          {phrase.map(({word,start},k)=><Fragment key={start}>
            {k>0 && ' '}
            <button type="button" data-s={start} disabled={!selected}>{word}</button>
          </Fragment>)}
        </bdi>
      </Fragment>)}
    </p>)}
  </div>;
}

const TranscriptParagraph=memo(function TranscriptParagraph({text}: {text: string}) {
  const {base, spans} = transcriptRuns(text);
  if (!spans.length) return <p dir="auto">{text}</p>;
  let offset = 0;
  const content: ReactNode[] = [];
  for (const span of spans) {
    // Keep neutral punctuation at a script boundary in the parent flow.
    if (offset < span.start) content.push(text.slice(offset, span.start));
    content.push(<bdi key={span.start} dir={span.direction}>{text.slice(span.start, span.end)}</bdi>);
    offset = span.end;
  }
  if (offset < text.length) content.push(text.slice(offset));
  return <p dir={base}>{content}</p>;
});
function writtenPdfFilename(title: string, lang: 'en'|'he') {
  // Keep both scripts readable while avoiding characters rejected in filenames.
  const clean = title.normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/gu, ' ')
    .replace(/[\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/\s+/gu, ' ')
    .replace(/^[ .]+|[ .]+$/gu, '');
  const stem = Array.from(clean).slice(0, 65).join('').replace(/[ .]+$/gu, '') || 'Written Shiur';
  return stem + ' (' + (lang === 'he' ? 'Hebrew' : 'English') + ').pdf';
}
function parseWrittenDraft(v:unknown,id:string,lang:'en'|'he'):Edition|undefined {
  // This separate field is publisher opt-in. It cannot grant reviewed status
  // or use reviewed-edition PDF URLs. Draft source links are never rendered.
  if(!isRecord(v)||v.reviewed!==false||!txt(v.title,350)||!Array.isArray(v.sections)||v.sections.length<1||v.sections.length>150)return undefined;
  const sections:Section[]=[];
  for(const s of v.sections) {
    if(!isRecord(s)||!paragraphs(s.paragraphs))return undefined;
    sections.push({heading:txt(s.heading,200)?s.heading:undefined,paragraphs:s.paragraphs});
  }
  const pdf='/shivti-transcripts/'+encodeURIComponent(id)+'-written-draft-'+lang+'.pdf';
  return {title:v.title,sections,sources:[],pdf:v.pdf===pdf?pdf:undefined,seferStyle:lang==='he'&&v.seferStyle===true?true:undefined};
}
// Only opted-in Hebrew Written Shiur drafts use emphasis. React escapes all text.
function writtenEmphasis(text: string) {
  return text.split(/(\*\*[^*\r\n]+\*\*)/u)
    .map((part,i)=>i%2===1?<strong key={i}>{part.slice(2,-2)}</strong>:part);
}
function parseTurns(value:unknown,spoken:string[]):Turn[]|undefined {
  if(!Array.isArray(value)||!value.length||value.length>2000)return undefined;
  const turns:Turn[]=[];
  for(const item of value) {
    if(!isRecord(item)||(item.speaker!=='rabbi'&&item.speaker!=='audience'&&item.speaker!=='unclear')||!txt(item.text))return undefined;
    turns.push({speaker:item.speaker,text:item.text});
  }
  const normalized=(text:string)=>text.replace(/\s+/gu,' ').trim();
  // Optional labels cannot add, omit, or reorder any of the transcript words.
  return normalized(turns.map(item=>item.text).join(' '))===normalized(spoken.join(' '))?turns:undefined;
}
function parsePacket(v:unknown,id:string):Packet|null {
  if(!isRecord(v)||v.version!==2||v.recordingId!==id||(v.status!=='ready'&&v.status!=='excerpt'&&v.status!=='draft')||!paragraphs(v.paragraphs))return null;
  if(v.status==='ready'&&v.reviewed!==true)return null;
  if(v.status==='draft'&&v.reviewed!==false)return null;
  const written:Packet['written']={};
  if(v.status==='ready'&&isRecord(v.written))for(const lang of ['en','he'] as const){
    const e=parseEdition(v.written[lang],id,lang);
    if(e)written[lang]=e;
  }
  const writtenDraft:NonNullable<Packet['writtenDraft']>={};
  if(v.status==='draft'&&isRecord(v.writtenDraft))for(const lang of ['en','he'] as const) {
    const e=parseWrittenDraft(v.writtenDraft[lang],id,lang);
    if(e)writtenDraft[lang]=e;
  }
  return {words:readCues(v.words,v.paragraphs),status:v.status,paragraphs:v.paragraphs,turns:parseTurns(v.turns,v.paragraphs),written,writtenDraft};
}
type LiveEdition = {id:string; lang:'en'|'he'; revision:string; edition:Edition; directPdf:boolean};
function parseLiveEdition(v:unknown,id:string,lang:'en'|'he'):LiveEdition|null {
  if(!isRecord(v)||v.recordingId!==id||v.lang!==lang||typeof v.revision!=='string'||!/^[a-f0-9]{64}$/.test(v.revision)||!isRecord(v.edition)||typeof v.unreviewed!=='boolean')return null;
  const fields={...v.edition,reviewed:!v.unreviewed};
  const edition=v.unreviewed?parseWrittenDraft(fields,id,lang):parseEdition(fields,id,lang);
  return edition?{id,lang,revision:v.revision,edition,directPdf:v.directPdf===true}:null;
}
const styles=`
  .sh-admin-edit{margin:8px 0 16px}.sh-admin-edit textarea{width:100%;min-height:9rem;font:inherit;padding:.6rem;border:1px solid #b0c6cf;border-radius:8px}.sh-admin-edit>div{display:flex;flex-wrap:wrap;gap:.5rem}
  .sh-launch{appearance:none;display:inline-flex;align-items:center;gap:.65rem;border:1px solid #dce4eb;border-radius:.8rem;background:#edf5f4;color:#086368;font:700 15px system-ui;padding:.66rem .95rem;min-height:44px;cursor:pointer;margin:0}
  .sh-unavailable{font:15px system-ui;color:#526479;margin:0;padding:.66rem 0}
  .sh-drawer{position:fixed;inset:0 0 0 auto;z-index:900;width:min(490px,100vw);height:auto;box-sizing:border-box;display:flex;flex-direction:column;background:#fff;color:#172c44;box-shadow:-12px 0 55px #102b452b;font:15px system-ui;border-inline-start:1px solid #dce4eb}
  .sh-drawer *{box-sizing:border-box}
  .sh-speaker{display:inline-block;border-radius:999px;background:#edf3f7;color:#274159;padding:2px 8px;margin-top:6px;font-size:12px;font-weight:700}
  .sh-speaker[data-audience=true]{background:#dcefeb;color:#12473f}
  .sh-written-draft{flex-basis:100%;margin:0;padding:8px 11px;background:#fff3d8;color:#614004;border-radius:6px;font-size:13px;font-weight:650;line-height:1.45}
  .sh-head{padding:calc(15px + env(safe-area-inset-top)) 20px 14px;border-bottom:1px solid #dce4eb;background:#f8fbfb}
  .sh-top{display:flex;align-items:center;justify-content:space-between;gap:12px}
  .sh-kicker{font-size:11px;letter-spacing:.14em;font-weight:800;color:#086368}
  .sh-title{font-family:Georgia,serif;font-size:24px;margin:4px 0 0;line-height:1.2;overflow-wrap:anywhere}
  .sh-byline{margin:5px 0 0;color:#526479;font-size:13px}.sh-byline a{color:inherit;font:inherit;text-decoration:none}
  .sh-controls{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
  .sh-control,.sh-close{min-height:44px;border:1px solid #dce4eb;border-radius:9px;background:#fff;color:#086368;font:700 14px system-ui;padding:.4rem .85rem;cursor:pointer}
  .sh-close{min-width:44px;padding:.35rem;font-size:22px;line-height:1;flex:none}
  .sh-control[aria-pressed=true]{background:#086368;border-color:#086368;color:white}
  .sh-drawer :focus-visible,.sh-launch:focus-visible{outline:3px solid #097a83;outline-offset:2px}
  .sh-body{min-height:0;overflow:auto;overscroll-behavior:contain;padding:18px 20px calc(24px + env(safe-area-inset-bottom));font-size:16px;line-height:1.75}
  .sh-body p{margin:0 0 1em;overflow-wrap:anywhere}
  .sh-note{background:#edf5f4;border-radius:10px;padding:.7rem .85rem;font-size:14px;line-height:1.5}
  .sh-draft-note{background:#fff6dd;color:#604505;border:1px solid #e2cc87;border-inline-start:4px solid #a87412}
  .sh-draft-note strong{display:block;margin-block-end:2px}

  .sh-drawer[data-reading-mode=written]{width:min(690px,100vw)}
  .sh-body[data-written-ready=true]{background:#f5f8f8;padding:0 0 calc(22px + env(safe-area-inset-bottom));scroll-padding-top:68px}
  .sh-edition-tools{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:9px;flex-wrap:wrap;padding:9px clamp(14px,4vw,27px);background:#f8fbfb;border-bottom:1px solid #dce4eb}
  .sh-edition-languages{display:flex;align-items:center;gap:4px;padding:2px;background:#edf3f3;border-radius:11px}
  .sh-edition-languages .sh-control{border-color:transparent;padding-inline:.7rem}
  .sh-edition-languages .sh-control:not([aria-pressed=true]){background:transparent}
  .sh-download{display:inline-flex;align-items:center;gap:6px;min-height:44px;border:1px solid #bad0d0;border-radius:9px;padding:.3rem .65rem;background:#fff;color:#086368;font:700 .87rem system-ui;text-decoration:none}
  .sh-download:hover{background:#edf5f4;text-decoration:underline;text-underline-offset:3px}
  .sh-edition{max-width:64ch;margin:18px auto 0;width:calc(100% - 32px);background:#fff;border:1px solid #dce4eb;border-radius:14px;box-shadow:0 3px 14px #172c4409;padding:clamp(18px,4vw,32px);font-family:Georgia,"Noto Serif Hebrew",serif;color:#172c44;text-align:start}
  .sh-edition[lang=he]{font-family:"Noto Serif Hebrew","David","Times New Roman",serif;font-size:1.16rem;line-height:1.8}
  .sh-edition-header{border-block-end:1px solid #dce4eb;padding-block-end:14px;margin-block-end:20px}
  .sh-edition-kicker{font:800 .76rem system-ui;color:#086368;letter-spacing:.08em}
  .sh-edition[lang=he] .sh-edition-kicker{letter-spacing:normal}
  .sh-edition-header h2{font-size:clamp(1.58rem,4vw,2.15rem);line-height:1.22;margin:6px 0 8px;overflow-wrap:anywhere}
  .sh-edition-header .sh-edition-credit{font:400 .85rem/1.5 system-ui;color:#526479;margin:0}
  .sh-edition-chapter + .sh-edition-chapter{border-block-start:1px solid #e4ebef;padding-block-start:16px;margin-block-start:20px}
  .sh-edition-chapter h3,.sh-edition-sources h3{font-size:1.18em;line-height:1.35;margin:0 0 .55em}
  .sh-edition-chapter p:last-child{margin-block-end:0}
  .sh-edition-sources{background:#edf5f4;border-radius:10px;padding:.8rem 1rem;margin-block-start:24px}
  .sh-edition-source-list{list-style:none;padding:0;margin:0;font:400 .92rem/1.55 system-ui}
  .sh-edition-source-list li+li{border-block-start:1px solid #d4e2e2}
  .sh-edition-source-list li>span,.sh-edition-source-list a{display:block;padding:.65rem 0;overflow-wrap:anywhere}
  .sh-edition-source-list a{color:#086368;text-underline-offset:3px}
  .sh-visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
  .sh-source-site{white-space:nowrap}
  @media(max-width:520px){.sh-drawer{border-inline-start:0}.sh-head,.sh-body{padding-inline:16px}.sh-body[data-written-ready=true]{padding-inline:0}.sh-edition{width:calc(100% - 22px);margin-block-start:12px}}
.sh-drawer{
 --ink:#183043;--muted:#52667a;--page:#fff;--soft:#f1f6f7;--line:#dae6ea;--accent:#006b67;--tint:#dff5ef;
 background:var(--page);color:var(--ink);width:min(590px,100vw);container:study / inline-size;
 border:0;box-shadow:-14px 0 60px #071f3a33;overflow:hidden;isolation:isolate
}
.sh-drawer[data-paper=paper]{--page:#fcf6e8;--soft:#f5ebd8;--line:#e4d9c2;--ink:#403224;--muted:#715d44;--accent:#765029;--tint:#f5e4c6}
.sh-drawer[data-paper=night]{color-scheme:dark;--page:#101e2b;--soft:#192d3d;--line:#304757;--ink:#e3edf1;--muted:#afc2d2;--accent:#7ce3d0;--tint:#1c4047}
.sh-drawer[data-wide=true]{width:100vw}
.sh-drawer button{cursor:pointer;font-family:system-ui;touch-action:manipulation}
.sh-drawer button:disabled{opacity:.4;cursor:default}
.sh-drawer :focus-visible{outline:2px solid #40bebb;outline-offset:-2px}
.sh-head{position:relative;background:radial-gradient(ellipse at 100% 0%,#177478,transparent 57%),linear-gradient(115deg,#0a1f36,#0e394a);color:#fff;padding:calc(12px + env(safe-area-inset-top)) clamp(16px,5cqw,38px) 16px;border:0;overflow:auto;flex:none;max-height:40%}
.sh-head:before{content:"";pointer-events:none;position:absolute;inset:0;background:repeating-radial-gradient(ellipse at 108% 125%,transparent 0 13px,#acfff51f 14px,transparent 15px);mask-image:linear-gradient(105deg,transparent 42%,#000)}
.sh-head>*{position:relative;max-width:850px;margin-inline:auto}
.sh-top,.sh-kicker,.sh-controls,.sh-controls button,.sh-bar,.sh-bar button,.sh-pop button,.sh-foot div,.sh-foot button,.sh-find,.sh-type{display:flex;align-items:center;gap:8px}
.sh-kicker{color:#f3fcff;letter-spacing:.19em;font-size:11px;margin-right:auto}
.sh-kicker span{color:#92e6d3;font-weight:550}
.sh-kicker svg{color:#88eed3;width:24px;height:24px;margin-right:3px}
.sh-top button{display:grid;place-items:center;background:#ffffff10;border:1px solid #ffffff2b;color:white;min-width:38px;width:38px;height:38px;min-height:38px;border-radius:13px}
.sh-top button:hover,.sh-controls button:hover{background:#ffffff25}
.sh-title{font:500 clamp(23px,5cqw,34px)/1.17 Georgia,serif;margin-block:8px 4px;letter-spacing:-.02em}
.sh-byline,.sh-byline a{font:500 14px/1.45 system-ui;color:#c9e7eb}
.sh-controls{flex-wrap:nowrap;margin-top:16px;gap:4px;background:#00142859;border-radius:15px;padding:4px}
.sh-controls button{flex:1;justify-content:center;border:0;min-height:41px;border-radius:11px;background:transparent;color:#ddedf2;padding:4px;font-size:14px;line-height:1.3}
.sh-controls button[aria-pressed=true]{background:#f5ffff;color:#095556;box-shadow:0 2px 8px #00142855}
.sh-bar,.sh-foot,.sh-pop{background:var(--page);border-bottom:1px solid var(--line);padding:5px max(14px,calc((100% - 840px)/2));gap:5px;flex:none}
.sh-bar button,.sh-foot button,.sh-pop button{border:0;color:var(--muted);background:transparent;font-size:13px;font-weight:600;justify-content:center;padding:0 11px;min-height:39px;border-radius:10px}
.sh-bar button:hover,.sh-pop button:hover,.sh-foot button:hover,.sh-bar button[aria-expanded=true],.sh-pop button[aria-pressed=true],.sh-save[aria-pressed=true]{background:var(--tint);color:var(--accent)}
.sh-bar b{font: bold 19px Georgia}
.sh-bar .sh-save{margin-left:auto}
.sh-save[aria-pressed=true] svg{fill:currentColor}
.sh-pop{background:var(--soft);overflow:auto;max-height:25%;overscroll-behavior:contain}
.sh-find input{background:var(--page);color:var(--ink);font:16px system-ui;border-radius:10px;border:1px solid var(--line);padding:9px;min-width:0;flex:1}
.sh-find small,.sh-type small,.sh-outline small,.sh-foot small{font:600 12px system-ui;color:var(--muted);font-variant-numeric:tabular-nums}
.sh-find button{padding:0;min-width:32px}
.sh-outline button{width:100%;justify-content:flex-start;text-align:start;color:var(--ink);gap:14px}
.sh-outline span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sh-type{flex-wrap:wrap;justify-content:center}
.sh-type button{text-transform:capitalize}
.sh-body,.sh-body[data-written-ready=true]{flex:1;scrollbar-width:thin;scrollbar-color:var(--line) transparent;background:var(--page);color:var(--ink);overflow-anchor:none;font:19px/1.77 Georgia,"Noto Serif Hebrew",serif;padding:0 0 20px;overscroll-behavior:contain}
.sh-body>article,.sh-body>p,.sh-body>div[role=status]{width:calc(100% - clamp(36px,11cqw,96px));max-width:68ch;margin:22px auto}
.sh-body>article{padding:0;box-shadow:none;border:none;background:none;color:inherit}
.sh-drawer .sh-timed button{display:inline-block;direction:inherit;font:inherit;line-height:1.4;padding:0;margin:0;border:0;color:inherit;background:transparent;border-radius:4px}
  .sh-timed button:enabled:hover{text-decoration:underline;text-underline-offset:3px}
  .sh-drawer .sh-timed button[aria-current]{background:#ffdc70;color:#172b32;box-shadow:0 0 0 2px #ffdc70}
  .sh-body article p{text-align:start;margin-block:0 1.1em;white-space:pre-line}
.sh-body article [dir=rtl],.sh-body .sh-edition[lang=he]{font-family:"Noto Serif Hebrew",David,"Times New Roman",serif;line-height:1.82}
.sh-body .sh-edition[lang=he]{font-size:1.1em}
.sh-body .sh-note,.sh-body .sh-written-draft{font:13px/1.48 system-ui;padding:10px 14px;border-radius:12px}
.sh-body .sh-note strong{display:inline;margin-right:5px}
.sh-question{padding:12px 18px;background:var(--soft);border-inline-start:3px solid var(--accent);border-radius:10px;margin-bottom:1em}
.sh-question p:last-child{margin-bottom:0}
.sh-speaker,.sh-speaker[data-audience=true]{font:700 12px system-ui;color:var(--accent);background:var(--tint);margin:0 0 8px;padding:4px 10px}
.sh-edition-tools{position:static;background:var(--page);border-color:var(--line);padding-inline:5cqw}
.sh-edition-languages,.sh-edition-sources{background:var(--soft)}
.sh-edition-tools .sh-control:not([aria-pressed=true]),.sh-edition-header .sh-edition-credit,.sh-edition-source-list{color:var(--muted)}
.sh-edition-kicker,.sh-edition-source-list a,.sh-body .sh-download{color:var(--accent)}
.sh-body .sh-download{background:var(--soft);border-color:var(--line)}
.sh-edition-header,.sh-edition-chapter+.sh-edition-chapter{border-color:var(--line)}
.sh-body [data-match=true]{background:var(--tint);box-shadow:0 0 0 5px var(--tint);border-radius:4px}
::highlight(shivti-hit){background:#ffda74;color:#202a36}
.sh-foot{border:0;border-top:1px solid var(--line);padding-block:2px max(3px,env(safe-area-inset-bottom))}
.sh-foot input{display:block;width:100%;margin:0;height:18px;accent-color:var(--accent);cursor:pointer}
.sh-foot small{margin-right:auto}
.sh-foot button{color:var(--accent);min-height:32px;padding:3px 7px}
@container study (max-width:450px){
 .sh-bar{gap:1px;padding-inline:8px}.sh-bar button,.sh-type button{padding-inline:7px;gap:5px}.sh-bar button span{display:none}
 .sh-find{gap:2px;padding-inline:7px}.sh-find small{font-size:11px}
 .sh-controls button{gap:5px;font-size:13px}.sh-controls button svg{width:16px}
 .sh-type{gap:2px;padding-inline:4px}
}
@media(max-width:590px){.sh-expand{display:none!important}}
@media(max-height:610px){
 .sh-head{padding:4px 12px 6px;max-height:32%}.sh-title{font-size:18px;margin-block:3px}.sh-controls{margin-top:4px}.sh-top .sh-kicker,.sh-byline{display:none}
 .sh-top{float:right;margin-left:6px}.sh-controls{clear:both}.sh-foot div{min-height:26px}.sh-foot button{min-height:26px}
}
@media(max-height:510px){
 .sh-head{max-height:27%}.sh-bar{padding-block:1px}.sh-bar button{min-height:32px}
 .sh-foot div{display:none}.sh-pop{max-height:20%}
}
`;
export function ShiurStudy({recordingId,title,rabbi,rabbiHref,startOpen=false,onPlay}:Props){
  const {selectedId,open,refresh}=useShiurStudy();
  const launcher=useRef<HTMLButtonElement>(null);
  const launchedFromLink=useRef<string|null>(null);
  const available=hasFullTranscript(recordingId);
  useEffect(()=>{
    if(!available)return;
    const info={recordingId,title,rabbi,rabbiHref};
    if(startOpen&&launchedFromLink.current!==recordingId){
      launchedFromLink.current=recordingId;
      open(info,launcher.current);
    } else refresh(info);
  },[available,startOpen,recordingId,title,rabbi,rabbiHref,open,refresh]);
  if(!available)return startOpen?<p role="status" className="sh-unavailable">This shiur’s full transcript isn’t available yet.</p>:null;
  const expanded=selectedId===recordingId;
  const warm=()=>{ void prefetchTranscript(recordingId).catch(()=>{}); };
  return <button type="button" className="sh-launch" ref={launcher} aria-expanded={expanded} aria-controls={expanded?'shivti-study-drawer':undefined} onMouseEnter={warm} onFocus={warm} onPointerDown={warm} onClick={event=>{
    onPlay?.();
    open({recordingId,title,rabbi,rabbiHref},event.currentTarget);
  }}>
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg> Transcript
  </button>;
}

type ReaderTool='find'|'outline'|'type'|null;
type Paper='day'|'paper'|'night';
const glyphs={
  expand:'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6',
  shrink:'M10 4v6H4M20 10h-6V4M14 20v-6h6M4 14h6v6',
  close:'M6 6l12 12M6 18L18 6',find:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  outline:'M3 6h1M3 12h1M3 18h1M8 6h13M8 12h13M8 18h13',
  mark:'M6 3h12v18l-6-4-6 4Z',up:'M5 15l7-7 7 7',down:'M5 9l7 7 7-7',
  wave:'M2 10v4m4-8v12m4-15v18m4-15v12m4-10v8m4-6v4',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  transcript:'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3'
};
function Glyph({name}:{name:keyof typeof glyphs}){
  return <svg width="19" height="19" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]}/></svg>;
}

// Split for presentation only. Concatenation always reproduces the input.
function readingBlocks(text:string){
  if(text.length<540)return [text];
  const blocks:string[]=[];
  let start=0;
  for(const match of text.matchAll(/[.!?׃]["'’”»)]*\s+/gu)){
    const end=match.index!+match[0].length;
    if(end-start>=280&&text.length-end>100){
      blocks.push(text.slice(start,end));start=end;
    }
  }
  blocks.push(text.slice(start));
  return blocks;
}
function getNumber(key:string, fallback=0){
  try{const raw=localStorage.getItem(key);return raw!==null&&Number.isFinite(+raw)?+raw:fallback}catch{return fallback}
}
function saveNumber(key:string,value:number){
  try{localStorage.setItem(key,String(value))}catch{/* Private browsing still supports this session. */}
}
type Match={range:Range;block:HTMLElement};
function findText(root:HTMLElement,query:string){
  const hits:Match[]=[];
  const needle=query.trim().toLowerCase();
  if(!needle)return hits;
  for(const block of root.querySelectorAll<HTMLElement>('article p,article h3,article li,article h2')){
    const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
    const nodes:{node:Node;start:number;end:number}[]=[];
    let text='';
    for(let n=walker.nextNode();n;n=walker.nextNode()){
      const start=text.length;text+=n.textContent||'';
      nodes.push({node:n,start,end:text.length});
    }
    const lower=text.toLowerCase();
    for(let i=lower.indexOf(needle);i>=0;i=lower.indexOf(needle,i+needle.length)){
      const a=nodes.find(n=>n.end>i),b=nodes.find(n=>n.end>=i+needle.length);
      if(!a||!b)continue;
      const range=new Range();
      range.setStart(a.node,i-a.start);range.setEnd(b.node,i+needle.length-b.start);
      hits.push({range,block});
      if(hits.length===1500)return hits;
    }
  }
  return hits;
}
const papers:Paper[]=['day','paper','night'];
const pref='shivti:reader:2:';

function ShiurStudyDrawer({recordingId,title,rabbi,rabbiHref,onClose}:StudyInfo & {onClose:()=>void}){
  const initialCached=packetCache.has(recordingId)?packetCache.get(recordingId)??null:undefined;
  const [mode,setMode]=useState<Mode>('transcript');
  const [lang,setLang]=useState<'en'|'he'>(()=>{
    const options=initialCached?.status==='draft'?initialCached.writtenDraft:initialCached?.written;
    return options?.en?'en':options?.he?'he':'en';
  });
  const [packet,setPacket]=useState<Packet|null>(initialCached??null);
  const [progress,setProgress]=useState<Progress>(()=>initialCached===undefined?'idle':initialCached?'loaded':'missing');
  const [retry,setRetry]=useState(0);
  const closeButton=useRef<HTMLButtonElement>(null),body=useRef<HTMLDivElement>(null),drawer=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!/^[-A-Za-z0-9_:]{1,180}$/.test(recordingId)){setProgress('missing');return;}
    if(retry===0 && packetCache.has(recordingId)){
      const cached=packetCache.get(recordingId)??null;
      setPacket(cached);
      setProgress(cached?'loaded':'missing');
      const options=cached?.status==='draft'?cached.writtenDraft:cached?.written;
      setLang(options?.en?'en':options?.he?'he':'en');
      return;
    }
    let cancelled=false;
    setProgress('loading');setPacket(null);
    if(retry>0)packetCache.delete(recordingId);
    prefetchTranscript(recordingId)
      .then(v=>{if(!cancelled){setPacket(v);setProgress(v?'loaded':'missing');const options=v?.status==='draft'?v.writtenDraft:v?.written;setLang(options?.en?'en':options?.he?'he':'en');}})
      .catch(()=>{if(!cancelled)setProgress('error');});
    return ()=>{cancelled=true;};
  },[recordingId,retry]);
  const [wide,setWide]=useState(false);
  const [tool,setTool]=useState<ReaderTool>(null);
  const [size,setSize]=useState(()=>Math.min(28,Math.max(15,getNumber(pref+'size',19))));
  const [paper,setPaper]=useState<Paper>(()=>papers[getNumber(pref+'paper')]||'day');
  const [query,setQuery]=useState('');
  const [hits,setHits]=useState<Match[]>([]);
  const [index,setIndex]=useState(0);
  const [place,setPlace]=useState(0);
  const [saved,setSaved]=useState<number|null>(null);
  const [outline,setOutline]=useState<HTMLElement[]>([]);
  const search=useRef<HTMLInputElement>(null);
  const lastTool=useRef<HTMLButtonElement|null>(null);
  const editionKey=pref+recordingId+':'+(mode==='written'?lang:'spoken');
  const spoken=useMemo(()=>{
    if(!packet||packet.words)return [];
    return packet.turns
      ? packet.turns.map(turn=>({...turn,blocks:turn.text.split(/\n\s*\n/u).flatMap(readingBlocks)}))
      : [{speaker:null,blocks:packet.paragraphs.flatMap(readingBlocks)}];
  },[packet]);
  const [spokenShown,setSpokenShown]=useState(8);
  useEffect(()=>{
    if(spoken.length<=8){setSpokenShown(spoken.length);return;}
    setSpokenShown(8);
    const timer=setTimeout(()=>setSpokenShown(spoken.length),48);
    return ()=>clearTimeout(timer);
  },[spoken.length]);
  const jump=useCallback((ratio:number)=>{
    const el=body.current;
    if(el)el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight)*ratio;
  },[]);
  const readPosition=useCallback(()=>{
    const el=body.current;
    if(!el)return 0;
    return Math.min(1,Math.max(0,el.scrollTop/Math.max(1,el.scrollHeight-el.clientHeight)));
  },[]);
  useEffect(()=>{
    setTool(null);setQuery('');setHits([]);setIndex(0);
    const el=body.current;
    if(!el||progress!=='loaded')return;
    const mark=getNumber(editionKey+':bookmark',-1);
    setSaved(mark<0?null:mark);
    const ratio=getNumber(editionKey);
    if(ratio>0)jump(ratio);
    setPlace(readPosition());
    let pending=readPosition(),timer:ReturnType<typeof setTimeout>|undefined;
    function store(){saveNumber(editionKey,pending)}
    function scroll(){pending=readPosition();setPlace(pending);clearTimeout(timer);timer=setTimeout(store,250)}
    el.addEventListener('scroll',scroll);
    return ()=>{el.removeEventListener('scroll',scroll);clearTimeout(timer);store()};
  },[editionKey,progress,mode,jump,readPosition]);
  useEffect(()=>{
    const el=body.current;
    if(!el||progress!=='loaded'){setOutline([]);return;}
    const frame=requestAnimationFrame(()=>{
      if(!body.current)return;
      const positions=Array.from(body.current.querySelectorAll<HTMLElement>(mode==='written'?'article section':'article p'));
      setOutline(mode==='written'?positions:positions.filter((p,i)=>i%4===0||p.previousElementSibling?.classList.contains('sh-speaker')));
    });
    return ()=>cancelAnimationFrame(frame);
  },[editionKey,progress,mode]);
  useEffect(()=>{
    if(tool!=='find'||!body.current)return;
    search.current?.focus({preventScroll:true});
    const timer=setTimeout(()=>{
      if(!body.current)return;
      const results=findText(body.current,query);
      setIndex(0);setHits(results);
    },120);
    return ()=>clearTimeout(timer);
  },[tool,query,editionKey]);
  useEffect(()=>{
    const hit=hits[index],el=body.current;
    if(tool!=='find'||!hit||!el||!el.contains(hit.block))return;
    hit.block.dataset.match='true';
    if(typeof Highlight!=='undefined'&&CSS.highlights){
      CSS.highlights.set('shivti-hit',new Highlight(hit.range));
    }
    const frame=requestAnimationFrame(()=>{
      el.scrollTop+=hit.range.getBoundingClientRect().top-el.getBoundingClientRect().top-el.clientHeight*.36;
    });
    return ()=>{
      cancelAnimationFrame(frame);
      delete hit.block.dataset.match;
      if(typeof CSS!=='undefined')CSS.highlights?.delete('shivti-hit');
    };
  },[tool,hits,index]);
  function toggle(next:ReaderTool){
    setTool(tool===next?null:next);
    if(next!=='find'){setHits([]);setQuery('')}
  }
  function step(delta:number){if(hits.length)setIndex(i=>(i+delta+hits.length)%hits.length)}
  function reposition(change:()=>void){
    const el=body.current;
    if(!el)return;
    const top=el.getBoundingClientRect().top;
    const anchor=Array.from(el.querySelectorAll('article p')).find(p=>p.getBoundingClientRect().bottom>top);
    const offset=anchor?anchor.getBoundingClientRect().top-top:0;
    change();
    requestAnimationFrame(()=>{if(anchor?.isConnected)el.scrollTop+=anchor.getBoundingClientRect().top-el.getBoundingClientRect().top-offset});
  }
  function goTo(target:HTMLElement){
    setTool(null);
    requestAnimationFrame(()=>{
      const el=body.current;if(!el)return;
      el.scrollTop+=target.getBoundingClientRect().top-el.getBoundingClientRect().top-14;
      el.focus({preventScroll:true});
    });
  }

  useEffect(()=>{
    const frame=requestAnimationFrame(()=>closeButton.current?.focus({preventScroll:true}));
    return ()=>cancelAnimationFrame(frame);
  },[]);
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();if(tool){setTool(null);setHits([]);setQuery('');lastTool.current?.focus()}else onClose();}};
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[onClose,tool]);
  useEffect(()=>{
    let dock:Element|null=null;
    let frame=0;
    const reserve=()=>{if(drawer.current)drawer.current.style.bottom=dock?Math.max(0,window.innerHeight-dock.getBoundingClientRect().top+8)+'px':'0';};
    const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(reserve);
    const locateDock=()=>{
      const next=document.querySelector('[data-testid="listening-dock"]');
      if(next===dock)return;
      resize?.disconnect();
      dock=next;
      if(dock)resize?.observe(dock);
      reserve();
    };
    const scheduleLocate=()=>{
      if(frame)return;
      frame=requestAnimationFrame(()=>{frame=0;locateDock();});
    };
    scheduleLocate();
    const changes=new MutationObserver(scheduleLocate);
    changes.observe(document.body,{subtree:true,childList:true});
    window.addEventListener('resize',reserve);
    return ()=>{cancelAnimationFrame(frame);changes.disconnect();resize?.disconnect();window.removeEventListener('resize',reserve);};
  },[]);

  const draftEdition=packet?.status==='draft';
  const availableEditions=draftEdition?packet?.writtenDraft:packet?.written;
  const initialEdition=availableEditions?.[lang];
  const {token}=useAdminSession();
  const [onlineEdition,setOnlineEdition]=useState<{key:string;value:LiveEdition|null;failed?:boolean}>();
  const [adminMode,setAdminMode]=useState(false);
  const [editing,setEditing]=useState<{section:number;paragraph:number;baseRevision:string;text:string}|null>(null);
  const [editError,setEditError]=useState('');
  const [busy,setBusy]=useState(false);
  const [pdfLoading,setPdfLoading]=useState(false),[pdfError,setPdfError]=useState('');
  const updateKey=recordingId+':'+lang;
  const liveKey=useRef(updateKey);
  liveKey.current=updateKey;
  const activeOnline=onlineEdition?.key===updateKey?onlineEdition:undefined;
  const display=activeOnline?.value?.edition??initialEdition;
  const endpoint='/api/written-editions/'+encodeURIComponent(recordingId)+'/'+lang;
  const adminEndpoint='/api/admin/written-editions/'+encodeURIComponent(recordingId)+'/'+lang;
  useEffect(()=>{
    if(mode!=='written'||!initialEdition)return;
    const abort=new AbortController();
    fetch(apiUrl(endpoint),{signal:abort.signal,cache:'no-store'}).then(async(r)=>{
      if(r.status===404)return null;
      if(!r.ok)throw Error('Could not load latest Written Shiur');
      const parsed=parseLiveEdition(await r.json(),recordingId,lang);
      if(!parsed)throw Error('Could not load latest Written Shiur');
      return parsed;
    }).then(value=>{if(!abort.signal.aborted)setOnlineEdition({key:updateKey,value})})
      .catch(()=>{if(!abort.signal.aborted)setOnlineEdition({key:updateKey,value:null,failed:true})});
    return ()=>abort.abort();
  },[endpoint,initialEdition,lang,mode,recordingId,updateKey]);
  useEffect(()=>{setAdminMode(false);setEditing(null);setEditError('');setPdfError('')},[recordingId,lang,mode,token]);
  async function downloadCurrentPdf(){
    if(pdfLoading||!display)return;
    setPdfLoading(true);setPdfError('');
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),30000);
    try{
      const r=await fetch(apiUrl(endpoint+'/download'),{signal:abort.signal,cache:'no-store'});
      if(!r.ok||!(r.headers.get('content-type')||'').includes('application/pdf'))throw Error('Couldn’t make the PDF just now. Please try again.');
      const b=await r.blob();
      if(!b.size||b.size>3*1024*1024)throw Error('Couldn’t make the PDF just now. Please try again.');
      if(liveKey.current!==updateKey)return;
      const url=URL.createObjectURL(b),a=document.createElement('a');
      a.href=url;a.download=writtenPdfFilename(display.title || title,lang);
      document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(e){if(liveKey.current===updateKey)setPdfError(e instanceof Error&&e.name!=='AbortError'?e.message:'The PDF took too long. Please try again.')}
    finally{clearTimeout(timer);setPdfLoading(false)}
  }
  async function beginEdit(section:number,paragraph:number){
    if(!token||busy)return;
    setBusy(true);setEditError('');
    try{
      const r=await adminFetch(token,adminEndpoint,{cache:'no-store'});
      if(!r.ok)throw Error('Could not open the editor. Check your admin sign-in.');
      const v=parseLiveEdition(await r.json(),recordingId,lang);
      const text=v?.edition.sections[section]?.paragraphs[paragraph];
      if(!v||!text)throw Error('This paragraph is no longer available.');
      if (liveKey.current!==updateKey)return;
      setEditing({section,paragraph,baseRevision:v.revision,text});
      if(activeOnline?.value?.revision!==v.revision&&v.edition.sections[section]?.paragraphs[paragraph]!==display?.sections[section]?.paragraphs[paragraph]){
        const updated={...v};
        setOnlineEdition({key:updateKey,value:updated});
      }
    }catch(e){setEditError(e instanceof Error?e.message:'Could not open the editor.')}
    finally{setBusy(false)}
  }
  async function saveEdit(){
    if(!token||busy||!editing)return;
    setBusy(true);setEditError('');
    try{
      const r=await adminFetch(token,adminEndpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(editing)});
      if(r.status===409)throw Error('Someone saved a newer version. Copy your edit, then cancel and reopen the paragraph.');
      if(!r.ok)throw Error('Edit not saved. Try again.');
      const v=parseLiveEdition(await r.json(),recordingId,lang);
      if(!v)throw Error('Saved version could not be displayed. Reopen this shiur to verify.');
      if(liveKey.current!==updateKey)return;
      setOnlineEdition({key:updateKey,value:v});
      setEditing(null);
    }catch(e){setEditError(e instanceof Error?e.message:'Edit not saved.')}
    finally{setBusy(false)}
  }
  const speakerLabel:Record<Speaker,string>={rabbi:'Rabbi',audience:'Audience question',unclear:'Speaker unclear'};
  return <aside id="shivti-study-drawer" ref={drawer} className="sh-drawer" data-reading-mode={mode} data-wide={wide} data-paper={paper} aria-label="Shivti study sidebar">
    <header className="sh-head">
      <div className="sh-top">
        <div className="sh-kicker"><Glyph name="wave"/> SHIVTI <span>STUDY</span></div>
        <button className="sh-expand" aria-label={wide?'Return to sidebar':'Expand reader'} title={wide?'Return to sidebar':'Expand reader'} onClick={()=>reposition(()=>setWide(!wide))}><Glyph name={wide?'shrink':'expand'}/></button>
        <button className="sh-close" ref={closeButton} aria-label="Close study sidebar" onClick={onClose}><Glyph name="close"/></button>
      </div>
      <h2 className="sh-title" title={title} dir="auto">{title}</h2>
      {rabbi&&<p className="sh-byline" dir="auto">{rabbiHref?<Link testID="recording-metadata-link" href={rabbiHref as never} style={{ textDecorationLine: 'none' }}>{rabbi}</Link>:rabbi}</p>}
      <nav className="sh-controls" aria-label="Reading mode">
        <button className="sh-control" aria-pressed={mode==='transcript'} onClick={()=>setMode('transcript')}><Glyph name="transcript"/>Transcript</button>
        <button className="sh-control" aria-pressed={mode==='written'} onClick={()=>setMode('written')}><Glyph name="book"/>Written Shiur</button>
      </nav>
    </header>
    {progress==='loaded'&&(mode==='transcript'||display)&&<>
      <nav className="sh-bar" aria-label="Reading tools">
        {(['find','outline','type'] as const).map(t=><button key={t} aria-expanded={tool===t} aria-label={t==='type'?'Text size and theme':t==='outline'?'Jump to passage':'Find in text'} onClick={e=>{lastTool.current=e.currentTarget;toggle(t)}}>
          {t==='type'?<b>Aa</b>:<Glyph name={t}/>}{t==='find'?'Find':t==='outline'?'Jump to':<span>Display</span>}
        </button>)}
        <button className="sh-save" aria-label={saved===null?'Bookmark this position':'Move bookmark here'} title={saved===null?'Bookmark this position':'Move bookmark here'} aria-pressed={saved!==null} onClick={()=>{
          const value=readPosition();saveNumber(editionKey+':bookmark',value);setSaved(value);
        }}><Glyph name="mark"/></button>
      </nav>
      {tool==='find'&&<div className="sh-pop sh-find">
        <input aria-label="Search this text" type="search" dir="auto" ref={search} placeholder="Find a word or phrase" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();step(e.shiftKey?-1:1)}}}/>
        <small aria-live="polite">{query.trim()?(hits.length?(index+1)+' / '+hits.length+(hits.length===1500?'+':''):'No matches'):''}</small>
        <button disabled={!hits.length} aria-label="Previous match" onClick={()=>step(-1)}><Glyph name="up"/></button>
        <button disabled={!hits.length} aria-label="Next match" onClick={()=>step(1)}><Glyph name="down"/></button>
        <button aria-label="Close search" onClick={()=>toggle(null)}><Glyph name="close"/></button>
      </div>}
      {tool==='outline'&&<div className="sh-pop sh-outline">
        <button onClick={()=>{setTool(null);jump(0)}}><Glyph name="up"/>Beginning</button>
        {outline.map((p,i)=><button key={i} onClick={()=>goTo(p)}><small>{String(i+1).padStart(2,'0')}</small><span dir="auto">{(p.querySelector('h3')||p).textContent?.slice(0,140)}</span></button>)}
      </div>}
      {tool==='type'&&<div className="sh-pop sh-type">
        <button aria-label="Smaller text" disabled={size<=15} onClick={()=>reposition(()=>{setSize(size-1);saveNumber(pref+'size',size-1)})}>A−</button>
        <small>{size}px</small>
        <button aria-label="Larger text" disabled={size>=28} onClick={()=>reposition(()=>{setSize(size+1);saveNumber(pref+'size',size+1)})}>A+</button>
        {papers.map((p,i)=><button key={p} aria-pressed={paper===p} onClick={()=>{setPaper(p);saveNumber(pref+'paper',i)}}>{p}</button>)}
      </div>}
    </>}
        <div className="sh-body" tabIndex={0} aria-label="Reading area" style={{fontSize:size}} data-written-ready={mode==='written'&&!!display} ref={body}>
          {(progress==='idle'||progress==='loading')&&<p role="status">Loading study text…</p>}
          {progress==='error'&&<div role="status"><p>Study text couldn’t load.</p><button type="button" className="sh-control" onClick={()=>setRetry(n=>n+1)}>Try again</button></div>}
          {mode==='transcript'&&progress==='missing'&&<p role="status">This shiur’s transcript isn’t ready yet.</p>}
          {mode==='transcript'&&packet&&<>
            {packet.status==='excerpt'&&<p className="sh-note"><strong>Short transcript preview.</strong> This is only an excerpt, not the full shiur.</p>}
            {packet.status==='draft'&&<p className="sh-note sh-draft-note"><strong>Unreviewed transcript draft</strong> This draft may contain mistakes. Check the recording for exact wording and source quotations.</p>}
            <article aria-label="Spoken transcript">{packet?.words ? <TimedTranscript cues={packet.words} recordingId={recordingId}/> : spoken.slice(0,spokenShown).map((turn,i)=><div key={i} className={turn.speaker==='audience'?'sh-question':undefined}>
              {turn.speaker&&spoken[i-1]?.speaker!==turn.speaker&&<span className="sh-speaker" data-audience={turn.speaker==='audience'}>{speakerLabel[turn.speaker]}</span>}
              {turn.blocks.map((p,j)=><TranscriptParagraph key={j} text={p}/>)}
            </div>)}</article>
          </>}
          {mode==='written'&&(progress==='loaded'||progress==='missing')&&<>
            {!display&&<div role="status"><p>The Written Shiur isn’t ready yet.</p><button className="sh-control" onClick={()=>setMode('transcript')}>Return to transcript</button></div>}
            {!!display&&<>
              <div className="sh-edition-tools">
                {draftEdition&&<p className="sh-written-draft" role="note" dir={lang==='he'?'rtl':'ltr'} lang={lang}>{lang==='he'
                  ? 'עיבוד כתוב שטרם נבדק. זהו עיבוד של השיעור, לא ציטוט מילה במילה מפי הרב.'
                  : 'Written adaptation · Not reviewed. This is not a word-for-word transcript of the Rabbi’s shiur.'}</p>}
                <div className="sh-edition-languages" role="group" aria-label="Written Shiur language">
                  {(['en','he'] as const).filter(l=>availableEditions?.[l]).map(l=><button key={l} type="button" className="sh-control" lang={l} aria-pressed={lang===l} onClick={()=>setLang(l)}>{l==='en'?'English':'עברית'}</button>)}
                </div>
                {!activeOnline&&<small role="status">Checking for updates…</small>}
                {activeOnline?.failed&&<small role="status">The latest saved edition couldn’t be checked. Reopen the reader to retry.</small>}
                {activeOnline&&!activeOnline.failed&&activeOnline.value&&(
                  activeOnline.value.directPdf?<button className="sh-download" type="button" disabled={pdfLoading} onClick={()=>void downloadCurrentPdf()}>{pdfLoading?(lang==='he'?'מכין PDF…':'Preparing PDF…'):(lang==='he'?'הורדת PDF':'Download PDF')}</button>:
                    <a className="sh-download" href={apiUrl(endpoint+'/print')} target="_blank" rel="noopener noreferrer">{lang==='he'?'שמירה כ־PDF':'Print or save as PDF'}</a>
                )}
                {activeOnline&&!activeOnline.failed&&!activeOnline.value&&display.pdf&&<a className="sh-download" lang={lang} download={writtenPdfFilename(display.title || title, lang)} href={display.pdf}>
                  {lang==='he'?(draftEdition?'הורדת טיוטת PDF':'הורדת PDF'):(draftEdition?'Download draft PDF':'Download PDF')}
                </a>}
                {activeOnline&&!activeOnline.failed&&!activeOnline.value&&!display.pdf&&<button className="sh-download" type="button" disabled={pdfLoading} onClick={()=>void downloadCurrentPdf()}>{pdfLoading?(lang==='he'?'מכין PDF…':'Preparing PDF…'):(lang==='he'?'הורדת PDF':'Download PDF')}</button>}
                {token&&<button className="sh-control" type="button" disabled={busy} aria-pressed={adminMode} onClick={()=>{setAdminMode(!adminMode);setEditing(null);setEditError('')}}>{adminMode?'Exit editing':'Edit Written Shiur'}</button>}
                {editError&&<p role="alert">{editError}</p>}
                {pdfError&&<p role="alert">{pdfError}</p>}
              </div>
              <article className="sh-edition" aria-labelledby="shivti-written-title" dir={lang==='he'?'rtl':'ltr'} lang={lang}>
                <header className="sh-edition-header">
                  <div className="sh-edition-kicker">{lang==='he'?'שיעור כתוב':'WRITTEN SHIUR'}</div>
                  <h2 id="shivti-written-title" dir="auto">{display.title}</h2>
                  <p className="sh-edition-credit">{lang==='he'?'עיבוד מתוך השיעור המוקלט, לא תמלול מילה במילה':'Adapted from the recorded shiur, not a word-for-word transcript.'}</p>
                </header>
                {display.sections.map((s,i)=><section className="sh-edition-chapter" key={i}>{s.heading&&<h3 dir="auto">{s.heading}</h3>}{s.paragraphs.map((p,j)=>editing?.section===i&&editing.paragraph===j&&token?<div className="sh-admin-edit" key={j}>
                  <textarea aria-label="Edit this paragraph" dir={lang==='he'?'rtl':'ltr'} value={editing.text} maxLength={12000} disabled={busy} onChange={e=>setEditing({...editing,text:e.target.value})}/>
                  <div><button className="sh-control" type="button" disabled={busy||!editing.text.trim()} onClick={()=>void saveEdit()}>{busy?'Saving…':'Save public text'}</button>
                    <button className="sh-control" type="button" disabled={busy} onClick={()=>{setEditing(null);setEditError('')}}>Cancel</button></div>
                </div>:<Fragment key={j}><p>{display.seferStyle?writtenEmphasis(p):p}</p>{adminMode&&token&&!editing&&<button className="sh-control" type="button" disabled={busy} onClick={()=>void beginEdit(i,j)}>Edit paragraph {i+1}.{j+1}</button>}</Fragment>)}</section>)}
                {!!display.sources.length&&<section className="sh-edition-sources" aria-labelledby="shivti-sources-title">
                  <h3 id="shivti-sources-title">{lang==='he'?'מראי מקומות':'Mareh mekomos'}</h3>
                  <ul className="sh-edition-source-list">{display.sources.map((s,i)=><li key={i}>{s.href?<a href={s.href} target="_blank" rel="noopener noreferrer"><bdi>{s.label}</bdi>{' '}<bdi className="sh-source-site" lang="en">HebrewBooks ↗</bdi><span className="sh-visually-hidden"> {lang==='he'?'נפתח בכרטיסייה חדשה':'opens in a new tab'}</span></a>:<span><bdi>{s.label}</bdi></span>}</li>)}</ul>
                </section>}
              </article>
            </>}
          </>}
        </div>
    {progress==='loaded'&&(mode==='transcript'||display)&&<footer className="sh-foot">
      <input type="range" min={0} max={1000} value={Math.round(place*1000)} aria-label="Reading position" aria-valuetext={Math.round(place*100)+' percent'} onChange={e=>jump(Number(e.target.value)/1000)}/>
      <div><small>{Math.round(place*100)}% read</small>
        {saved!==null&&<><button onClick={()=>jump(saved)}><Glyph name="mark"/>Saved · {Math.round(saved*100)}%</button>
          <button aria-label="Remove bookmark" onClick={()=>{setSaved(null);saveNumber(editionKey+':bookmark',-1)}}><Glyph name="close"/></button></>}
        <button aria-label="Back to top" title="Back to top" onClick={()=>jump(0)}><Glyph name="up"/></button>
      </div>
    </footer>}
  </aside>;
}
