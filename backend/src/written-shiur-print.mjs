/** Print using the browser (or a PDF service configured to respect @page). */
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const sameOriginAsset = value => typeof value === 'string' && /^(?:\/|\.\/)?(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|webp)$/i.test(value) ? value : '';
const text = value => typeof value === 'string' ? value.trim() : '';
const sourceURL = value => {
  try { const u = new URL(value); return u.protocol === 'https:' && ['hebrewbooks.org','www.hebrewbooks.org','beta.hebrewbooks.org'].includes(u.hostname) && !u.port && !u.username && !u.password ? u.href : ''; }
  catch { return ''; }
};
const labels = {
  en: {brand:'Shivti Torah',kind:'Written Shiur', demo:'Design sample · Not a rabbi’s shiur', credit:'Adapted from the recorded shiur', sources:'Mareh Mekomos', phone:'Shivti hotline', enter:'Enter shiur ID', page:'Page',online:'Listen on Shivti'},
  he: {brand:'שבתי תורה',kind:'שיעור בכתב', demo:'דוגמת עיצוב בלבד · לא שיעור של רב', credit:'מעובד מתוך השיעור המוקלט', sources:'מראי מקומות', phone:'קו שבתי', enter:'הקלידו קוד שיעור', page:'עמוד',online:'להאזנה באתר שבתי'}
};
const css = `
:root { color-scheme: light; --navy:#18366c; --ink:#182638; --muted:#4d5d70; --hair:#b2bdcb; }
* { box-sizing:border-box; }
@page {
  size:Letter;
  margin: 0.68in 0.77in 0.7in;
  @bottom-center { direction:ltr; content: counter(page) ' / ' counter(pages); color:#37465a; font:9pt Arial,sans-serif; }
}
body { color:var(--ink); margin:0; background:#fff; font:11.8pt/1.58 Georgia,"Noto Serif Hebrew",serif; }
body[dir="rtl"] { font:12pt/1.74 "Noto Serif Hebrew",Georgia,serif; }
.mast { display:flex; align-items:center; gap:12pt; padding-block-end:10pt; border-block-end:1.4pt solid var(--navy); }
.logo { width:43pt; height:43pt; object-fit:contain; }
.brand { font:700 15pt/1.12 Arial,"Noto Sans Hebrew",sans-serif; color:var(--navy); }
.kind,.meta,.notice,.credit,.hotline { font-family:Arial,"Noto Sans Hebrew",sans-serif; }
.kind { color:var(--muted); font-size:9pt; letter-spacing:.1em; text-transform:uppercase; margin-block-start:3pt; }
[dir="rtl"] .kind { letter-spacing:normal; }
.hero { display:flex; align-items:flex-start; gap:18pt; margin-block:24pt 17pt; break-inside:avoid; }
.hero-copy { flex:1; min-width:0; }
h1 { color:var(--navy); font-weight:700; font-size:30pt; line-height:1.16; margin:0 0 9pt; overflow-wrap:anywhere; }
body[dir="rtl"] h1 { line-height:1.3; }
.portrait { width:75pt; height:90pt; flex:none; object-fit:cover; object-position:center 30%; border:1px solid var(--hair); border-radius:3pt; }
.meta { color:var(--ink); font-size:10.5pt; font-weight:700; }
.credit,.notice { color:var(--muted); font-size:8.5pt; margin-block-start:6pt; }
.notice { display:inline-block; padding:1.5pt 5pt; border:.6pt solid var(--hair); border-radius:2pt; }
main { border-block-start:.6pt solid var(--hair); padding-block-start:12pt; }
p { margin:0 0 10pt; orphans:3; widows:3; overflow-wrap:anywhere; }
h2 { color:var(--navy); font-size:15pt; line-height:1.3; margin:14pt 0 6pt; break-after:avoid; }
.sources { margin-block-start:14pt; padding-block-start:1pt; border-block-start:.6pt solid var(--hair); }
.sources ul { margin-block:0 8pt; padding-inline-start:18pt; font-size:10pt; }
.sources li { break-inside:avoid; margin-block-end:3pt; }
a { color:inherit; text-decoration:underline; text-underline-offset:2px; }
.hotline { margin-block-start:16pt; border-block-start:.8pt solid var(--navy); padding-block-start:8pt; color:var(--muted); font-size:9pt; break-inside:avoid; }
bdi { white-space:nowrap; }
@media screen { body { padding:clamp(16px,5vw,54px); max-width:850px; margin-inline:auto; } }
@media print { .no-print { display:none !important; } }
`;
export function renderWrittenShiur(data, language='en', options={}) {
  if (!Object.hasOwn(labels, language)) throw new TypeError('Expected en or he');
  const edition=data?.[language];
  if (!edition || !text(edition.title) || !Array.isArray(edition.sections)) throw new TypeError('Missing Written Shiur edition');
  const l=labels[language], rtl=language==='he', photo=sameOriginAsset(data.portrait), logo=sameOriginAsset(options.logoPath || './shivti-logo.png');
  const number=text(data.hotline?.number), id=text(data.hotline?.shiurId);
  const hotline=data.hotline?.verified===true && /^[+()0-9 .-]{7,24}$/.test(number) && /^\d{1,16}$/.test(id);
  const recordingID=text(data.recordingId);
  const online=/^[-A-Za-z0-9_:]{1,180}$/.test(recordingID)?'https://shivtitorah.com/recordings/'+encodeURIComponent(recordingID):'';
  const meta=[text(edition.rabbi ?? data.rabbi),text(edition.series ?? data.series),text(edition.date ?? data.date)].filter(Boolean);
  const sections=edition.sections.map(s=>`<section>${text(s.heading)?`<h2>${escape(s.heading)}</h2>`:''}${(s.paragraphs || []).map(p=>`<p>${escape(p)}</p>`).join('')}</section>`).join('');
  const sources=(edition.sources||[]).map(s=>{
    const u=s.verified===true?sourceURL(s.url):''; const title=text(s.label);
    return title?`<li>${u?`<a href="${escape(u)}">${escape(title)}</a>`:escape(title)}</li>`:'';
  }).join('');
  return `<!doctype html>
<html lang="${language}" dir="${rtl?'rtl':'ltr'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(edition.title)} | ${l.brand}</title><style>${css}</style></head>
<body dir="${rtl?'rtl':'ltr'}">
<header>
<div class="mast">${logo?`<img class="logo" src="${escape(logo)}" alt="">`:''}<div><div class="brand">${l.brand}</div><div class="kind">${l.kind}</div></div></div>
<div class="hero"><div class="hero-copy"><h1>${escape(edition.title)}</h1>
${meta.length?`<div class="meta">${meta.map(x=>`<bdi>${escape(x)}</bdi>`).join(' · ')}</div>`:''}
${data.demo?`<div class="notice">${l.demo}</div>`:`<div class="credit">${l.credit}</div>`}</div>
${photo?`<img class="portrait" src="${escape(photo)}" alt="${escape(edition.rabbi ?? data.rabbi)}">`:''}</div>
</header>
<main aria-label="${l.kind}">${sections}${sources?`<section class="sources"><h2>${l.sources}</h2><ul>${sources}</ul></section>`:''}</main>
${(hotline||online)?`<footer class="hotline">${hotline?`${l.phone}: <bdi dir="ltr">${escape(number)}</bdi> · ${l.enter}: <bdi dir="ltr">${escape(id)}</bdi>`:''}${hotline&&online?' · ':''}${online?`<a href="${escape(online)}">${l.online}</a>`:''}</footer>`:''}
</body></html>`;
}
