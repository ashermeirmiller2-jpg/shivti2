import { memo, useMemo, useRef, useState } from 'react';
import { Link } from 'expo-router';
import { apiUrl } from '@/lib/public-recordings';
import { fetchPublicJson } from '@/lib/public-api-cache';

import { getInstantFolder } from '@/lib/instant-catalog';

type Speaker = {id:string; name:string; photoUrl?:string|null};
const parts = (name:string) => name.trim().replace(/^(?:ha)?(?:rav|rabbi|reb|r\.?)\s+/i,'').split(/\s+/);
const surname = (s:Speaker) => parts(s.name).slice(-1)[0];

const Portrait = memo(function Portrait({speaker:s}:{speaker:Speaker}) {
  const [broken,setBroken] = useState('');
  const prepare = () => { if (!getInstantFolder(s.id)) void fetchPublicJson('/api/recordings/folder/'+encodeURIComponent(s.id)).catch(()=>{}); };
  const initials = parts(s.name).filter((_,i,a)=>!i || i===a.length-1).map(w=>w[0]).join('').toUpperCase();
  return <Link asChild href={('/rabbis/'+encodeURIComponent(s.id)) as never}>
    <a className="rg-card" onFocus={prepare} onMouseEnter={prepare} onTouchStart={prepare}>
      <span className="rg-art">
        {s.photoUrl && broken!==s.photoUrl ? <img src={apiUrl(s.photoUrl)} alt="" loading="lazy" decoding="async" onError={()=>setBroken(s.photoUrl || '')}/> : <span aria-hidden>{initials}</span>}
      </span>
      <strong dir="auto">{s.name}</strong>
      <span className="rg-action">Shiurim <span aria-hidden>→</span></span>
    </a>
  </Link>;
});

export const RabbiGallery = memo(function RabbiGallery({items,shelf=false,query='',change}:{items:Speaker[];shelf?:boolean;query?:string;change?:(q:string)=>void}) {
  const rail = useRef<HTMLDivElement>(null);
  const [az,setAz] = useState(false);
  const move = (dir:number) => {
    const el=rail.current;
    if(el) el.scrollBy({left:dir*el.clientWidth*.85,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  };
  const list=useMemo(()=>az?[...items].sort((a,b)=>surname(a).localeCompare(surname(b))||a.name.localeCompare(b.name)):items,[az,items]);
  return <section className={'rg '+(shelf?'rg-home':'rg-full')} aria-label="Rabbis">
    <div className="rg-top">
      <div>{!shelf && <small>SHIVTI TORAH</small>}{shelf?<h2>Rabbis</h2>:<h1>Rabbis</h1>}</div>
      {shelf ? <div className="rg-nav">
        <button aria-label="Previous rabbis" onClick={()=>move(-1)}>←</button>
        <button aria-label="Next rabbis" onClick={()=>move(1)}>→</button>
        <Link href={'/rabbis' as never} asChild><a>View all →</a></Link>
      </div> : <div className="rg-tools">
        <label><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="M15 15L22 22"/></svg>
          <input type="search" aria-label="Find a Rabbi" placeholder="Find a Rabbi…" value={query} onChange={e=>change?.(e.target.value)}/>
        </label>
        <select aria-label="Sort rabbis" value={az?'az':'default'} onChange={e=>setAz(e.target.value==='az')}>
          <option value="default">Shivti order</option><option value="az">Last name A–Z</option>
        </select>
      </div>}
    </div>
    {!shelf && <div role="status" className="rg-count">{items.length} {items.length===1?'Rabbi':'Rabbis'}{query.trim()?' found':''}</div>}
    <div ref={rail} className="rg-grid">{list.map(s=><Portrait key={s.id} speaker={s}/>)}</div>
  </section>;
});
