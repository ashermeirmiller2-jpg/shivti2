import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { AdminLogin, AdminShell, adminFetch, adminApiUrl, useAdminSession } from '@/components/admin-shell';

type CarouselItem = { id: string; title: string; altText?: string; subtitle?: string; kind?: string; recordingId?: string | null; coverUrl?: string | null; link?: string | null; countdownAt?: string | null; enabled?: boolean; sortOrder?: number };

export default function CarouselAdmin() {
  const session = useAdminSession();
  const [items, setItems] = useState<CarouselItem[]>([]);
  const [recordings, setRecordings] = useState<Array<{ id: string; title?: string; name: string; rabbiName?: string; coverUrl?: string; rabbiPhotoUrl?: string }>>([]);
  const [query, setQuery] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: '', altText: '', subtitle: '', recordingId: '', coverUrl: '', link: '', countdownAt: '' });
  const [image, setImage] = useState<{ uri: string; type: string; name: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };

  const [working,setWorking]=useState(false);
  const run=async(operation:()=>Promise<void>)=>{
    if(working)return;
    setWorking(true);
    try{await operation()}catch(error){setMessage(error instanceof Error?error.message:'Unable to update carousel')}finally{setWorking(false)}
  };
  const load = async () => {
    const response = await adminFetch(session.token!, '/api/admin/carousel', { headers: { Authorization: `Bearer ${session.token}` } });
    const payload = await response.json() as { carousel?: CarouselItem[] };
    if (!response.ok) throw Error('Unable to load carousel items.');
    setItems(payload.carousel || []);
  };
  useEffect(() => { if (session.token) void run(load); }, [session.token]);
  useEffect(() => {
    if (!session.token) return;
    let cancelled = false;
    setCatalogLoading(true);
    adminFetch(session.token, '/api/admin/recordings', { headers: { Authorization: `Bearer ${session.token}` } })
      .then(async response => {
        if (!response.ok) throw Error('Unable to load shiurim. Refresh to try again.');
        const payload = await response.json();
        if (!cancelled) setRecordings(payload.recordings || []);
      })
      .catch(error => { if (!cancelled) setCatalogError(error.message); })
      .finally(() => { if (!cancelled) setCatalogLoading(false); });
    return () => { cancelled = true; };
  }, [session.token]);
  const matches = useMemo(() => {
    const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return recordings.filter(recording => words.every(word => `${recording.title || recording.name} ${recording.rabbiName || ''}`.toLocaleLowerCase().includes(word))).slice(0, 8);
  }, [query, recordings]);
  const sorted = useMemo(() => [...items].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)), [items]);
  if (!session.token) return <AdminLogin onLogin={session.setToken} />;

  const save = async () => {
    if (!draft.title.trim()) { setMessage('A title is required'); return; }
    const payload = { title: draft.title.trim(), altText: draft.altText.trim(), subtitle: draft.subtitle.trim(), recordingId: draft.recordingId.trim() || null, coverUrl: draft.coverUrl.trim() || null, link: draft.link.trim() || null, countdownAt: draft.countdownAt.trim() || null, kind: draft.countdownAt.trim() ? 'upcoming' : (draft.recordingId.trim() ? 'recording' : 'custom') };
    const response = await adminFetch(session.token!, editingId ? `/api/admin/carousel/${editingId}` : '/api/admin/carousel', {
      method: editingId ? 'PATCH' : 'POST', headers,
      body: JSON.stringify(payload),
    });
    if (!response.ok) { setMessage('Unable to save carousel item'); return; }
    const saved = await response.json() as { item?: CarouselItem };
    if (saved.item) setEditingId(saved.item.id);
    if (image && saved.item?.id) {
      const form = new FormData();
      if (Platform.OS === 'web') {
        const imageBlob = await fetch(image.uri).then((imageResponse) => imageResponse.blob());
        form.append('image', imageBlob, image.name);
      } else {
        form.append('image', { uri: image.uri, name: image.name, type: image.type } as unknown as Blob);
      }
      const imageResponse = await adminFetch(session.token!, `/api/admin/carousel/${saved.item.id}/image`, { method: 'POST', headers: { Authorization: ['Bearer', session.token].join(' ') }, body: form });
      if (!imageResponse.ok) {
        const uploadError = await imageResponse.json().catch(() => ({})) as { error?: string };
        setMessage(`Carousel item saved, but the image upload failed: ${uploadError.error || imageResponse.status}`);
        return;
      }
    }
    setMessage(`Carousel item ${editingId ? 'updated' : 'added'}`);
    setDraft({ title: '', altText: '', subtitle: '', recordingId: '', coverUrl: '', link: '', countdownAt: '' }); setImage(null); setEditingId(null); await load();
  };
  const pickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [2, 1], quality: 0.85 });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setImage({ uri: asset.uri, type: asset.mimeType || 'image/jpeg', name: asset.fileName || 'carousel-image.jpg' });
  };
  const update = async (item: CarouselItem, patch: Partial<CarouselItem>) => {
    const response = await adminFetch(session.token!, `/api/admin/carousel/${item.id}`, { method: 'PATCH', headers, body: JSON.stringify(patch) });
    setMessage(response.ok ? 'Carousel item saved' : 'Unable to save carousel item');
    if (response.ok) await load();
  };
  const remove = async (item: CarouselItem) => {
    const response = await adminFetch(session.token!, `/api/admin/carousel/${item.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${session.token}` } });
    setMessage(response.ok ? 'Carousel item removed' : 'Unable to remove carousel item');
    if (response.ok) await load();
  };
  const move = async (index: number, direction: -1 | 1) => {
    const item = sorted[index]; const other = sorted[index + direction];
    if (!item || !other) return;
    const response=await adminFetch(session.token!, '/api/admin/carousel-order', {
      method:'POST',headers,body:JSON.stringify({id:item.id,neighbor:other.id,direction})
    });
    await load();
    setMessage(response.ok?'Carousel order saved.':'The order changed. Try moving this item again.');
  };

  return <AdminShell token={session.token} title="Content Carousel">
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{editingId ? 'Edit carousel item' : 'Add carousel item'}</Text>
      <Text style={styles.muted}>Visible items with artwork appear on the homepage in the order below.</Text>
      <TextInput accessibilityLabel="Carousel display title" placeholder="Carousel title (only changes this slide)" placeholderTextColor="#59636E" style={styles.input} value={draft.title} onChangeText={(title) => setDraft({ ...draft, title })} />
      <Text style={styles.muted}>You can display Moshe here even if the shiur is named Aharon. This title is saved only for the carousel.</Text>
      <TextInput placeholder="Alt text (optional)" placeholderTextColor="#59636E" style={styles.input} value={draft.altText} onChangeText={(altText) => setDraft({ ...draft, altText })} />
      <TextInput placeholder="Subtitle (e.g. Rabbi name)" placeholderTextColor="#59636E" style={styles.input} value={draft.subtitle} onChangeText={(subtitle) => setDraft({ ...draft, subtitle })} />
      <Text style={styles.panelTitle}>Choose a shiur</Text>
      <TextInput accessibilityLabel="Search shiurim for carousel" placeholder="Search by title or Rabbi" placeholderTextColor="#59636E" style={styles.input} value={query} onChangeText={setQuery} />
      {catalogLoading && <Text style={styles.muted}>Loading shiurim…</Text>}
      {catalogError && <Text style={styles.message}>{catalogError}</Text>}
      {!catalogLoading && query.trim() && !matches.length && <Text style={styles.muted}>No matching shiurim.</Text>}
      {(query.trim() || !draft.recordingId) && matches.map(recording => <Pressable key={recording.id} accessibilityLabel={`Select ${recording.title || recording.name}`} onPress={() => {
        setDraft(current => ({ ...current, title: recording.title || recording.name, subtitle: recording.rabbiName || '', recordingId: recording.id, link: `/recordings/${recording.id}` }));
        setQuery('');
      }} style={[styles.row, { alignItems: 'flex-start' }]}>
        <View style={styles.copy}><Text style={styles.title}>{recording.title || recording.name}</Text><Text style={styles.meta}>{recording.rabbiName || 'Shivti'}</Text></View><Text style={styles.action}>{draft.recordingId === recording.id ? 'Selected' : 'Select'}</Text>
      </Pressable>)}
      <TextInput placeholder="Recording ID (optional)" placeholderTextColor="#59636E" style={styles.input} value={draft.recordingId} onChangeText={(recordingId) => setDraft({ ...draft, recordingId })} />
      <TextInput autoCapitalize="none" placeholder="Image URL (optional; overrides recording artwork)" placeholderTextColor="#59636E" style={styles.input} value={draft.coverUrl} onChangeText={(coverUrl) => setDraft({ ...draft, coverUrl })} />
      <TextInput placeholder="Link (optional, e.g. /recordings/xyz)" placeholderTextColor="#59636E" style={styles.input} value={draft.link} onChangeText={(link) => setDraft({ ...draft, link })} />
      <TextInput placeholder="Countdown date/time ISO (optional, upcoming events)" placeholderTextColor="#59636E" style={styles.input} value={draft.countdownAt} onChangeText={(countdownAt) => setDraft({ ...draft, countdownAt })} />
      <Pressable onPress={() => void pickImage()} style={styles.secondary}><Text style={styles.action}>{image ? `Selected: ${image.name}` : 'Choose carousel image'}</Text></Pressable>
      <Pressable onPress={() => void run(save)} style={styles.button}><Text style={styles.buttonText}>{editingId ? 'Save item' : 'Add item'}</Text></Pressable>
      {editingId && <Pressable onPress={() => { setEditingId(null); setImage(null); setDraft({ title: '', altText: '', subtitle: '', recordingId: '', coverUrl: '', link: '', countdownAt: '' }); }}><Text style={styles.action}>Cancel edit</Text></Pressable>}
    </View>
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>Current carousel ({sorted.length})</Text>
      {sorted.length ? sorted.map((item, index) => <View key={item.id} style={styles.row}>
        <View style={styles.copy}>
          <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
          <Text style={styles.meta}>{item.kind || 'custom'}{item.subtitle ? ` · ${item.subtitle}` : ''}{item.coverUrl ? ' · custom image' : ' · recording/fallback image'}{item.enabled === false ? ' · hidden' : ''}</Text>
        </View>
        <Pressable disabled={!index} onPress={() => void run(()=>move(index, -1))}><Text style={[styles.action, !index && styles.disabled]}>Up</Text></Pressable>
        <Pressable disabled={index === sorted.length - 1} onPress={() => void run(()=>move(index, 1))}><Text style={[styles.action, index === sorted.length - 1 && styles.disabled]}>Down</Text></Pressable>
        <Pressable onPress={() => { setEditingId(item.id); setImage(null); setDraft({ title: item.title, altText: item.altText || '', subtitle: item.subtitle || '', recordingId: item.recordingId || '', coverUrl: item.coverUrl || '', link: item.link || '', countdownAt: item.countdownAt || '' }); }}><Text style={styles.action}>Edit</Text></Pressable>
        <Pressable onPress={() => void run(()=>update(item, { enabled: item.enabled === false }))}><Text style={styles.action}>{item.enabled === false ? 'Show' : 'Hide'}</Text></Pressable>
        <Pressable onPress={() => void run(()=>remove(item))}><Text style={styles.remove}>Remove</Text></Pressable>
      </View>) : <Text style={styles.empty}>Add an item with artwork to start the homepage carousel.</Text>}
    </View>
    {message ? <Text style={styles.message}>{message}</Text> : null}
  </AdminShell>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 20 },
  panelTitle: { color: '#193b42', fontSize: 17, fontWeight: '700' }, muted: { color: '#50686d', fontSize: 12, lineHeight: 18, marginTop: 7 },
  input: { backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, color: '#193b42', fontSize: 13, marginTop: 10, paddingHorizontal: 12, paddingVertical: 9 },
  button: { alignSelf: 'flex-start', backgroundColor: '#086963', borderRadius: 6, marginTop: 12, paddingHorizontal: 14, paddingVertical: 9 }, secondary: { alignSelf: 'flex-start', marginTop: 12 }, buttonText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
  row: { alignItems: 'center', borderBottomColor: '#cddcd6', borderBottomWidth: 1, flexDirection: 'row', gap: 9, paddingVertical: 14 }, copy: { flex: 1 }, title: { color: '#193b42', fontSize: 14, fontWeight: '700' }, meta: { color: '#50686d', fontSize: 11, marginTop: 4 },
  action: { color: '#086963', fontSize: 11, fontWeight: '700' }, disabled: { color: '#59636E' }, remove: { color: '#a52d36', fontSize: 11, fontWeight: '700' }, empty: { color: '#50686d', marginTop: 14 }, message: { color: '#086963', marginTop: 14, textAlign: 'center' },
});
