const PDFDocument = require('pdfkit');
const bidi = require('bidi-js')();
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const seg = new Intl.Segmenter('he',{granularity:'grapheme'});
const rtlChars = /[\u0590-\u08ff]/u;
const FONT = 'DejaVuSans-Shivti.ttf', BOLD='DejaVuSans-Bold-Shivti.ttf';
const clean = v => typeof v === 'string' ? v.trim() : '';
class PdfBusy extends Error {}
const link = id => typeof id === 'string' && /^[0-9]{1,16}$/.test(id) ? `https://shivtitorah.com/${id}` : null;
function logicalHex(text) {
 const b=Buffer.from('\ufeff'+text,'utf16le'); b.swap16(); return b.toString('hex').toUpperCase();
}
function placements(doc, str, dir, flags, font) {
 const embedding=bidi.getEmbeddingLevels(str,dir);
 const map=bidi.getMirroredCharactersMap(str,embedding);
 const glyphs=[...seg.segment(str)];
 const at=new Map();glyphs.forEach(({segment,index},i)=>{for(let n=0;n<segment.length;n++)at.set(index+n,i);});
 const chars=Array.from({length:str.length},(_,i)=>i);
 for(const [l,r] of bidi.getReorderSegments(str,embedding)) {
   for(let a=l,b=r;a<b;a++,b--) [chars[a],chars[b]]=[chars[b],chars[a]];
 }
 const sent=new Set();let width=0;
 for(const ch of chars) {
   const i=at.get(ch); if(sent.has(i))continue; sent.add(i);
   const obj=glyphs[i];
   obj.draw=(map.get(obj.index)||obj.segment[0])+obj.segment.slice(1);
   obj.bold=!!flags?.[obj.index];
   if(flags)doc.font(obj.bold?'bold':font);
   obj.x=width; width+=doc.widthOfString(obj.draw);
 }
 return {glyphs,width};
}
function dimensions(x) {
 if (x.length >= 33 && x.subarray(0,8).toString('hex')==='89504e470d0a1a0a' && x.subarray(12,16).toString()==='IHDR' && x.readUInt32BE(8)===13) return [x.readUInt32BE(16),x.readUInt32BE(20)];
 if (x.length<12 || x[0]!==255 || x[1]!==216) throw new TypeError('Expected a trusted PNG or JPEG');
 let i=2;
 while(i<x.length-4) {
  if(x[i++]!==255)break;
  while(x[i]===255)i++;
  const m=x[i++];
  if(m===0xda||m===0xd9||m===0||m<0xc0)break;
  if(m===0xd8||m===0x01||(m>=0xd0&&m<=0xd7))continue;
  if(i+2>x.length)break;
  const l=x.readUInt16BE(i);
  if(l<2||i+l>x.length)break;
  if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m)) {
   if(l<8)break;
   const count=x[i+7];
   if(![1,3,4].includes(count)||l!==8+3*count)break;
   return [x.readUInt16BE(i+5),x.readUInt16BE(i+3)];
  }
  i+=l;
 }
 throw new TypeError('Malformed JPEG dimensions');
}
function validate(data,lang) {
 if (!['en','he'].includes(lang) || !data || data.demo || !data[lang] || !clean(data[lang].title)) throw new TypeError('Expected a public Written Shiur');
 const {title,sections}=data[lang];
 const limit=typeof sections !== 'object' || !Array.isArray(sections) || !sections.length || sections.length>150 || sections.some(s=>!Array.isArray(s?.paragraphs)||s.paragraphs.length>175||s.paragraphs.some(x=>typeof x!=='string'||x.length>12000));
 if(limit||title.length>350||Buffer.byteLength(JSON.stringify(data[lang]))>131072) throw new RangeError('Written Shiur exceeds rendering limits');
 const imgs = [data.logo,data.portrait].map(x => {
  if(x == null || typeof x === 'string')return null; // no fetching paths or URLs
  if(!Buffer.isBuffer(x)||x.length>450000)throw new TypeError('Expected bounded trusted PNG or JPEG');
  const [w,h]=dimensions(x);
  if(w<1||h<1||w>2400||h>2400||w*h>1400000)throw new RangeError('Oversize image');
  return x;
 });
 return imgs;
}
function renderLightPdf(data,lang,imgs) {
 return new Promise((resolve,reject)=>{
  let doc;
  try {
   const he=lang==='he',langDir=he?'rtl':'ltr', e=data[lang], dir=he?'rtl':'ltr';
   doc=new PDFDocument({size:'LETTER',margin:50,compress:true,lang,autoFirstPage:false,info:{Title:e.title,Creator:'Shivti Torah'}});
   const chunks=[];let bytes=0, pages=0;
   doc.on('error',reject).on('data', b=>{bytes+=b.length;if(bytes>3*1024*1024)doc.destroy(new RangeError('PDF exceeds rendering limit'));else chunks.push(b);}).on('end',()=>resolve(Buffer.concat(chunks)));
   doc.registerFont('regular',readFileSync(join(__dirname,FONT))).registerFont('bold',readFileSync(join(__dirname,BOLD)));
   const left=50,right=562,width=512,bottom=742; let y=49;
   const colors={navy:'#18366c',ink:'#182638',muted:'#4d5d70',hair:'#b2bdcb'};
   const siteLink=link(data.hotline?.shiurId ?? data.hotlineId);
   const canonical=siteLink || (typeof data.recordingId==='string'&&/^[-A-Za-z0-9_:]{1,180}$/.test(data.recordingId) ? 'https://shivtitorah.com/recordings/'+encodeURIComponent(data.recordingId) : '');
   function page(){
    if(++pages>45)throw new RangeError('Too many PDF pages');
    doc.addPage({margins:{top:50,bottom:20,left:50,right:50}}); y=48;
    doc.font('regular').fontSize(8).fillColor(colors.muted).text(String(pages),left,762,{width,align:'center',lineBreak:false});
   }
   function style(size,font,color){doc.font(font).fontSize(size).fillColor(color);}
   function wrap(str,w) {
    const lines=[]; let line='', lineW=0; const ws=doc.widthOfString(' ');
    for(const word of str.match(/\S+/gu)||[]){
     const ww=doc.widthOfString(word);
     if(ww<=w) {
      if(line && lineW+ws+ww>w){lines.push(line);line='';lineW=0;}
      if(line){line+=' ';lineW+=ws;}
      line+=word;lineW+=ww;continue;
     }
     if(line){lines.push(line);line='';lineW=0;}
     for(const {segment} of seg.segment(word)){
      const sw=doc.widthOfString(segment);
      if(line&&lineW+sw>w){lines.push(line);line='';lineW=0;}
      line+=segment;lineW+=sw;
     }
    }
    if(line)lines.push(line);return lines;
   }
   function richLines(str,max,font) {
    if(!/\*\*[^*\r\n]+\*\*/u.test(str))return null;
    let plain='',flags=[],end=0;
    const put=(x,b)=>{plain+=x;for(let i=0;i<x.length;i++)flags.push(b);};
    for(const m of str.matchAll(/\*\*([^*\r\n]+)\*\*/gu)){
     put(str.slice(end,m.index),false);put(m[1],true);end=m.index+m[0].length;
    }
    put(str.slice(end),false);
    const lines=[];let text='',mark=[],used=0;
    doc.font(font);const gap=doc.widthOfString(' ');
    const flush=()=>{if(text)lines.push({text,flags:mark});text='';mark=[];used=0;};
    for(const m of plain.matchAll(/\S+/gu)){
     const word=m[0],f=flags.slice(m.index,m.index+word.length);
     const parts=[...seg.segment(word)].map(({segment,index})=>{
      doc.font(f[index]?'bold':font);return {segment,index,w:doc.widthOfString(segment)};
     });
     const w=parts.reduce((total,g)=>total+g.w,0);
     if(w<=max){
      if(text&&used+gap+w>max)flush();
      if(text){text+=' ';mark.push(false);used+=gap;}
      text+=word;mark.push(...f);used+=w;
     }else{
      if(text)flush();
      for(const g of parts){
       if(text&&used+g.w>max)flush();
       text+=g.segment;mark.push(...f.slice(g.index,g.index+g.segment.length));used+=g.w;
      }
     }
    }
    flush();return lines;
   }
   function paragraph(str,{size=11,font='regular',color=colors.ink,d=dir,start=left,max=width,after=8,url,emphasis=false}={}){
    str=clean(str);if(!str)return;
    style(size,font,color); const lines=(emphasis&&richLines(str,max,font))||wrap(str,max).map(text=>({text})), h=size*1.47;
    for(const {text:line,flags} of lines){
     if(y+h>bottom){page();style(size,font,color);}
     if(d==='rtl'||rtlChars.test(line)||flags){
      const p=placements(doc,line,d,flags,font), x=d==='rtl'?start+max-p.width:start;
      doc.addContent(`/Span << /ActualText <${logicalHex(line)}> >> BDC`);
      for(const g of p.glyphs){if(flags)doc.font(g.bold?'bold':font);doc.text(g.draw,x+g.x,y,{lineBreak:false});}
      doc.addContent('EMC');
      if(url)doc.link(x,y,p.width,h,url);
     } else {
      doc.text(line,start,y,{lineBreak:false});
      if(url)doc.link(start,y,doc.widthOfString(line),h,url);
     }
     y+=h;
    }
    y+=after;
   }
   page();
   if(imgs[0])doc.image(imgs[0],he?right-35:left,43,{fit:[34,34],align:'center',valign:'center'});
   paragraph(he?'שבתי תורה':'SHIVTI TORAH',{size:13,font:'bold',color:colors.navy,start:(!he&&imgs[0])?left+43:left,max:imgs[0]?width-43:width,after:2});
   paragraph(he?'שיעור כתוב':'WRITTEN SHIUR',{size:9,color:colors.muted,start:(!he&&imgs[0])?left+43:left,max:imgs[0]?width-43:width,after:8});
   doc.moveTo(left,y).lineTo(right,y).lineWidth(1).strokeColor(colors.navy).stroke(); y+=13;
   const portrait=imgs[1], heroStart=(!he&&portrait)?left+67:left,heroW=portrait?width-67:width;
   if(portrait)doc.image(portrait,he?right-55:left,y,{fit:[55,65],align:'center',valign:'center'});
   const heroY=y;
   paragraph(e.title,{size:22,font:'bold',color:colors.navy,start:heroStart,max:heroW,after:4});
   paragraph([e.rabbi??data.rabbi,e.series??data.series??data.folder,e.date??data.date].map(clean).filter(Boolean).join(' · '),{size:10,color:colors.muted,start:heroStart,max:heroW,after:4});
   if(data.unreviewed===true)paragraph(he?'עיבוד כתוב שטרם נבדק':'Written adaptation · Not reviewed',{size:9,color:colors.muted,start:heroStart,max:heroW,after:4});
   if(portrait) y=Math.max(y,heroY+69);
   if(siteLink){
    paragraph((he?'מספר שיעור בקו שבתי: ':'Shivti hotline ID: ')+siteLink.split('/').at(-1),{size:9,color:colors.muted,after:1});
   }
   if(canonical)paragraph(canonical,{d:'ltr',size:9,color:colors.navy,url:canonical,after:6});
   doc.moveTo(left,y).lineTo(right,y).lineWidth(.6).strokeColor(colors.hair).stroke();y+=13;
   for(const s of e.sections) {
    if(y+50>bottom)page();
    paragraph(s.heading,{size:13,font:'bold',color:colors.navy,after:4});
    for(const p of s.paragraphs)paragraph(p,{emphasis:he&&e.seferStyle===true});
   }
   if(Array.isArray(e.sources)&&e.sources.length){
    paragraph(he?'מראי מקומות':'Mareh Mekomos',{size:12,font:'bold',color:colors.navy});
    for(const s of e.sources.slice(0,75)){
     let url;try{const u=new URL(s?.url); if(s?.verified===true&&u.protocol==='https:'&&['hebrewbooks.org','www.hebrewbooks.org','beta.hebrewbooks.org'].includes(u.hostname)&&!u.username&&!u.password&&!u.port)url=u.href;}catch{}
     paragraph(s?.label,{size:9,color:colors.muted,url});
    }
   }
   doc.end();
  } catch(err) {if(doc)doc.destroy();reject(err);}
 });
}
// The caller must select the current published canonical edition; never accept arbitrary HTTP PDF input.
function createLightWrittenPdf() {
 let active; const cache=new Map();
 return async function render(data,lang) {
  const imgs=validate(data,lang);
  const small={ [lang]:data[lang], recordingId:data.recordingId, hotline:data.hotline, hotlineId:data.hotlineId, rabbi:data.rabbi, series:data.series, folder:data.folder,date:data.date, unreviewed:data.unreviewed };
  const h=createHash('sha256').update(JSON.stringify([lang,small,imgs.map(x=>x?.length||0)]));
  const key=h.update(imgs[0]||'').update(imgs[1]||'').digest('hex');
  if(cache.has(key))return Buffer.from(cache.get(key));
  if(active&&active.key!==key)throw new PdfBusy('Another edition is rendering');
  if(!active){
   const task=new Promise(r=>setImmediate(r)).then(()=>renderLightPdf(small,lang,imgs));
   active={key, task};
   task.then(b=>{cache.set(key,b);if(cache.size>5)cache.delete(cache.keys().next().value);}).finally(()=>{if(active?.task===task)active=null;}).catch(()=>{});
  }
  return Buffer.from(await active.task);
 };
}
module.exports={createLightWrittenPdf,PdfBusy};
