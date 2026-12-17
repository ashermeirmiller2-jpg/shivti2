import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareWrittenRequest,draftWrittenShiur,validateWrittenDraft} from './draft-written-shiur.mjs';
import {renderWrittenShiur} from './written-shiur.mjs';
const input={version:2,status:'ready',reviewed:true,recordingId:'test-124',paragraphs:['Synthetic transcript only. שאלה ותשובה.'],sources:[{label:'Reviewed citation',url:'https://hebrewbooks.org/pdfpager.aspx?req=123&st=&pgnum=45',verified:true},{label:'Unverified link',url:'https://www.sefaria.org',verified:true}]};
const value={en:{title:'A synthetic English edition',sections:[{paragraphs:['A question and its answer.'],citationIds:[1,2]}]},he:{title:'שיעור לדוגמה',sections:[{paragraphs:['שאלה ותשובה.'],citationIds:[1]}]}};
test('blocks excerpts, missing text and non-reviewed transcripts',()=>{
 for(const wrong of [{status:'excerpt'},{reviewed:false},{paragraphs:['[No transcription for this section.]']}]){
  assert.throws(()=>prepareWrittenRequest({...input,...wrong}),/must be reviewed/);
 }
});
test('sends only text and safe citation labels, and returns only a private unreviewed draft',async()=>{
 const result=await draftWrittenShiur(input,{apiKey:'unit-test-stub-key',request:async(url,opts)=>{
  assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');
  assert.match(opts.body,/approvedSpokenParagraphs/);
  assert.doesNotMatch(opts.body,/inlineData|audio\/|www\.sefaria\.org|pdfpager/);
  return {ok:true,json:async()=>({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(value)}]}}]})};
 }});
 assert.equal(result.status,'needs_review');
 assert.equal(result.written.en.reviewed,false);
 assert.match(result.written.en.sources[0].url,/hebrewbooks.org/);
 assert.equal(result.written.en.sources[1].url,undefined);
});
test('rejects invented source ids and requires Hebrew script',()=>{
 assert.throws(()=>validateWrittenDraft({...value,en:{...value.en,sections:[{paragraphs:['Test'],citationIds:[5]}]}},input.sources),/unknown source/);
 assert.throws(()=>validateWrittenDraft({...value,he:{...value.he,sections:[{paragraphs:['English instead']}] }},input.sources),/lacks Hebrew/);
});
test('branded PDF template uses RTL, escapes text, and only includes verified details',()=>{
 const editions=validateWrittenDraft(value,input.sources);
 const doc=renderWrittenShiur({...editions,he:{...editions.he,sections:[{paragraphs:['שאלה <img>']}]},hotline:{number:'209-774-4884',shiurId:'7767311',verified:true}},'he');
 assert.match(doc,/lang="he" dir="rtl"/);assert.match(doc,/&lt;img&gt;/);assert.match(doc,/7767311/);
});
