import { Stack, usePathname, useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, useWindowDimensions, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { invalidatePublicCache } from '@/lib/public-api-cache';
import { apiUrl } from '@/lib/api';

export const adminApiUrl = apiUrl;
export type AdminHeaders = { Authorization: string };

export async function adminFetch(token: string, path: string, init: RequestInit = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(adminApiUrl(path), {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...init.headers },
      signal: controller.signal,
    });
    if (response.status === 401 && token === activeAdminToken) updateSession(null);
    if (response.ok && init.method && init.method !== 'GET') invalidatePublicCache();
    return response;
  } finally {
    clearTimeout(timeout);
  }
}

const sections = [
  { name: 'Workspace', links: [['Overview', '/admin']] },
  { name: 'Library', links: [['Recordings', '/admin/recordings'], ['Upload recording', '/admin/recording-upload'], ['Categories', '/admin/categories'], ['Rabbis', '/admin/rabbis'], ['Artwork', '/admin/covers']] },
  { name: 'Homepage', links: [['Featured shiurim', '/admin/featured'], ['Carousel', '/admin/carousel'], ['Contributors', '/admin/contributors']] },
  { name: 'Operations', links: [['Analytics', '/admin/analytics'], ['Hotline greetings', '/admin/hotline-contacts']] },
];
const sessionListeners = new Set<(token:string|null)=>void>();
function updateSession(token:string|null) {
  activeAdminToken = token;
  persistAdminToken(token);
  sessionListeners.forEach(listener=>listener(token));
}
let activeAdminToken: string | null = null;
const adminTokenStorageKey = 'shivti-admin-session';

function persistAdminToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) window.sessionStorage.setItem(adminTokenStorageKey, token);
  else window.sessionStorage.removeItem(adminTokenStorageKey);
}

export function AdminLogin({ onLogin }: { onLogin: (token: string) => void }) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const login = async () => {
    setLoading(true); setError(null);
    try {
      const response = await fetch(adminApiUrl('/api/admin/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const payload = await response.json() as { sessionToken?: string; error?: string };
      if (!response.ok || !payload.sessionToken) throw new Error(payload.error || 'Unable to sign in');
      onLogin(payload.sessionToken);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to sign in'); }
    finally { setLoading(false); }
  };
  return <View style={styles.login}>
    <Pressable accessibilityRole="link" onPress={() => router.push('/')} style={{ alignSelf: 'flex-start', marginBottom: 14, paddingVertical: 4 }}>
      <Text style={{ color: '#086963', fontSize: 13, fontWeight: '700' }}>← Back to Shivti</Text>
    </Pressable>
    <Text style={styles.eyebrow}>SHIVTI   /   EDITORIAL DESK</Text><Text style={styles.title}>Admin sign in</Text><Text style={styles.muted}>Sign in to manage the Shivti library.</Text><TextInput autoCapitalize="none" autoCorrect={false} onChangeText={setUsername} placeholder="Username" placeholderTextColor="#50686d" style={styles.input} value={username} /><TextInput autoCapitalize="none" onChangeText={setPassword} placeholder="Password" placeholderTextColor="#50686d" secureTextEntry onSubmitEditing={()=>{if(!loading)void login()}} style={styles.input} value={password} /><Pressable disabled={loading} onPress={login} style={[styles.primary, loading && styles.disabled]}><Text style={styles.primaryText}>{loading ? 'Signing in...' : 'Sign in'}</Text></Pressable>{error && <Text style={styles.error}>{error}</Text>}</View>;
}

export function AdminShell({ token, title, children }: { token: string; title: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const wide = useWindowDimensions().width >= 840;
  const [menuOpen, setMenuOpen] = useState(false);
  const navigation = <View style={{gap:14,padding:16}}>
    {sections.map(group=><View key={group.name} style={{gap:3}}>
      <Text style={styles.eyebrow}>{group.name.toUpperCase()}</Text>
      {group.links.map(([label,href])=><Pressable key={href} accessibilityRole="link" accessibilityState={{selected:pathname===href}} onPress={()=>{setMenuOpen(false);router.replace(href as never)}} style={[{minHeight:42,justifyContent:'center',paddingHorizontal:12,borderRadius:9},pathname===href&&styles.navActive]}>
        <Text style={styles.navText}>{label}</Text>
      </Pressable>)}
    </View>)}
  </View>;
  return <SafeAreaView style={styles.safe}>
    {Platform.OS !== 'web' && <Stack.Screen options={{title,headerShown:false}}/>}
    <View style={{paddingHorizontal:20,paddingVertical:12,backgroundColor:'#153e42',flexDirection:'row',alignItems:'center',gap:12}}>
      <Text style={{color:'#fff',fontSize:20,fontWeight:'700',flex:1}}>Shivti Admin</Text>
      <Pressable onPress={()=>router.push('/')} style={{padding:10}}><Text style={{color:'#def0e9'}}>View website</Text></Pressable>
      <Pressable onPress={()=>{updateSession(null);router.replace('/admin' as never)}} style={{padding:10}}><Text style={{color:'#fff'}}>Sign out</Text></Pressable>
    </View>
    {!wide&&<Pressable accessibilityState={{expanded:menuOpen}} onPress={()=>setMenuOpen(!menuOpen)} style={{padding:14,backgroundColor:'#deede7'}}><Text style={styles.navText}>{menuOpen?'Close navigation':'Admin menu'}  ·  {title}</Text></Pressable>}
    <View style={{flex:1,flexDirection:wide?'row':'column'}}>
      {(wide||menuOpen)&&<ScrollView style={wide?{width:210,flexGrow:0,backgroundColor:'#fff'}:{backgroundColor:'#fff'}}>{navigation}</ScrollView>}
      {(wide||!menuOpen)&&<ScrollView key={pathname} keyboardShouldPersistTaps="handled" style={{flex:1}} contentContainerStyle={styles.container}><Text accessibilityRole="header" style={styles.title}>{title}</Text>{children}</ScrollView>}
    </View>
  </SafeAreaView>;
}

export function useAdminSession() {
  const [token,setTokenState]=useState(activeAdminToken);
  useEffect(()=>{
    sessionListeners.add(setTokenState);
    if (!activeAdminToken && typeof window!=='undefined') activeAdminToken=window.sessionStorage.getItem(adminTokenStorageKey);
    setTokenState(activeAdminToken);
    return ()=>{sessionListeners.delete(setTokenState)};
  },[]);
  const setToken=updateSession;
  return { token, setToken, headers: token ? { Authorization: `Bearer ${token}` } : undefined };
}

const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: '#eff5f2' }, container: { alignSelf:'center',width:'100%',maxWidth:1160,padding: 20, paddingBottom: 48 }, header: { alignItems: 'center', flexDirection: 'row', marginBottom: 20 }, headerCopy: { flex: 1 }, back: { alignItems: 'center', height: 44, justifyContent: 'center', marginRight: 8, width: 36 }, backText: { color: '#193b42', fontSize: 36 }, logout: { borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 }, logoutText: { color: '#193b42', fontSize: 11, fontWeight: '700' }, eyebrow: { color: '#086963', fontSize: 10, fontWeight: '800', letterSpacing: 1.5 }, title: { color: '#193b42', fontSize: 27, fontWeight: '700', marginTop: 5 }, muted: { color: '#50686d', fontSize: 13, lineHeight: 19, marginTop: 8 }, nav: { flexDirection:'row',flexWrap:'wrap',gap: 6, paddingBottom: 8 }, navItem: { borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 }, navActive: { backgroundColor: '#cce8df', borderColor: '#086963' }, navDisabled: { opacity: 0.45 }, navText: { color: '#193b42', fontSize: 12, fontWeight: '700' }, login: { alignSelf:'center',width:'94%',maxWidth:440,backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 14, borderWidth: 1, marginTop: 24, padding: 20 }, input: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 9, borderWidth: 1, color: '#193b42', height: 50, marginTop: 12, paddingHorizontal: 14 }, primary: { alignItems: 'center', backgroundColor: '#086963', borderRadius: 9, justifyContent: 'center', minHeight: 48, marginTop: 14 }, primaryText: { color: '#ffffff', fontWeight: '800' }, error: { color: '#a52d36', fontSize: 13, marginTop: 14, textAlign: 'center' }, disabled: { opacity: 0.5 }, panel: { backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 20 }, panelTitle: { color: '#193b42', fontSize: 17, fontWeight: '700' }, action: { borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, marginTop: 10, padding: 12 }, actionText: { color: '#086963', fontWeight: '700' }, state: { alignItems: 'center', padding: 32 }, stateText: { color: '#50686d', marginTop: 10 }, loading: { marginTop: 28 }, row: { alignItems: 'center', borderBottomColor: '#cddcd6', borderBottomWidth: 1, flexDirection: 'row', gap: 10, paddingVertical: 14 }, rowCopy: { flex: 1 }, rowTitle: { color: '#193b42', fontSize: 15, fontWeight: '700' }, rowMeta: { color: '#50686d', fontSize: 12, marginTop: 4 }, danger: { color: '#a52d36', fontSize: 12, fontWeight: '700' }, formLabel: { color: '#193b42', fontSize: 12, fontWeight: '700', marginTop: 14 }, formInput: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, color: '#193b42', minHeight: 46, marginTop: 6, paddingHorizontal: 12 }, textarea: { minHeight: 90, paddingTop: 12 }, switch: { color: '#086963', fontWeight: '800' } });
