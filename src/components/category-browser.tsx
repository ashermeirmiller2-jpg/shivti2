import { useEffect, useMemo, useState } from 'react';
import { Link } from 'expo-router';
import { PublicHeader, RecordingCard, type Recording } from '@/components/public-site';
import { ContributorFooter } from '@/components/contributor-footer';
import { getCachedPublicJson, fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantHome, subscribeCatalogUpdate } from '@/lib/instant-catalog';
import { hasFullTranscript, transcriptSubjects } from '@/lib/generated-transcript-availability';
import { bookOf, directoryFor, themeId, countLabel, hebrew, portionTitle, type Catalog, type Topic } from '@/lib/category-catalog';
import { books, clean, portions } from '@/lib/torah-topics';
import { categoryHref, TopicTiles } from './category-tiles';
import { categoryStyles } from './category-styles';

type Directory=ReturnType<typeof directoryFor>;
const endpoint='/api/home?summary=1';
const label=(topic:Topic)=>topic.name.toLowerCase()==='parsha'?'Parsha Shiurim':topic.name;
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const alphabetical=(a:string,b:string)=>collator.compare(a,b);
const matches=(name:string,term:string)=>clean(name).includes(term);
const dateCache=new WeakMap<Recording,number>();
const date=(r:Recording)=>{
 const cached=dateCache.get(r);
 if(cached!==undefined)return cached;
 for(const value of [(r as Recording & {recordingDate?:string}).recordingDate,r.recordedAt,r.createdTime,r.modifiedTime]){
   const n=Date.parse(value||'');if(Number.isFinite(n)){dateCache.set(r,n);return n;}
 }
 dateCache.set(r,0);
 return 0;
};

export function CategoryBrowser({id}:{id?:string}){
 const [data,setData]=useState<Catalog|undefined>(()=>getInstantHome<Catalog>());
 const [error,setError]=useState(false);
 const [attempt,retry]=useState(0);
 useEffect(()=>subscribeCatalogUpdate(()=>setData(getInstantHome<Catalog>())),[]);
 useEffect(()=>{
   let alive=true;
   setError(false);
   fetchPublicJson<Catalog>(endpoint).then(v=>{if(alive)setData(v)}).catch(()=>{if(alive&&!getInstantHome<Catalog>())setError(true)});
   return ()=>{alive=false};
 },[attempt]);
 const catalog=useMemo(()=>data&&directoryFor(data),[data]);
  return <div className="ct-scroll" key={id||'all'}>
   <main className="ct-page"><PublicHeader/>
    {error&&<p role="alert">{data?'Showing saved categories.':'Unable to load the library.'} <button onClick={()=>retry(i=>i+1)}>Try again</button></p>}
    {!catalog&&!error&&<p role="status">Loading categories…</p>}
    {catalog&&<DirectoryView key={id||'all'} catalog={catalog} id={id}/>}
    <ContributorFooter/>
   </main>
 </div>;
}

function DirectoryView({catalog:c,id}:{catalog:Directory;id?:string}){
 const [query,setQuery]=useState('');
 const [sort,setSort]=useState('recommended');
 const [book,setBook]=useState(-1);
 const [fullSections,setFullSections]=useState(false);
 useEffect(()=>{
   if(!id||id===c.parsha?.id){
     setFullSections(false);
     const t=setTimeout(()=>setFullSections(true),60);
     return ()=>clearTimeout(t);
   }
   setFullSections(true);
 },[c.parsha?.id,id]);
 const term=clean(query);
 const active=id?c.byId.get(id):undefined;
 const parent=active?.parentId?c.byId.get(active.parentId):undefined;
 const isParsha=!!active&&active===c.parsha;
 const landing=!id;
 const parshaRows=useMemo(()=>[...c.portionMap].sort(([a],[b])=>a-b),[c]);
 const selected=useMemo(()=>parshaRows.find(([,v])=>v===active)?.[0],[active,parshaRows]);
 const current=useMemo(()=>(landing||isParsha)?parshaRows.filter(([i])=>c.current.has(i)):[],[c,isParsha,landing,parshaRows]);
 const count=(id:string)=>countLabel(c.items(id).length);
 const topicMatch=(t:Topic)=>matches(t.name+' '+(t.description||''),term);
 const others=(isParsha?c.children(id).filter(t=>!parshaRows.some(([,p])=>p===t)):landing?c.roots:c.children(id)).filter(t=>topicMatch(t)&&(landing||c.items(t.id).length>0));
 const themes=landing?c.subjectsList.filter(topicMatch):[];
 const visible=useMemo(()=>(landing||isParsha)?parshaRows.filter(([i])=>(term||book<0||bookOf(i)===book)&&portions[i].some((name:string)=>matches(name,term))):[],[book,isParsha,landing,parshaRows,term]);
 const filteredParsha=useMemo(()=>{
   if(!isParsha||!id||(!term&&book<0))return null;
   const selectedIds=new Set(visible.flatMap(([,t])=>c.items(t.id).map(r=>r.id)));
   return c.items(id).filter(r=>selectedIds.has(r.id));
 },[c,id,isParsha,term,book,visible]);
 const order=(a:Topic,b:Topic)=>sort==='popular'?c.items(b.id).length-c.items(a.id).length||alphabetical(a.name,b.name):
   sort==='az'?alphabetical(a.name,b.name):Number(b===c.parsha)-Number(a===c.parsha)||(a.sortOrder??0)-(b.sortOrder??0)||alphabetical(a.name,b.name);
 if(id&&!active)return <section><Link href="/categories">‹ Categories</Link><p>This category is no longer available.</p></section>;
 const showSearch=landing||isParsha||c.children(id).length>0;
 const visibleThemes=(fullSections||term)?themes:themes.slice(0,12);
 const visibleBooks=(fullSections||term||book>=0)?books:books.slice(0,1);
 return <>
  {active&&<nav aria-label="Category path" className="ct-path"><Link href="/categories">Categories</Link>{parent&&<><span>›</span><Link href={categoryHref(parent.id)}>{label(parent)}</Link></>}<span>›</span><b dir="auto">{label(active)}</b></nav>}
  <section className="ct-intro">
    <div><small>{landing?'SHIVTI LIBRARY':isParsha?'THE FIVE BOOKS OF TORAH':selected!==undefined?books[bookOf(selected)].toUpperCase():'SHIVTI CATEGORIES'}</small>
    <h1 dir="auto">{active?label(active):'Categories'}{selected!==undefined&&<span lang="he"> {hebrew(selected)}</span>}</h1>
    <p>{active?count(active.id):countLabel(c.all.length)}{active?.description?' · '+active.description:landing?' · Browse by parsha, subject or occasion.':isParsha?' · Choose a sefer or browse all parshiyos.':''}</p>
    {active?.calendarDate&&<p>{[active.calendarDate,active.calendarTime,active.timeZone].filter(Boolean).join(' · ')}</p>}</div>
    {(landing||isParsha)&&current.length>0&&<div className="ct-week"><small>THIS WEEK</small>{current.map(([i,t])=><Link key={i} href={categoryHref(t.id)}>{portionTitle(i)} · {count(t.id)} →</Link>)}</div>}
  </section>
  {showSearch&&<div className="ct-tools">
    <input type="search" aria-label="Find a category or parsha" placeholder={landing?'Find a category, topic or parsha…':isParsha?'Find a parsha in English or Hebrew…':'Find a subcategory…'} value={query} onChange={e=>{setQuery(e.target.value);setBook(-1)}}/>
    {!isParsha&&<select aria-label="Category order" value={sort} onChange={e=>setSort(e.target.value)}><option value="recommended">Library order</option><option value="az">A–Z</option><option value="popular">Most shiurim</option></select>}
  </div>}
  {!!others.length&&<TopicTiles items={others.sort(order)} count={count}/>}
  {landing&&!!themes.length&&<section>
   <h2>Explore by topic</h2><p>Topics are matched from shiur titles and available transcripts.</p>
   <div className="ct-links">{visibleThemes.sort(order).map(t=><Link key={t.id} href={categoryHref(t.id)}>{t.name}<small>{count(t.id)}</small></Link>)}</div>
  </section>}
  {(landing||isParsha)&&<section>
    {landing&&<div className="ct-line"><h2>Parsha Shiurim</h2>{c.parsha&&<Link href={categoryHref(c.parsha.id)}>All Parsha Shiurim →</Link>}</div>}
    <div className="ct-books">{['All',...books].map((b,i)=><button key={b} aria-pressed={!term&&book===i-1} onClick={()=>{setBook(i-1);setQuery('')}}>{b}</button>)}</div>
    {visibleBooks.map((b:string,n:number)=>{
      const rows=visible.filter(([i])=>bookOf(i)===n);
      return rows.length?<div key={b} className="ct-sefer"><h3>{b}</h3><div className="ct-portions">
       {rows.map(([i,t])=><Link key={t.id} href={categoryHref(t.id)} className={c.current.has(i)?'ct-current':''}>
         <span><b>{portionTitle(i)}</b><span lang="he">{hebrew(i)}</span></span>
         <small>{c.current.has(i)?'This week · ':''}{count(t.id)}</small>
       </Link>)}
      </div></div>:null;
    })}
    {!visible.length&&<p>No matching parsha. <button onClick={()=>setQuery('')}>Clear search</button></p>}
  </section>}
  {landing&&term&&<div className="ct-links">{c.categories.filter(t=>t.parentId&&t.parentId!==c.parsha?.id&&topicMatch(t)).map(t=><Link key={t.id} href={categoryHref(t.id)}>{t.name}<small>{count(t.id)}</small></Link>)}</div>}
  {active&&<Results catalog={c} activeId={active.id} key={String(book)} recordings={filteredParsha||c.items(active.id)} title={label(active)}/>}
 </>;
}

function Results({recordings,title,catalog,activeId}:{recordings:Recording[];title:string;catalog:Directory;activeId:string}){
 const [text,setText]=useState(''),[rabbi,setRabbi]=useState(''),[sort,setSort]=useState('recent');
 const [minutes,setMinutes]=useState(0),[exact,setExact]=useState(false),[written,setWritten]=useState(false),[limit,setLimit]=useState(8);
 useEffect(()=>{
   if(limit!==8)return;
   const id=setTimeout(()=>setLimit(24),80);
   return ()=>clearTimeout(id);
 },[activeId,limit]);
 const speakers=useMemo(()=>[...new Set(recordings.map(r=>r.rabbiName||'').filter(Boolean))].sort(alphabetical),[recordings]);
 const list=useMemo(()=>{
   const q=clean(text);
   const result=recordings.filter(r=>{
     if(written&&!hasFullTranscript(r.id))return false;
     if(rabbi&&rabbi!==r.rabbiName)return false;
     if(minutes&&(!r.durationSeconds||(exact?Math.abs(r.durationSeconds-60*minutes)>60:r.durationSeconds>60*minutes)))return false;
     return !q||matches([r.title,r.name,r.rabbiName,r.category,r.hotlineId].join(' '),q);
   });
   return result.sort((a,b)=>{
     const byTitle=()=>alphabetical(a.title||a.name,b.title||b.name);
     const recent=()=>date(b)-date(a)||byTitle();
     if(sort==='title')return byTitle();
     if(sort==='rabbi')return alphabetical(a.rabbiName||'~',b.rabbiName||'~')||recent();
     if(sort==='short')return (a.durationSeconds||Infinity)-(b.durationSeconds||Infinity)||recent();
     if(sort==='long')return (b.durationSeconds||0)-(a.durationSeconds||0)||recent();
     if(sort==='old')return (date(a)||Infinity)-(date(b)||Infinity)||byTitle();
     return recent();
   });
 },[recordings,text,sort,rabbi,minutes,exact,written]);
 function reset(){setRabbi('');setText('');setWritten(false);setMinutes(0);setExact(false);setLimit(24)}
 return <section aria-label={title+' recordings'}>
  <div className="ct-line"><h2>{countLabel(list.length)}</h2><select aria-label="Sort shiurim" value={sort} onChange={e=>setSort(e.target.value)}>
   <option value="recent">Most recent</option><option value="old">Oldest first</option><option value="rabbi">By rabbi</option><option value="title">Title A–Z</option><option value="short">Shortest first</option><option value="long">Longest first</option>
  </select></div>
  <div className="ct-tools" onChange={()=>setLimit(24)}>
   <input type="search" placeholder="Search these shiurim…" aria-label="Search these shiurim" value={text} onChange={e=>setText(e.target.value)}/>
   <select aria-label="Filter by rabbi" value={rabbi} onChange={e=>setRabbi(e.target.value)}><option value="">All rabbis</option>{speakers.map(n=><option key={n}>{n}</option>)}</select>
   <select aria-label="Listening time" value={minutes} onChange={e=>setMinutes(+e.target.value)}><option value={0}>Any length</option>{Array.from({length:56},(_,i)=><option key={i} value={i+5}>{exact?'About':'Up to'} {i+5} min</option>)}</select>
   {!!minutes&&<button aria-pressed={exact} onClick={()=>setExact(!exact)}>Within 1 minute</button>}
   <button aria-pressed={written} onClick={()=>setWritten(!written)}>Has transcript</button>
   {!!(text||rabbi||minutes||written)&&<button onClick={reset}>Reset</button>}
  </div>
  <div className="ct-grid">{list.slice(0,limit).map(r=>{
    const theme=transcriptSubjects[r.id]?.theme;
    const topic=theme&&(catalog.byId.get(themeId(theme))||catalog.roots.find(c=>clean(c.name)===clean(theme)));
    return <div key={r.id} style={{minWidth:0}}>
      <RecordingCard recording={r} collection/>
      {topic&&<div style={{margin:'9px 4px 4px',font:'600 13px system-ui',color:'#086864'}}>
        <span style={{color:'#52667a'}}>Main topic · </span>
        {activeId===topic.id?topic.name:<Link style={{color:'#086864',fontSize:13,fontWeight:'600'}} href={categoryHref(topic.id)}>{topic.name} ↗</Link>}
      </div>}
    </div>;
  })}</div>
  {!list.length&&<p role="status">{recordings.length?'No shiurim match those filters.':'No shiurim listed here yet.'}</p>}
  {list.length>limit&&<button className="ct-more" onClick={()=>setLimit(limit+24)}>Show more shiurim · {list.length-limit} left</button>}
 </section>;
}
