import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AdminShell, AdminLogin, adminFetch, useAdminSession } from '@/components/admin-shell';
import { apiUrl } from '@/lib/api';

const fallbackCover = require('@/assets/shiur-covers/fallback.png');
// TODO: Replace the fallback artwork with the official Shivti logo asset when available.

type Shiur = { id: string; name: string; title?:string; rabbiName?:string; rabbiId?:string; mimeType: string; createdTime: string | null };
type Cover = { coverUrl: string; fileName: string; mimeType: string; updatedAt: string };

function DefaultCover({ style }: { style?: object }) {
  return <View style={[styles.defaultCover, style]}><Text style={styles.defaultCoverMark}>S</Text><Text style={styles.defaultCoverBrand}>Shivti</Text><Text style={styles.defaultCoverType}>SHIURIM</Text></View>;
}

export default function CoverAdminScreen() {
  const router=useRouter();
  const session = useAdminSession();
  const sessionToken=session.token;
  const [file,setFile]=useState<File|null>(null);
  const [limit,setLimit]=useState(24);
  const [shiurim, setShiurim] = useState<Shiur[]>([]);
  const [covers, setCovers] = useState<Record<string, Cover>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<string | null>(null);
  const [previewMimeType, setPreviewMimeType] = useState('image/jpeg');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const loadData = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const [recordingsResponse, coversResponse] = await Promise.all([
        adminFetch(sessionToken!, '/api/admin/recordings'),
        fetch(apiUrl('/api/covers'), { headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined }),
      ]);
      const recordings = (await recordingsResponse.json()) as { recordings?: Shiur[]; error?: string };
      const coverMap = (await coversResponse.json()) as Record<string, Cover>;
      if (!recordingsResponse.ok) throw new Error(recordings.error ?? 'Unable to load Shiurim');
      if (!coversResponse.ok) throw new Error('Unable to load cover assignments');
      setShiurim(recordings.recordings ?? []);
      setCovers(coverMap);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to load cover manager');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { if (sessionToken) loadData(); }, [sessionToken]);

  const filteredShiurim = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return shiurim.filter(shiur=>!shiur.rabbiId && !shiur.rabbiName).filter((shiur) => !normalized || [shiur.title,shiur.name,shiur.rabbiName].join(' ').toLowerCase().includes(normalized));
  }, [query, shiurim]);
  const selectedShiur = shiurim.find((shiur) => shiur.id === selectedId) ?? null;
  const selectedCover = selectedId ? covers[selectedId] : null;

  const chooseCover = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (result.canceled || !result.assets[0]?.uri) return;
    const asset = result.assets[0];
    setFile(asset.file || null);
    setPreviewUri(asset.uri);
    setPreviewData(asset.uri);
    setPreviewMimeType(asset.mimeType ?? 'image/jpeg');
    setMessage(null);
    setErrorMessage(null);
  };

  const saveCover = async () => {
    if (!selectedId || !previewData) return;
    setIsSaving(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      const response = await adminFetch(sessionToken!, `/api/covers/${encodeURIComponent(selectedId)}`, {
        method: 'POST',
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
        body: (() => { const form = new FormData(); form.append('image', file || { uri: previewData, name: previewUri?.split('/').pop() ?? 'cover.jpg', type: previewMimeType } as unknown as Blob); return form; })(),
      });
      const payload = (await response.json()) as { cover?: Cover; error?: string };
      if (!response.ok || !payload.cover) throw new Error(payload.error ?? 'Unable to save cover');
      setCovers((current) => ({ ...current, [selectedId]: payload.cover! }));
      setPreviewData(null);
      setPreviewUri(null);
      setMessage('Cover saved');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to save cover');
    } finally {
      setIsSaving(false);
    }
  };

  const removeCover = async (coverId = selectedId) => {
    if (!coverId) return;
    setIsSaving(true);
    setMessage(null);
    setErrorMessage(null);
    try {
      const response = await adminFetch(sessionToken!, `/api/covers/${encodeURIComponent(coverId)}`, { method: 'DELETE', headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? 'Unable to remove cover');
      setCovers((current) => { const next = { ...current }; delete next[coverId]; return next; });
      setPreviewData(null);
      setPreviewUri(null);
      setMessage('Default cover restored');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to remove cover');
    } finally {
      setIsSaving(false);
    }
  };

  if (!sessionToken) return <AdminLogin onLogin={session.setToken}/>;
  const confirmRemoval=(id:string)=>{
    if(typeof window!=='undefined' && typeof window.confirm==='function') {
      if(window.confirm('Remove this recording cover?'))void removeCover(id);
    } else Alert.alert('Remove this recording cover?',undefined,[{text:'Cancel'},{text:'Remove',onPress:()=>void removeCover(id)}]);
  };
  return <AdminShell token={sessionToken} title="Artwork"><View style={{gap:10,marginTop:16}}>
    <Text style={styles.subtitle}>Manage shared portraits in Rabbis and category images in Categories. Individual covers apply to recordings without an assigned Rabbi.</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:10}}>
      <Pressable onPress={()=>router.push('/admin/rabbis')} style={styles.secondaryButton}><Text style={styles.secondaryText}>Rabbi portraits</Text></Pressable>
      <Pressable onPress={()=>router.push('/admin/categories')} style={styles.secondaryButton}><Text style={styles.secondaryText}>Category covers</Text></Pressable>
    </View>
    {isLoading ? <View style={styles.state}><ActivityIndicator color="#086963" size="large" /><Text style={styles.stateText}>Loading Shiurim...</Text></View> : errorMessage && !selectedShiur ? <View style={styles.state}><Text style={styles.stateTitle}>Could not load Shiurim</Text><Text style={styles.stateText}>{errorMessage}</Text><Pressable onPress={loadData} style={styles.primaryButton}><Text style={styles.primaryText}>Try again</Text></Pressable></View> : !selectedShiur ? (
          <>
            <TextInput accessibilityLabel="Search Shiurim" onChangeText={value=>{setQuery(value);setLimit(24)}} placeholder="Search Shiurim" placeholderTextColor="#50686d" style={styles.search} value={query} />
            <Text style={styles.listLabel}>{filteredShiurim.length} recordings with individual artwork</Text>
            <View style={styles.list}>{filteredShiurim.slice(0,limit).map((shiur) => <View key={shiur.id} style={styles.listItem}>{covers[shiur.id] ? <Image contentFit="cover" source={{ uri: apiUrl(covers[shiur.id].coverUrl) }} style={styles.listArtwork} /> : <DefaultCover style={styles.listArtwork} />}<View style={styles.listCopy}><Text style={styles.listTitle} numberOfLines={2}>{shiur.title || shiur.name}</Text><Text style={styles.listMeta}>{covers[shiur.id] ? 'Custom cover' : 'Default cover'}</Text></View><View style={styles.rowActions}><Pressable onPress={() => { setSelectedId(shiur.id); setPreviewUri(null); setPreviewData(null); setMessage(null); setErrorMessage(null); }} style={({ pressed }) => [styles.rowButton, pressed && styles.pressed]}><Text style={styles.rowButtonText}>Choose</Text></Pressable>{covers[shiur.id] && <Pressable onPress={()=>confirmRemoval(shiur.id)} style={({ pressed }) => [styles.rowButton, styles.removeRowButton, pressed && styles.pressed]}><Text style={styles.removeRowText}>Remove</Text></Pressable>}</View></View>)}</View>
            {limit<filteredShiurim.length&&<Pressable onPress={()=>setLimit(limit+24)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Show more recordings</Text></Pressable>}
          </>
        ) : (
          <>
            <Pressable onPress={() => { setSelectedId(null); setPreviewUri(null); setPreviewData(null); setMessage(null); setErrorMessage(null); }} style={styles.changeShiur}><Text style={styles.changeShiurText}>‹ All Shiurim</Text></Pressable>
            <Text style={styles.selectedTitle}>{selectedShiur.name}</Text>
            <Text style={styles.selectedMeta}>{selectedCover ? `Current cover: ${selectedCover.fileName}` : 'Using the default Shivti cover'}</Text>
            {previewUri ? <Image contentFit="cover" source={{ uri: previewUri }} style={styles.preview} /> : selectedCover?.coverUrl ? <Image contentFit="cover" source={{ uri: apiUrl(selectedCover.coverUrl) }} style={styles.preview} /> : <DefaultCover style={styles.preview} />}
            <Pressable onPress={chooseCover} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}><Text style={styles.primaryText}>Choose Cover</Text></Pressable>
            {previewData && <Text style={styles.previewLabel}>New image ready to save</Text>}
            <View style={styles.actions}>{<Pressable disabled={!previewData || isSaving} onPress={saveCover} style={({ pressed }) => [styles.saveButton, (!previewData || isSaving) && styles.disabled, pressed && styles.pressed]}><Text style={styles.saveText}>{isSaving ? 'Saving...' : 'Save Cover'}</Text></Pressable>}<Pressable disabled={!selectedCover || isSaving} onPress={()=>confirmRemoval(selectedShiur.id)} style={({ pressed }) => [styles.secondaryButton, (!selectedCover || isSaving) && styles.disabled, pressed && styles.pressed]}><Text style={styles.secondaryText}>Remove Cover</Text></Pressable></View>
            {message && <Text style={styles.success}>{message}</Text>}
            {errorMessage && <Text style={styles.error}>{errorMessage}</Text>}
            <Text style={styles.authNote}>Signed admin sessions protect cover changes. Sessions expire automatically.</Text>
          </>
        )}
      </View></AdminShell>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#eff5f2' },
  container: { paddingHorizontal: 20, paddingTop: 22 },
  header: { alignItems: 'center', flexDirection: 'row', marginBottom: 28 },
  backButton: { alignItems: 'center', height: 48, justifyContent: 'center', marginRight: 10, width: 48 },
  backText: { color: '#193b42', fontSize: 38, fontWeight: '300', lineHeight: 42 },
  headerCopy: { flex: 1 },
  eyebrow: { color: '#086963', fontSize: 10, fontWeight: '800', letterSpacing: 1.7 },
  title: { color: '#193b42', fontSize: 28, fontWeight: '700', marginTop: 5 },
  subtitle: { color: '#50686d', fontSize: 13, marginTop: 5 },
  search: { backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 10, borderWidth: 1, color: '#193b42', fontSize: 15, height: 52, paddingHorizontal: 16 },
  listLabel: { color: '#50686d', fontSize: 12, marginBottom: 10, marginTop: 22 },
  list: { gap: 9 },
  listItem: { alignItems: 'center', backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 12, borderWidth: 1, flexDirection: 'row', minHeight: 78, padding: 10 },
  listArtwork: { backgroundColor: '#eff5f2', borderRadius: 8, height: 56, width: 56 },
  listCopy: { flex: 1, marginHorizontal: 13 },
  rowActions: { alignItems: 'flex-end', gap: 4 },
  rowButton: { alignItems: 'center', backgroundColor: '#086963', borderRadius: 7, justifyContent: 'center', minHeight: 44, minWidth: 64, paddingHorizontal: 8 },
  rowButtonText: { color: '#eff5f2', fontSize: 11, fontWeight: '800' },
  removeRowButton: { backgroundColor: 'transparent', borderColor: '#cddcd6', borderWidth: 1 },
  removeRowText: { color: '#086963', fontSize: 11, fontWeight: '700' },
  listTitle: { color: '#193b42', fontSize: 14, fontWeight: '600', lineHeight: 19 },
  listMeta: { color: '#086963', fontSize: 11, marginTop: 5 },
  chevron: { color: '#50686d', fontSize: 27, paddingHorizontal: 6 },
  changeShiur: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  changeShiurText: { color: '#086963', fontSize: 14, fontWeight: '600' },
  selectedTitle: { color: '#193b42', fontSize: 21, fontWeight: '700', marginTop: 12 },
  selectedMeta: { color: '#50686d', fontSize: 12, marginTop: 7 },
  preview: { alignSelf: 'center', backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 16, borderWidth: 1, height: 280, marginVertical: 24, width: 280 },
  loginPanel: { backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 14, borderWidth: 1, padding: 20 },
  input: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 9, borderWidth: 1, color: '#193b42', fontSize: 15, height: 50, marginTop: 12, paddingHorizontal: 14 },
  defaultCover: { alignItems: 'center', backgroundColor: '#eff5f2', justifyContent: 'center' },
  defaultCoverMark: { color: '#086963', fontSize: 30, fontWeight: '800', letterSpacing: 2 },
  defaultCoverBrand: { color: '#193b42', fontSize: 10, fontWeight: '700', marginTop: 8 },
  defaultCoverType: { color: '#50686d', fontSize: 7, fontWeight: '800', letterSpacing: 2, marginTop: 5 },
  primaryButton: { alignItems: 'center', backgroundColor: '#086963', borderRadius: 10, minHeight: 48, justifyContent: 'center', paddingHorizontal: 20 },
  primaryText: { color: '#eff5f2', fontSize: 14, fontWeight: '800' },
  previewLabel: { color: '#086963', fontSize: 12, marginTop: 12, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  saveButton: { alignItems: 'center', backgroundColor: '#193b42', borderRadius: 10, flex: 1, justifyContent: 'center', minHeight: 48 },
  saveText: { color: '#eff5f2', fontSize: 13, fontWeight: '800' },
  secondaryButton: { alignItems: 'center', borderColor: '#cddcd6', borderRadius: 10, borderWidth: 1, flex: 1, justifyContent: 'center', minHeight: 48 },
  secondaryText: { color: '#086963', fontSize: 13, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  state: { alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 14, justifyContent: 'center', minHeight: 250, padding: 28 },
  stateTitle: { color: '#193b42', fontSize: 18, fontWeight: '700' },
  stateText: { color: '#50686d', fontSize: 13, marginTop: 10, textAlign: 'center' },
  success: { color: '#086963', fontSize: 13, marginTop: 18, textAlign: 'center' },
  error: { color: '#a52d36', fontSize: 13, marginTop: 18, textAlign: 'center' },
  authNote: { color: '#50686d', fontSize: 11, lineHeight: 16, marginTop: 25, textAlign: 'center' },
  pressed: { opacity: 0.7 },
});
