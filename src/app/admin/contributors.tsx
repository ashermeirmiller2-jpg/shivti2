import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { AdminLogin, AdminShell, adminFetch, useAdminSession } from '@/components/admin-shell';

export default function ContributorsAdmin() {
  const session=useAdminSession();
  const [names,setNames]=useState<string[]>([]);
  const [input,setInput]=useState('');
  const [loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[dirty,setDirty]=useState(false);
  const [ready,setReady]=useState(false),[message,setMessage]=useState('');
  useEffect(()=>{
    if (!session.token) return;
    let alive=true;
    setLoading(true);setReady(false);setMessage('');
    void (async()=>{
      try{
        const response=await adminFetch(session.token!,'/api/admin/contributors');
        const body=await response.json();
        if(!response.ok||!Array.isArray(body.names))throw Error(body.error||'Could not load contributor names.');
        if(alive){setNames(body.names);setReady(true);setDirty(false);}
      }catch(error){if(alive)setMessage(error instanceof Error?error.message:'Could not load contributor names.');}
      finally{if(alive)setLoading(false);}
    })();
    return ()=>{alive=false;};
  },[session.token]);
  if(!session.token)return <AdminLogin onLogin={session.setToken}/>;
  const normalized=(value:string)=>value.trim().replace(/\s+/g,' ');
  const add=()=>{
    const name=normalized(input);
    if(!ready||saving||!name||names.length>=40)return;
    if(names.some(existing=>normalized(existing).toLowerCase()===name.toLowerCase())){setMessage('That name is already in the list.');return;}
    setNames(current=>[...current,name]);setInput('');setDirty(true);setMessage('');
  };
  const save=async()=>{
    if(!ready||!dirty||saving)return;
    if(names.some(name=>!normalized(name))){setMessage('Fill in each name or remove the empty row.');return;}
    setSaving(true);setMessage('');
    try{
      const response=await adminFetch(session.token!,'/api/admin/contributors',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({names})});
      const body=await response.json();
      if(!response.ok||!Array.isArray(body.names))throw Error(body.error||'Could not save contributor names.');
      setNames(body.names);setDirty(false);setMessage('Saved. This list is now public in the Shivti homepage footer.');
    }catch(error){setMessage(error instanceof Error?error.message:'Could not save contributor names.');}
    finally{setSaving(false);}
  };
  return <AdminShell token={session.token} title="Contributors">
    <Text style={s.body}>Names you save appear in a small “Contributed by” line at the bottom of the Shivti website. Leave the list empty to hide it.</Text>
    {loading&&<Text accessibilityLiveRegion="polite" style={s.body}>Loading names…</Text>}
    {!!message&&<Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text>}
    {ready&&<>
      {names.map((name,index)=><View key={index} style={s.row}>
        <TextInput accessibilityLabel={'Contributor '+(index+1)} maxLength={80} editable={!saving} value={name} style={s.field} onChangeText={value=>{setNames(previous=>previous.map((item,i)=>i===index?value:item));setDirty(true);setMessage('');}}/>
        <Pressable accessibilityRole="button" accessibilityLabel={'Remove contributor '+(normalized(name)||index+1)} disabled={saving} onPress={()=>{setNames(current=>current.filter((_,i)=>i!==index));setDirty(true);setMessage('');}} style={s.remove}><Text style={s.removeText}>Remove</Text></Pressable>
      </View>)}
      <View style={s.row}>
        <TextInput accessibilityLabel="New contributor name" placeholder="Add a name" placeholderTextColor="#52696d" maxLength={80} editable={!saving&&names.length<40} value={input} onChangeText={setInput} returnKeyType="done" onSubmitEditing={add} style={s.field}/>
        <Pressable accessibilityRole="button" disabled={saving||names.length>=40||!normalized(input)} onPress={add} style={[s.button,(saving||names.length>=40||!normalized(input))&&s.disabled]}><Text style={s.buttonText}>Add</Text></Pressable>
      </View>
      <Pressable accessibilityRole="button" disabled={!dirty||saving} onPress={()=>void save()} style={[s.button,s.save,(!dirty||saving)&&s.disabled]}><Text style={s.buttonText}>{saving?'Saving…':'Save names'}</Text></Pressable>
    </>}
  </AdminShell>;
}
const s=StyleSheet.create({
  body:{marginTop:12,fontSize:15,color:'#28484c',maxWidth:680,lineHeight:22},
  row:{flexDirection:'row',alignItems:'center',gap:8,marginTop:12,maxWidth:570},
  field:{minHeight:44,minWidth:0,flex:1,borderWidth:1,borderColor:'#ceddd9',borderRadius:8,backgroundColor:'#fff',paddingHorizontal:12,color:'#173c42',fontSize:16},
  button:{minHeight:44,justifyContent:'center',borderRadius:8,paddingHorizontal:16,backgroundColor:'#086368'},
  buttonText:{color:'#fff',fontWeight:'700'},
  remove:{minHeight:44,justifyContent:'center',paddingHorizontal:10},
  removeText:{color:'#8c242b',fontWeight:'600'},
  save:{alignSelf:'flex-start',marginTop:16},
  disabled:{opacity:.52},
});
