import { Link } from 'expo-router';
import { apiUrl } from '@/lib/api';
import type { Topic } from '@/lib/category-catalog';

const icons=[
 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
 'M3 7h18v14H3zM3 11h18M7 4v5m10-5v5M8 15h1m5 0h1m-7 3h1',
 'M3 5h18v12H10l-5 4v-4H3zM7 9h10m-10 4h6',
 'M4 3v18M8 3v18M4 7h4M4 17h4M12 5l5-1 4 16-5 1z',
];
export const categoryHref=(id:string)=>('/categories/'+encodeURIComponent(id)) as never;
export function TopicTiles({items,count}:{items:Topic[];count?:(id:string)=>string}){
 return <div className="ct-tiles">
  {items.map((c,i)=>{
    const k=['parsha','holidays','shmuzin','kiddushin'].indexOf(c.name.toLowerCase());
    const tone=k<0?i%4:k;
    return <Link key={c.id} href={categoryHref(c.id)} className={'ct-tile ct-tone'+tone}>
      <span className="ct-icon">{c.imageUrl?<img src={apiUrl(c.imageUrl)} alt=""/>:<svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true" stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5"><path d={icons[tone]}/></svg>}</span>
      <span className="ct-arrow" aria-hidden="true">↗</span>
      <strong dir="auto">{k===0?'Parsha Shiurim':c.name}</strong>
      {count&&<small>{count(c.id)}</small>}
      {c.description&&<span className="ct-summary" dir="auto">{c.description}</span>}
    </Link>;
  })}
 </div>
}
const tileStyle=`
.ct-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,235px),1fr));gap:15px}
.ct-tiles a.ct-tile{isolation:isolate;display:flex;flex-direction:column;align-items:flex-start;position:relative;text-decoration:none;overflow:hidden;white-space:normal;padding:22px;border-radius:20px;background:var(--tone);color:white;font:500 14px system-ui;min-height:172px;box-sizing:border-box}
.ct-tone0{--tone:#133d55}.ct-tone1{--tone:#126762}.ct-tone2{--tone:#54507a}.ct-tone3{--tone:#804936}
.ct-tiles a.ct-tile:before{content:'';position:absolute;inset:0;z-index:-1;background:repeating-radial-gradient(ellipse at 115% 120%,transparent 0 10px,#fff2 11px,transparent 12px);mask-image:linear-gradient(110deg,transparent 35%,black)}
.ct-icon{background:#ffffff21;display:grid;place-items:center;width:45px;height:45px;border-radius:14px;overflow:hidden;margin-bottom:20px}
.ct-icon img{width:100%;height:100%;object-fit:cover}
.ct-tile strong{font:normal 26px/1.12 Georgia,serif;overflow-wrap:anywhere;max-width:100%}
.ct-tile .ct-arrow{position:absolute;right:20px;top:18px;font-size:22px}
.ct-tile small,.ct-summary{font:500 13px/1.4 system-ui;color:#fff;margin-top:6px}
.ct-tile:hover,.ct-tile:focus-visible{outline:3px solid #79bfbc;outline-offset:2px}
@media(max-width:650px){.ct-tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.ct-tiles a.ct-tile{min-height:150px;padding:14px;border-radius:15px}.ct-tile strong{font-size:21px}.ct-icon{margin-bottom:14px;width:37px;height:37px}.ct-summary{font-size:12px}}
`;
