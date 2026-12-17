const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const topics=require('../src/lib/torah-topics');
const {classify,portions,portionNumbers,festivals}=topics;
const typescript=(p,imports)=>{
 const result=ts.transpileModule(fs.readFileSync(__dirname+'/../src/lib/'+p+'.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 const exports={};
 new Function('exports','require',result.outputText)(exports,id=>imports[id]);return exports;
};
const {buildCatalog}=typescript('category-catalog',{
 './generated-transcript-availability':{transcriptSubjects:{}},
 './torah-topics':topics,
 '../../backend/src/holiday-matching':require('../backend/src/holiday-matching'),
});
const categories=[{id:'p',name:'Parsha'}, {id:'h',name:'Holidays'}, {id:'gem',name:'Gemara'}, {id:'kid',name:'Kiddushin',parentId:'gem'},
 ...portions.map(([name],i)=>({name,id:'p'+i,parentId:'p'})),
 ...Object.keys(festivals).map(name=>({name,id:name,parentId:'h'}))];
assert.equal(portions.length,54);
for(const [i,names] of portions.entries()){
 for(const alias of names)assert.deepEqual(portionNumbers('Parshas '+alias),[i],alias);
}
assert.deepEqual(portionNumbers('Parshas Matos–Masei'),[41,42]);
assert.deepEqual(portionNumbers('פרשת תזריע מצורע'),[26,27]);
assert.deepEqual(portionNumbers('Shemini Atzeres'),[]);
assert.deepEqual(portionNumbers('The Torah says בא אל פרעה'),[]);
assert.deepEqual(portionNumbers('Parshas Noach'),[1]);
assert.equal(classify({paragraphs:['A passing mention of tzedakah and Pesach.']}).theme,undefined);
const topicsFromSpeech=classify({paragraphs:['This week’s parsha is פרשת ויגש. '+('Our tefillah is important. We should daven with care. '.repeat(12))+'Pesach.']});
assert.equal(topicsFromSpeech.theme,'Tefillah');
assert.equal(topicsFromSpeech.festival,undefined);
assert.deepEqual(topicsFromSpeech.portions,[10]);
const base=[
 {id:'a',categoryId:'kid',title:'Kiddushin 5 — Parshas Vayera',recordedDateLabel:'Parshas Vayera'},
 {id:'b',categoryId:'kid',title:'Parshas Matos-Masei'},
 {id:'c',title:'A quiet moment',folderPath:[{name:'Speaker'},{name:'Parshas Yisro'}]},
 {id:'d',title:'Pesach 5786'},
 {id:'e',title:'Kiddushin',recordedDateLabel:'Vayigash'},
 {id:'f',title:'Everything',parshaName:'Noach'},
 {id:'g',title:'Some text',categoryId:'p4'},
 {id:'h',title:'More text',categoryId:'gem'}
];
const m=buildCatalog({categories,recordings:[...base,base[1]],thisWeekParsha:['Vayigash']},{h:topicsFromSpeech});
assert.equal(m.portionMap.size,54);
assert.deepEqual(m.items('p').map(r=>r.id),['b','c','f','g','h']);
assert.equal(m.items('p41').length,1);assert.equal(m.items('p42').length,1);
assert.equal(m.items('gem').length,3);assert.equal(m.items('kid').length,2);
assert.equal(m.items('h').length,1);assert.equal(m.items('Pesach').length,1);
assert.equal(m.items('study-theme-tefillah')[0].id,'h');assert(m.current.has(10));
console.log('54 parshiyos, aliases, topic evidence, manual membership, date exclusions and deduplication passed');
