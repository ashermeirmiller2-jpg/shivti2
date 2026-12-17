import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

type Sortable = { title?:string; name?:string; recordedAt?:string|null; recordingDate?:string|null; createdTime?:string|null; durationSeconds?:number|null };
const options = [['recent','Most recent'],['oldest','Oldest first'],['title','Title A–Z'],['duration','Shortest first']] as const;
type Order = typeof options[number][0];

function timestamp(recording:Sortable) {
  for (const value of [recording.recordingDate,recording.recordedAt,recording.createdTime]) {
    const time=Date.parse(value || '');
    if (Number.isFinite(time)) return time;
  }
  return null;
}
export function useRecordingSort<T extends Sortable>(recordings:T[]) {
  const [order,setOrder]=useState<Order>('recent');
  const sorted=useMemo(()=>[...recordings].sort((a,b)=>{
    const title=()=>String(a.title||a.name||'').localeCompare(String(b.title||b.name||''),undefined,{numeric:true});
    if(order==='title')return title();
    if(order==='duration') {
      const duration=(r:T)=>Number(r.durationSeconds)>0?Number(r.durationSeconds):Infinity;
      return duration(a)-duration(b)||title();
    }
    const left=timestamp(a),right=timestamp(b);
    if(left===null)return right===null?title():1;
    if(right===null)return -1;
    return (order==='recent'?right-left:left-right)||title();
  }),[recordings,order]);
  const control=<View style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8,marginVertical:16}}>
    <Text style={{color:'#39585e',fontWeight:'600'}}>Sort by</Text>
    {options.map(([value,label])=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:order===value}} onPress={()=>setOrder(value)} style={{minHeight:44,justifyContent:'center',paddingHorizontal:14,borderRadius:10,borderWidth:1,borderColor:order===value?'#087f83':'#d5e2dd',backgroundColor:order===value?'#dcefe8':'#fff'}}><Text style={{color:'#16474c',fontWeight:order===value?'700':'400'}}>{label}</Text></Pressable>)}
  </View>;
  return {sorted,control};
}
