import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AdminLogin, AdminShell, useAdminSession } from '@/components/admin-shell';

const groups=[
  {label:'Library',links:[['Recordings','Edit titles, playback details and visibility.','recordings'],['Upload recording','Choose a recording from this device and send it to Drive.','recording-upload'],['Rabbis','Manage profiles and shared covers.','rabbis']]},
  {label:'Home screen',links:[['Featured','Choose the shiurim listeners see first.','featured'],['Carousel','Arrange the home screen highlights.','carousel'],['Covers','Manage library artwork.','covers'],['Contributors','Edit the names shown in the website footer.','contributors']]},
  {label:'Operations',links:[['Analytics','Review listening activity.','analytics'],['Hotline greetings','Manage recognized callers.','hotline-contacts']]}
];
export default function AdminDashboard(){
 const router=useRouter(),session=useAdminSession();
 if(!session.token)return <AdminLogin onLogin={session.setToken}/>;
 const open=(page:string)=>router.push(('/admin/'+page) as never);
 return <AdminShell token={session.token} title="Library desk">
 <Pressable accessibilityRole="button" onPress={()=>open('categories')} style={s.hero}><Text style={s.kicker}>CATALOG WORKSPACE</Text><Text style={s.headline}>Organize your shiurim</Text><Text style={s.subtitle}>Find a recording, file a whole folder, or build a new category.</Text><Text style={s.cta}>Open category studio  →</Text></Pressable>
 {groups.map(g=><View key={g.label} style={{marginTop:24}}><Text style={s.label}>{g.label}</Text><View style={s.grid}>{g.links.map(([title,detail,page])=><Pressable accessibilityRole="button" onPress={()=>open(page)} key={page} style={({pressed})=>[s.card,pressed&&{backgroundColor:'#e1f1eb'}]}><Text style={s.title}>{title}  ›</Text><Text style={s.detail}>{detail}</Text></Pressable>)}</View></View>)}</AdminShell>
}
const s=StyleSheet.create({hero:{backgroundColor:'#123e44',borderRadius:24,padding:26,marginTop:18,borderLeftWidth:6,borderLeftColor:'#c9ad71'},kicker:{fontSize:11,letterSpacing:2,color:'#b2e7d7',fontWeight:'700'},headline:{fontSize:32,fontWeight:'700',color:'white',marginVertical:8},subtitle:{color:'#d4e4e1',fontSize:15},cta:{alignSelf:'flex-start',backgroundColor:'#d6f0dc',color:'#184238',padding:12,borderRadius:10,marginTop:20,fontWeight:'700'},label:{color:'#314e56',fontWeight:'700',fontSize:18},grid:{flexDirection:'row',flexWrap:'wrap',gap:12,marginTop:10},card:{flexGrow:1,flexBasis:235,borderRadius:16,padding:18,backgroundColor:'#fff',borderColor:'#d3e1dc',borderWidth:1},title:{fontSize:17,fontWeight:'700',color:'#153b42'},detail:{color:'#50666a',fontSize:14,lineHeight:20,marginTop:5}});
