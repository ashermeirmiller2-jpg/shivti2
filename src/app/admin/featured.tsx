import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { AdminLogin, AdminShell, adminApiUrl, adminFetch, useAdminSession } from '@/components/admin-shell';
import { invalidatePublicCache } from '@/lib/public-api-cache';

type Mode='auto'|'pin'|'exclude';
type Item={id:string;title:string;rabbiName?:string;category?:string;source?:string;coverUrl?:string;recordedDateLabel?:string;featuredMode?:Mode};
type Featured={live:Item[];library:Item[]};
export default function FeaturedAdmin(){
  const session=useAdminSession();
  const router=useRouter();
  const [data,setData]=useState<Featured>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [query,setQuery]=useState('');
  const [tab,setTab]=useState<'live'|'library'|'excluded'>('live');
  const [limit,setLimit]=useState(24);
  const load=async()=>{
    if(!session.token)return;
    const response=await adminFetch(session.token,'/api/admin/featured');
    if(!response.ok)throw Error('Unable to load the homepage lineup.');
    setData(await response.json() as Featured);
  };
  const refresh=async()=>{
    setBusy(true);setMessage('');
    try{await load()}catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
  };
  useEffect(()=>{if(session.token)void refresh()},[session.token]);
  if(!session.token)return <AdminLogin onLogin={session.setToken}/>;
  const save=async(item:Item,featuredMode:Mode)=>{
    if(busy||!session.token)return;
    setBusy(true);setMessage('');
    try{
      const res=await adminFetch(session.token,'/api/admin/recordings/'+encodeURIComponent(item.id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({featuredMode})});
      if(!res.ok)throw Error('Unable to save the Featured setting.');
      invalidatePublicCache();
      try { await load();setMessage('Homepage lineup updated.'); } catch { setMessage('Saved. Select Refresh to reload the lineup.'); }
    }catch(e){setMessage((e as Error).message)}finally{setBusy(false)}
  };
  const matches=(tab==='live'?data?.live:data?.library)?.filter(item=>(tab!=='excluded'||item.featuredMode==='exclude')&&[item.title,item.rabbiName,item.category].join(' ').toLowerCase().includes(query.trim().toLowerCase()))||[];
  return <AdminShell token={session.token} title="Featured Shiurim">
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>Homepage lineup · {data?.live.length ?? '…'}</Text>
      <Text style={styles.muted}>Pinned shiurim appear first. Automatic picks cover today and the previous four days. Excluding a shiur only removes it from Featured.</Text>
      <View style={styles.actions}>{([['live','On homepage'],['library','Find a shiur'],['excluded','Excluded']] as const).map(([id,label])=><Pressable accessibilityState={{selected:tab===id}} key={id} onPress={()=>{setTab(id);setLimit(24);setQuery('')}} style={[styles.button,tab!==id&&styles.secondary]}><Text style={tab===id?styles.buttonText:styles.action}>{label}</Text></Pressable>)}
      <Pressable disabled={busy} onPress={()=>void refresh()} style={[styles.button,styles.secondary]}><Text style={styles.action}>Refresh</Text></Pressable></View>
      <TextInput accessibilityLabel="Filter shiurim" placeholder="Search by title, Rabbi or category" style={styles.input} value={query} onChangeText={v=>{setQuery(v);setLimit(24)}}/>
      {!!message&&<Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
      {matches.slice(0,limit).map(item=>{
        const mode=item.featuredMode||'auto';
        return <View key={item.id} style={styles.row}>
          {item.coverUrl&&<Image source={adminApiUrl(item.coverUrl)} contentFit="cover" style={styles.art}/>}
          <View style={styles.copy}><Text style={styles.title}>{item.title}</Text><Text style={styles.meta}>{[item.rabbiName,item.source==='torahanytime'?'TorahAnytime':item.source||'Drive',item.recordedDateLabel].filter(Boolean).join(' · ')}</Text><Text style={styles.meta}>{mode==='pin'?'Pinned':mode==='exclude'?'Excluded':'Automatic'}</Text>
          <View style={styles.actions}><Pressable disabled={busy} onPress={()=>void save(item,mode==='pin'?'auto':'pin')} style={styles.button}><Text style={styles.buttonText}>{mode==='pin'?'Unpin':'Pin'}</Text></Pressable>
          <Pressable disabled={busy} onPress={()=>void save(item,mode==='exclude'?'auto':'exclude')} style={[styles.button,styles.secondary]}><Text style={styles.action}>{mode==='exclude'?'Restore auto':'Exclude'}</Text></Pressable>
          <Pressable onPress={()=>router.push({pathname:'/admin/recordings',params:{edit:item.id}} as never)} style={[styles.button,styles.secondary]}><Text style={styles.action}>Edit shiur</Text></Pressable></View></View>
        </View>;
      })}
      {!matches.length&&<Text style={styles.empty}>{busy?'Loading…':data?'No matching shiurim.':'Select Refresh to try again.'}</Text>}
      {matches.length>limit&&<Pressable onPress={()=>setLimit(n=>n+24)} style={styles.input}><Text style={styles.action}>Show more · {matches.length-limit} remaining</Text></Pressable>}
    </View>
  </AdminShell>;
}

const styles = StyleSheet.create({
  actions:{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:9}, secondary:{backgroundColor:'#e9f2ef'}, input:{backgroundColor:'#f0f6f3',color:'#153847',padding:12,borderRadius:10,marginTop:12},art:{width:48,height:48,borderRadius:8},
  panel: { backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 20 }, panelTitle: { color: '#193b42', fontSize: 17, fontWeight: '700' }, muted: { color: '#50686d', fontSize: 12, lineHeight: 18, marginTop: 7 },
  row: { alignItems: 'center', borderBottomColor: '#cddcd6', borderBottomWidth: 1, flexDirection: 'row', gap: 9, paddingVertical: 14 }, copy: { flex: 1 }, title: { color: '#193b42', fontSize: 14, fontWeight: '700' }, meta: { color: '#50686d', fontSize: 11, marginTop: 4 },
  button: { backgroundColor: '#086963', borderRadius: 6, paddingHorizontal: 10, paddingVertical: 7 }, buttonText: { color: '#ffffff', fontSize: 11, fontWeight: '800' }, action: { color: '#086963', fontSize: 11, fontWeight: '700' }, disabled: { color: '#59636E' }, remove: { color: '#a52d36', fontSize: 11, fontWeight: '700' }, empty: { color: '#50686d', marginTop: 14 }, message: { color: '#086963', marginTop: 14, textAlign: 'center' },
});
