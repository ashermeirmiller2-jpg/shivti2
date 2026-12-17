// Canonical keys follow the public category routes, in Torah order.
const portions = [
  "bereshit|bereshis|bereishis|בראשית|bereishit|breishis|bereishith",
  "noach|noah|נח",
  "lech lecha|לך לך|lech lecho|lekh lekha|lech licha",
  "vayera|vayeira|וירא|vayeiro",
  "chayei sara|chayei sarah|chayei soro|חיי שרה|chaye sara|chayai sarah",
  "toldot|toldos|תולדות|toldois|toldoth",
  "vayetzei|vayeitzei|ויצא|vayetze|vayeitze|vayaitzei",
  "vayishlach|וישלח",
  "vayeshev|vayeishev|וישב",
  "miketz|mikeitz|מקץ|mikets|mikeits|mikaitz",
  "vayigash|ויגש",
  "vayechi|ויחי|vaychi|vayechy",
  "shemot|shemos|שמות|shmos|shemoth",
  "vaera|וארא|vaeira|va eira",
  "bo|בא",
  "beshalach|בשלח|bshalach",
  "yitro|yisro|יתרו|yisroh|yithro",
  "mishpatim|משפטים",
  "terumah|תרומה|teruma|trumah",
  "tetzaveh|tetzave|תצוה|titzaveh",
  "ki tisa|כי תשא|ki sisa|ki tissa|ki sissa|ki sisah",
  "vayakhel|ויקהל|vayakheil",
  "pekudei|פקודי|pekuday|pekude",
  "vayikra|ויקרא",
  "tzav|צו|tsav",
  "shmini|shemini|שמיני",
  "tazria|תזריע|tazriah",
  "metzora|מצורע|metzorah",
  "achrei mot|acharei mot|אחרי מות|acharei mos|achrei mos|achrei|acharei",
  "kedoshim|קדושים",
  "emor|אמור",
  "behar|בהר|b har",
  "bechukotai|bechukosai|בחוקותי|bechukosay|bechukotay|בחוקתי",
  "bamidbar|במדבר",
  "naso|נשא|nasso",
  "behaalotcha|behaaloscha|beha alotecha|בהעלותך|behaalosecha|behaalotecha|behaloscha|behalotecha|behaloscho",
  "shlach|shelach|שלח|shelach lecha|shlach lecha|shlach licha",
  "korach|korah|קרח",
  "chukat|chukas|חוקת|chukkas|chukkat",
  "balak|בלק",
  "pinchas|pinchos|פינחס|פנחס",
  "matot|matos|מטות|mattos|mattot",
  "masei|מסעי|massei|masey",
  "devarim|דברים|dvarim",
  "vaetchanan|va eschanan|ואתחנן|vaeschanan|vaethanan|vaetchanon|vaeschanon",
  "eikev|עקב|ekev|aikev",
  "reeh|re eh|ראה|reah",
  "shoftim|שופטים",
  "ki teitzei|ki seitzei|כי תצא|ki seitze|ki teitze|ki tetze|ki tetzei|ki sezei",
  "ki tavo|ki savo|כי תבוא|ki savoh|ki sovoh",
  "nitzavim|נצבים|nitsavim|ניצבים",
  "vayeilech|וילך|vayelech|vayelekh",
  "haazinu|ha azinu|האזינו|hazinu",
  "vezot haberakhah|vezos haberachah|וזאת הברכה|vezos habracha|vezot habracha|vzos habracha|vzos haberacha|vezos haberacha|vezot haberacha|v zot haberachah",
].map(row=>row.split('|'));
const books=['Bereishis','Shemos','Vayikra','Bamidbar','Devarim'];
const themes = {
 'Leadership & Responsibility':'leadership|what it takes to lead|leader|leaders|shepherd|shaliach|responsibility|מנהיג|מנהיגות|אחריות|שליחות|רועה צאן|מנהיג ישראל',
 'Making Good Decisions':'making decisions|decisions|taking advice|trust ourselves|ask for advice|seeking advice|good judgment|שואל עצה|לקבל עצה|להתייעץ|שיקול הדעת|בחירה חפשית|בחירה חופשית',
 'Using Time Well':'waste time|wasting time|waste your time|maximize the time|make time|use your time|time management|ביטול זמן|ביטול תורה|ניצול הזמן|לבטל את הזמן',

 'Matan Torah':'matan torah|mattan torah|aseres hadibros|aseret hadibrot|har sinai|at sinai|מתן תורה|הר סיני|מעמד הר סיני|עשרת הדברות|עשרת הדיברות',
 'Yetzias Mitzrayim':'yetzias mitzrayim|yetziat mitzrayim|the exodus|the plagues|kriyas yam suf|יציאת מצרים|עשר מכות|עשרת המכות|קריעת ים סוף|יצאו ממצרים',
 'Mishkan & Mikdash':'mishkan|mizbeach|mikdash|korbanos|korbanot|the altar|משכן|מזבח|בית המקדש|קרבנות',
 'Yosef & His Brothers':'yosef and his brothers|mechiras yosef|yosef hatzaddik|yosef hatzadik|יוסף הצדיק|מכירת יוסף|יוסף ואחיו|יוסף ואחים|יוסף ובנימין',
 'Elul':'elul|אלול|ימי הסליחות|selichos|selichot',
 'Kavod & Respect':'kavod|showing respect|honoring|honour|כבוד הבריות|כבוד התורה|לכבד|כיבוד|מורא רבך',
 'Judging Favorably':'dan lekaf zechus|dan lkaf zechus|judging favorably|judging favourably|לכף זכות|דן לכף זכות|לדון לכף זכות',
 'Emunah & Bitachon':'emunah|emuna|bitachon|bitochon|faith|belief|everything is for our good|כל מה דעביד רחמנא|אמונה שלמה|הכל לטובה|השגחה|hishtadlus|השתדלות|trust in hashem|hashgacha|אמונה|בטחון|ביטחון|השגחה פרטית',
 'Tefillah':'tefillah|tefila|tefillos|davening|daven|shemoneh esrei|prayer|תפילה|תפלה|תפילות|שמונה עשרה|להתפלל',
 'Torah Learning':'sugya|sugyos|סוגיא|סוגיות|לימוד תורה|talmud torah|limud hatorah|ameilus|learning torah|learning gemara|learning in yeshiva|learn a sugya|סדרי הישיבה|סדרי לימוד|chavrusa|hasmadah|learning seder|learn torah|תלמוד תורה|לימוד התורה|עמלות|ללמוד תורה|התמדה|חברותא|עסק התורה|קביעות עתים',
 'Middos':'middos|middot|character traits|arrogance|humility|anger|jealousy|patience|מידות|מדות|ענוה|ענווה|גאוה|גאווה|קנאה|כעס|סבלנות',
 'Chesed & Giving':'chesed|chessed|kindness|giving to others|tzedakah|tzedaka|hospitality|חסד|צדקה|הכנסת אורחים|ביקור חולים|לעזור',
 'Gratitude':'hakaras hatov|hakarat hatov|gratitude|grateful|thankfulness|הכרת הטוב|להודות|כפוי טובה|הודאה',
 'Teshuvah':'teshuva|teshuvah|repentance|viduy|kapparah|תשובה|בעל תשובה|חרטה|וידוי|כפרה',
 'Shabbos':'shabbos|shabbat|shabbes|shabbas|melacha|שבת|לשבות|מלאכות שבת|קידוש היום',
 'Halacha':'halacha|halachic|halachos|halakha|halachot|psak|הלכה|הלכות|פסק הלכה|שו״ת|פוסקים|שולחן ערוך',
 'Speech & Lashon Hara':'lashon hara|loshon hora|lashon hora|loshon hara|power of speech|gossip|shemiras halashon|לשון הרע|דיבור|שמירת הלשון|רכילות|כח הדיבור',
 'Family & Chinuch':'chinuch|parenting|marriage|raising children|shalom bayis|shalom bayit|kibbud av|חינוך|שלום בית|כיבוד אב|כיבוד הורים|זוגיות',
 'Simcha':'simcha|simchah|happiness|joy|שמחה|לשמוח|בשמחה|שמח',
 'Ahavas Yisrael':'ahavas yisrael|ahavat yisrael|bein adam lachaveiro|unity|achdus|אהבת ישראל|אחדות|בין אדם לחבירו|בין אדם לחברו|שנאת חינם|ואהבת לרעך',
 'Growth & Avodas Hashem':'avodas hashem|avodat hashem|personal growth|learning מוסר|learning mussar|לימוד המוסר|חשבון הנפש|aspirations|שאיפות|שאיפה|self improvement|growing in torah|yetzer hara|עבודת השם|עבודת ה|יצר הרע|להתעלות|עלייה רוחנית|עבודת המידות',
 'Geulah & Galus':'geulah|geula|galus|exile|into exile|redemption|mashiach|moshiach|גאולה|גלות|משיח',
 'Kiddushin':'kiddushin|kidushin|קידושין|האשה נקנית',
};
const festivals={
 'Chanukah':'chanukah|chanuka|hanukkah|חנוכה|חנכה',
 'Purim':'purim|megillas esther|פורים|מגילת אסתר',
 'Pesach':'pesach|passover|leil haseder|פסח|ליל הסדר',
 'Shavuot':'shavuos|shavuot|חג השבועות',
 'Sukkot':'sukkos|sukkot|סוכות',
 'Rosh Hashanah':'rosh hashana|rosh hashanah|ראש השנה',
 'Yom Kippur':'yom kippur|יום כיפור|יום הכיפורים',
 'Tisha B’Av':'tisha bav|תשעה באב',
 'Lag BaOmer':'lag baomer|לג בעומר',
 'Tu Bishvat':'tu bishvat|טו בשבט',
 'Shemini Atzeret & Simchat Torah':'simchas torah|simchat torah|shemini atzeres|shemini atzeret|שמחת תורה|שמיני עצרת'
};
function clean(s){
 return String(s||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/['’‘״׳"`]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
const aliases=new Map();
portions.forEach((names,i)=>names.forEach(n=>aliases.set(clean(n),i)));
const markers=new Set(['parsha','parshas','parshat','parshah','parashat','parashas','parashah','parasha','פרשת','פרשה','בפרשת','פרשיות','לפרשת']);
function portionNumbers(value,opening=false){
 const words=clean(value).split(' '),found=new Set();
 for(let i=0;i<words.length;i++){
   const pair=words[i]+' '+words[i+1];
   const triple=pair+' '+words[i+2];
   const term=aliases.has(triple)?triple:aliases.has(pair)?pair:words[i];
   const n=aliases.get(term);
   if(n===undefined)continue;
   const explicit=markers.has(words[i-1])||markers.has(words[i-2])&&['is','of','של'].includes(words[i-1]);
   const attached=found.has(n-1)&&aliases.get(words[i-1])===n-1;
   const simple=i===0&&(words.length===1||/^\d/.test(words[1])||/^[^\s:–—-]+\s*[:–—-]/u.test(String(value).trim()));
   if(opening&&!explicit&&!attached)continue;
   if(!explicit&&!simple&&!attached&&['bo','בא','נח','ראה','שלח','דברים','עקב','אמור','צו','וישב','וירא','ויצא','וילך','אחרי','achrei','acharei'].includes(term))continue;
   if(n===25&&['atzeres','atzeret','עצרת'].includes(words[i+1]))continue;
   if(['sefer','ספר','chumash','חומש'].includes(words[i-1])&&[0,12,23,33,43].includes(n))continue;
   found.add(n);
 }
 return [...found];
}
const rules=Object.entries({...themes,...festivals}).map(([name,terms])=>{
 const names=terms.split('|').map(clean).map(term=>/[א-ת]/.test(term)?'ו?[בכלמהש]?'+term:term);
 return {name,re:new RegExp('(?:^| )(?:'+names.join('|')+')(?= |$)','gu')};
});
// Strong, distributed evidence matters more than a passing mention. Only a
// compact set of tags is sent to the browser, never the body of the transcript.
function classify(packet){
 const editions=Object.values(packet.written||{}).concat(Object.values(packet.writtenDraft||{})).filter(Boolean);
 const titles=editions.map(e=>e.title||'');
 const headings=clean(editions.flatMap(e=>(e.sections||[]).map(s=>s.heading||'')).join(' '));
 const title=clean(titles.join(' '));
 const body=clean(packet.paragraphs.join(' '));
 const selected=new Set(titles.flatMap(t=>portionNumbers(t)));
 if(!selected.size){
   const opening=portionNumbers(body.slice(0,450),true);
   if(opening.length){selected.add(opening[0]);if(opening[1]===opening[0]+1)selected.add(opening[1])}
 }
 // Compare the opening, development and takeaway of the shiur. Cap
 // repeated words in one passage so a digression cannot dominate by volume.
 const scores=[];
 const takeaway=body.slice(-Math.max(280,Math.floor(body.length*.17)));
 const lesson=/(?:lesson is|we learn from|take away|take out of|our avodah|the point is|what we learn|the לימוד|לומדים מזה|מה למדנו|צריכים ללמוד|יוצא מזה|we should)/gu;
 const conclusions=Array.from(body.matchAll(lesson),m=>body.slice(m.index,m.index+225)).join(' ');
 for(const {name,re} of rules){
   const bins=Array(8).fill(0),variants=new Set();
   for(const m of body.matchAll(re)){
     bins[Math.floor(8*m.index/body.length)]++;
     variants.add(m[0].trim());
   }
   const spread=bins.filter(Boolean).length;
   const depth=bins.reduce((sum,n)=>sum+Math.min(n,2),0);
   const inTitle=!!title.match(re),sections=(headings.match(re)||[]).length;
   const conclusion=!!conclusions.match(re),ending=!!takeaway.match(re);
   // A single reference, including in a title, is not enough to
   // establish the central lesson when there is a full transcript.
   const supported=spread>=3&&depth>=6 || spread>=2&&(sections||inTitle||conclusion||ending&&depth>=4);
   const editorial=inTitle&&(sections||depth>0);
   if(!(ending&&conclusion&&depth>=2)&&!supported&&!editorial&&!(name in festivals&&inTitle))continue;
   const score=spread*3+depth+Math.min(variants.size,4)*2+
     (ending?5:0)+(conclusion?10:0)+(inTitle?12:0)+Math.min(sections,3)*3;
   scores.push({name,score,supported});
 }
 scores.sort((a,b)=>b.score-a.score);
 const best=scores.find(x=>x.name in themes);
 const festival=scores.find(x=>x.name in festivals);
 return {portions:[...selected],theme:best?.name,festival:festival?.name};
}
function titleSubject(title){
 const normalized=clean(title);
 if(!normalized)return undefined;
 const strong=rules.filter(({name,re})=>name in themes&&normalized.match(re));
 return strong.length===1?strong[0].name:undefined;
}
module.exports={portions,books,themes,festivals,clean,portionNumbers,classify,titleSubject};
