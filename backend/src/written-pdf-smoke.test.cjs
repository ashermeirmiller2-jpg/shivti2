'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createLightWrittenPdf}=require('./lightweight-written-pdf.cjs');
const render=createLightWrittenPdf();
const data={recordingId:'syntheticStagedProof',unreviewed:true,rabbi:'Sample',series:'5786 · Shmuzin',
 hotline:{shiurId:'12345678',verified:true},logo:fs.readFileSync(path.join(__dirname,'written-pdf-shivti-logo.png')),
 en:{title:'Sample shiur',sections:[{paragraphs:['The saved English paragraph.']}]},
 he:{title:'שיעור לדוגמה',sections:[{heading:'א] הפתיחה',paragraphs:['הקובץ מציג את הנוסח העדכני.']}]},
};
test('renders both languages as real PDF and invalidates only changed language',async()=>{
 const e=await render(data,'en'),h=await render(data,'he');
 for(const x of [e,h]){assert.match(x.subarray(0,6).toString(),/^%PDF-/);assert.ok(x.length>5000);}
 const edited={...data,en:{...data.en,sections:[{paragraphs:['A newly saved correction.']}]}};
 assert.deepEqual(await render(edited,'he'),h);
 assert.notDeepEqual(await render(edited,'en'),e);
 assert.match(e.toString('latin1'),/https:\/\/shivtitorah.com\/12345678/);
});
