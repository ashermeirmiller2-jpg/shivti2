import type { Recording } from '@/components/public-site';
import { transcriptSubjects } from './generated-transcript-availability';
import { clean, portions, portionNumbers, titleSubject, themes, festivals } from './torah-topics';
import { matchesHolidayRecording } from '../../backend/src/holiday-matching';

export type Topic={id:string;name:string;description?:string;imageUrl?:string|null;parentId?:string|null;calendarDate?:string|null;calendarTime?:string|null;timeZone?:string;sortOrder?:number};
export type Catalog={categories:Topic[];recordings:Recording[];thisWeekParsha?:string[]|null};
export const countLabel=(n:number)=>n.toLocaleString('en-US')+(n===1?' shiur':' shiurim');
export const themeId=(name:string)=>'study-theme-'+clean(name).replace(/ /g,'-');
export const bookOf=(i:number)=>[12,23,33,43,54].findIndex(n=>i<n);
export const hebrew=(i:number)=>portions[i]?.find((s:string)=>/[א-ת]/.test(s))||'';
export const portionTitle=(i:number)=>portions[i][0].replace(/\b\w/g,(c:string)=>c.toUpperCase());

const cache=new WeakMap<Catalog,ReturnType<typeof buildCatalog>>();
export function directoryFor(data:Catalog){
 let directory=cache.get(data);
 if(!directory){directory=buildCatalog(data);cache.set(data,directory)}
 return directory;
}
export function buildCatalog(data:Catalog,subjects=transcriptSubjects){
 const categories=data.categories.slice();
 const roots=categories.filter(c=>!c.parentId);
 const parsha=roots.find(c=>clean(c.name)==='parsha');
 const holidays=roots.find(c=>clean(c.name)==='holidays');
 const children=(id?:string)=>id?categories.filter(c=>c.parentId===id):[];
 const portionMap=new Map<number,Topic>();
 for(const c of children(parsha?.id)){
   const i=portionNumbers(c.name)[0];
   if(i!==undefined&&!portionMap.has(i))portionMap.set(i,c);
 }
 const holidayMap=new Map<string,Topic>();
 for(const c of children(holidays?.id)){
   const key=Object.keys(festivals).find(name=>clean(name)===clean(c.name)||matchesHolidayRecording({title:c.name},name));
   if(key)holidayMap.set(key,c);
 }
 const themeMap=new Map<string,Topic>();
 for(const name of Object.keys(themes)){
   const existing=roots.find(c=>clean(c.name)===clean(name));
   const topic=existing||{name,id:themeId(name)};
   themeMap.set(name,topic);
   if(!existing)categories.push(topic);
 }
 const byId=new Map(categories.map(c=>[c.id,c]));
 const members=new Map<string,Recording[]>();
 const seen=new Set<string>();
 const portionCache=new Map<string,number[]>();
 function cachedPortionNumbers(text:string){
   const key=text.replace(/\.(mp3|wav|m4a|ogg|oga|aac|mp4)$/i,'');
   let found=portionCache.get(key);
   if(!found){found=portionNumbers(key);portionCache.set(key,found);}
   return found;
 }
 const holidayCache=new Map<string,string[]>();
 const holidayEntries=[...holidayMap];
 function holidaysFor(text:string){
   let result=holidayCache.get(text);
   if(!result){
     result=[];
     const entry={title:text};
     for(const [name,c] of holidayEntries){
       if(matchesHolidayRecording(entry,name))result.push(c.id);
     }
     holidayCache.set(text,result);
   }
   return result;
 }
 const subjectCache=new Map<string,string|undefined>();
 const all:Recording[]=[];
 for(const r of data.recordings){
   if(seen.has(r.id))continue;
   seen.add(r.id);all.push(r);
   const tags=subjects[r.id];
   const ids=new Set<string>();
   function include(id?:string|null){
     while(id&&!ids.has(id)&&byId.has(id)){ids.add(id);id=byId.get(id)?.parentId}
   }
   include(r.categoryId);
   for(const ancestor of r.categoryPath||[])include(ancestor.id);
   const matches=new Set<number>();
   // A date label can name the parsha on the day a Gemara class
   // was recorded. It is not evidence of its subject.
   const title=r.recordedDateLabel?r.title?.replace(r.recordedDateLabel,'').trim():r.title;
   const metadata=r as Recording & {parsha?:string|string[];parshaName?:string};
   const fields=[title,r.name,metadata.parshaName,metadata.parsha,...(r.folderPath||[]).map(f=>f.name)].flat();
   for(const text of fields){
     if(typeof text==="string"&&text)for(const i of cachedPortionNumbers(text))matches.add(i);
   }
   // Explicit recording titles take priority over an introduction that quotes another week.
   if(!matches.size)for(const i of tags?.portions||[])matches.add(i);
   for(const i of matches)include(portionMap.get(i)?.id);
   if(matches.size)include(parsha?.id);
   if(tags?.festival)include(holidayMap.get(tags.festival)?.id);
   const info=r as Recording & {holiday?:string;holidays?:string[];tags?:string[];keywords?:string[];friendlyTitle?:string;displayTitle?:string};
   const holidayFields=[...fields,r.category,...(r.categoryPath||[]).map(c=>c.name),info.friendlyTitle,info.displayTitle,info.holiday,info.holidays,info.tags,info.keywords].flat();
   for(const text of holidayFields)if(typeof text==='string'&&text)for(const id of holidaysFor(text))include(id);
   let theme=tags?.theme;
   if(!theme&&title){
     if(subjectCache.has(title))theme=subjectCache.get(title);
     else{theme=titleSubject(title);subjectCache.set(title,theme);}
   }
   if(theme)include(themeMap.get(theme)?.id);
   for(const id of ids){
     const list=members.get(id);
     if(list)list.push(r);else members.set(id,[r]);
   }
 }
 const current=new Set((data.thisWeekParsha||[]).flatMap(n=>portionNumbers(n)));
 const items=(id:string)=>members.get(id)||[];
 const subjectsList=[...themeMap.values()].filter(c=>!roots.includes(c)&&items(c.id).length).sort((a,b)=>a.name.localeCompare(b.name));
 return {categories,roots,parsha,holidays,children,portionMap,byId,items,all,current,subjectsList};
}
