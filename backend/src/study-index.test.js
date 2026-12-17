const {test}=require('node:test'),assert=require('node:assert/strict');
const {createStudyIndex}=require('./study-index');
test('only full published packets, safe IDs, bounded files and cached lookup',async()=>{
 let calls=0;
 const lookup=createStudyIndex(async url=>{calls++;return url.includes('availability')?{body:{content:Buffer.from('const available = new Set<string>(["one","../bad","missing","large"]);').toString('base64')}}:{body:[{name:'one.json',sha:'a'.repeat(40),size:50,type:'file'},{name:'excerpt.json',sha:'b'.repeat(40),size:50,type:'file'},{name:'large.json',sha:'a'.repeat(40),size:99999999,type:'file'}]};});
 const result=await lookup();assert.deepEqual(result.entries.map(e=>e.id),['one']);assert.equal(await lookup(),result);assert.equal(calls,2);
});
