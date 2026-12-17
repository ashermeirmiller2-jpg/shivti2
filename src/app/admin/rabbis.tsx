import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { AdminLogin, AdminShell, adminApiUrl, adminFetch, useAdminSession } from '@/components/admin-shell';

import { invalidatePublicCache } from '@/lib/public-api-cache';

type Rabbi = { id: string; name: string; description: string; biography?: string; photoUrl: string | null; featured: boolean; enabled: boolean; sortOrder: number };
type Recording = { id: string; title: string; rabbiId?: string | null; rabbiName?: string | null; sortOrder?: number; durationSeconds?: number | null };
const empty = { name: '', description: '', biography: '', featured: false, enabled: true, sortOrder: '0' };

async function readAdminJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Server returned an invalid response (${response.status})`);
  }
}

export default function RabbisAdmin() {
  const session = useAdminSession();
  const [rabbis, setRabbis] = useState<Rabbi[]>([]);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ uri: string; type: string; file?: Blob; name?: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
  const load = async () => {
    try {
      const [rabbiResponse, recordingResponse] = await Promise.all([
        adminFetch(session.token!, '/api/admin/rabbis'),
        adminFetch(session.token!, '/api/admin/recordings'),
      ]);
      const rabbiPayload = await readAdminJson<{ rabbis?: Rabbi[]; error?: string }>(rabbiResponse);
      const recordingPayload = await readAdminJson<{ recordings?: Recording[]; error?: string }>(recordingResponse);
      if (!rabbiResponse.ok) throw new Error(rabbiPayload.error || 'Unable to load Rabbis');
      if (!recordingResponse.ok) throw new Error(recordingPayload.error || 'Unable to load recordings');
      setRabbis(rabbiPayload.rabbis || []);
      setRecordings(recordingPayload.recordings || []);
    } catch (error) {
      setMessage(error instanceof Error && error.name === 'AbortError' ? 'Loading Rabbis timed out. Please try again.' : error instanceof Error ? error.message : 'Unable to load Rabbis');
    }
  };
  useEffect(() => { if (session.token) void load(); }, [session.token]);

  const editingRabbi = rabbis.find((rabbi) => rabbi.id === editing);
  const [recordingSearch,setRecordingSearch]=useState('');
  const [rowLimit,setRowLimit]=useState(16);
  const assigned = useMemo(() => recordings.filter((recording) => recording.rabbiId === editing).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.title.localeCompare(b.title)), [editing, recordings]);
  const available = useMemo(() => recordings.filter((recording) => recording.rabbiId !== editing), [editing, recordings]);
  if (!session.token) return <AdminLogin onLogin={session.setToken} />;
  const set = (key: keyof typeof empty, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));
  const edit = (rabbi: Rabbi) => { setEditing(rabbi.id); setForm({ name: rabbi.name, description: rabbi.description, biography: rabbi.biography || '', featured: rabbi.featured, enabled: rabbi.enabled, sortOrder: String(rabbi.sortOrder) }); setPhoto(null); setMessage(null); };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const body = { ...form, sortOrder: Number(form.sortOrder) };
      const response = await adminFetch(session.token!, editing ? `/api/admin/rabbis/${editing}` : '/api/admin/rabbis', { method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = await readAdminJson<{ rabbi?: Rabbi; error?: string }>(response);
      if (!response.ok || !payload.rabbi) return setMessage(payload.error || 'Unable to save Rabbi');
      const savedRabbi = payload.rabbi;
      setRabbis((current) => current.some((rabbi) => rabbi.id === savedRabbi.id)
        ? current.map((rabbi) => rabbi.id === savedRabbi.id ? savedRabbi : rabbi)
        : [...current, savedRabbi]);
      if (photo) {
        setEditing(savedRabbi.id);
        const data = new FormData();
        data.append('image', photo.file || { uri: photo.uri, name: photo.name || 'rabbi-cover.jpg', type: photo.type } as unknown as Blob);
        let photoResponse: Response;
        let photoPayload: { error?: string; code?: string };
        try {
          photoResponse = await adminFetch(session.token!, `/api/admin/rabbis/${savedRabbi.id}/photo`, { method: 'POST', body: data });
          photoPayload = await readAdminJson<{ error?: string; code?: string }>(photoResponse);
        } catch (error) {
          const detail = error instanceof Error ? error.message : 'Upload request failed';
          return setMessage(`Rabbi details saved, but the cover upload failed: ${detail}. Retry Save changes to upload the cover.`);
        }
        if (!photoResponse.ok) return setMessage(`Rabbi details saved, but the cover upload failed: ${photoPayload.error || 'Upload failed'}${photoPayload.code ? ` (${photoPayload.code})` : ''}. Retry Save changes to upload the cover.`);
      }
      invalidatePublicCache();
      setForm(empty); setEditing(null); setPhoto(null); setMessage('Rabbi saved. Its cover is used for every shiur by this Rabbi.'); void load();
    } catch (error) {
      setMessage(error instanceof Error && error.name === 'AbortError' ? 'Saving Rabbi timed out. Please try again.' : error instanceof Error ? error.message : 'Unable to save Rabbi');
    } finally {
      setSaving(false);
    }
  };
  const choosePhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
    if (!result.canceled && result.assets[0]?.uri) {
      const asset = result.assets[0];
      setPhoto({ uri: asset.uri, type: asset.mimeType || 'image/jpeg', file: asset.file, name: asset.file?.name });
    }
  };
  const updateRecording = async (recording: Recording, patch: Partial<Recording>) => {
    const response = await fetch(adminApiUrl(`/api/admin/recordings/${recording.id}`), { method: 'PATCH', headers, body: JSON.stringify(patch) });
    if (!response.ok) { setMessage('Unable to update the Rabbi’s shiurim.'); return; }
    void load();
  };
  const move = (index: number, direction: -1 | 1) => {
    const other = assigned[index + direction]; const current = assigned[index];
    if (!other || !current) return;
    void Promise.all([
      updateRecording(current, { sortOrder: other.sortOrder || index + direction }),
      updateRecording(other, { sortOrder: current.sortOrder || index }),
    ]);
  };

  return <AdminShell token={session.token} title="Rabbi Management"><View style={styles.panel}>
    <Text style={styles.panelTitle}>{editing ? 'Edit Rabbi' : 'Add Rabbi'}</Text>
    {photo?.uri || editingRabbi?.photoUrl ? <Image source={{ uri: photo?.uri || adminApiUrl(editingRabbi!.photoUrl!) }} contentFit="cover" style={styles.coverPreview} /> : null}
    {(['name', 'description', 'biography', 'sortOrder'] as const).map((key) => <View key={key}><Text style={styles.label}>{key === 'sortOrder' ? 'Sort order' : key[0].toUpperCase() + key.slice(1)}</Text><TextInput multiline={key === 'description' || key === 'biography'} keyboardType={key === 'sortOrder' ? 'numeric' : 'default'} onChangeText={(value) => set(key, value)} placeholder={key === 'name' ? 'Rabbi name' : `Optional ${key}`} placeholderTextColor="#50686d" style={[styles.input, (key === 'description' || key === 'biography') && styles.textarea]} value={String(form[key])} /></View>)}
    <View style={styles.toggle}><Text style={styles.label}>Active</Text><Switch onValueChange={(value) => set('enabled', value)} value={form.enabled} trackColor={{ false: '#cddcd6', true: '#086963' }} /></View>
    <View style={styles.toggle}><Text style={styles.label}>Featured</Text><Switch onValueChange={(value) => set('featured', value)} value={form.featured} trackColor={{ false: '#cddcd6', true: '#086963' }} /></View>
    <Pressable onPress={() => void choosePhoto()} style={styles.secondary}><Text style={styles.secondaryText}>{photo ? 'New cover selected' : editingRabbi?.photoUrl ? 'Replace Rabbi cover' : 'Choose Rabbi cover'}</Text></Pressable>
    <Text style={styles.muted}>One shared cover for this Rabbi and all of their shiurim. Replace it here, then save changes to update the entire library.</Text>
    {editingRabbi?.photoUrl ? <Pressable accessibilityRole="button" onPress={async () => {
      try {
        const response = await adminFetch(session.token!, `/api/admin/rabbis/${editingRabbi.id}/photo`, { method: 'DELETE' });
        const payload = await readAdminJson<{ error?: string }>(response);
        if (!response.ok) throw new Error(payload.error || 'Unable to remove cover');
        invalidatePublicCache(); setPhoto(null); setMessage('Shared cover removed.'); void load();
      } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to remove cover'); }
    }}><Text style={styles.delete}>Remove Rabbi cover</Text></Pressable> : null}
    <Pressable disabled={saving} onPress={() => void save()} style={[styles.primary, saving && { opacity: 0.5 }]}><Text style={styles.primaryText}>{saving ? 'Saving...' : editing ? 'Save changes' : 'Add Rabbi'}</Text></Pressable>
    {editing ? <Pressable onPress={() => { setEditing(null); setForm(empty); }}><Text style={styles.cancel}>Cancel edit</Text></Pressable> : null}
  </View>
  {editing ? <View style={styles.panel}><Text style={styles.panelTitle}>Rabbi’s shiurim</Text><Text style={styles.muted}>Choose recordings for this Rabbi and use Up/Down to set their public order. Assigning a recording already associated with another Rabbi reassigns it here.</Text><TextInput style={styles.input} placeholder="Find a shiur by title" value={recordingSearch} onChangeText={v=>{setRecordingSearch(v);setRowLimit(16)}}/>{assigned.map((recording,index)=>({recording,index})).filter(({recording})=>recording.title.toLowerCase().includes(recordingSearch.toLowerCase())).slice(0,rowLimit).map(({recording,index}) => <View key={recording.id} style={styles.row}><Text style={styles.rowTitle} numberOfLines={1}>{recording.title}</Text><Pressable disabled={index === 0} onPress={() => move(index, -1)}><Text style={[styles.action, index === 0 && styles.disabled]}>Up</Text></Pressable><Pressable disabled={index === assigned.length - 1} onPress={() => move(index, 1)}><Text style={[styles.action, index === assigned.length - 1 && styles.disabled]}>Down</Text></Pressable><Pressable onPress={() => void updateRecording(recording, { rabbiId: null, rabbiName: null })}><Text style={styles.delete}>Remove</Text></Pressable></View>)}{available.filter(r=>r.title.toLowerCase().includes(recordingSearch.toLowerCase())).slice(0,rowLimit).map((recording) => <View key={recording.id} style={styles.row}><Text style={styles.rowTitle} numberOfLines={1}>{recording.title}</Text><Pressable onPress={() => void updateRecording(recording, { rabbiId: editing, rabbiName: editingRabbi?.name, sortOrder: assigned.length })}><Text style={styles.action}>Assign</Text></Pressable></View>)}{[assigned,available].some(rows=>rows.filter(r=>r.title.toLowerCase().includes(recordingSearch.toLowerCase())).length>rowLimit)&&<Pressable onPress={()=>setRowLimit(n=>n+16)}><Text style={styles.action}>Show more matches</Text></Pressable>}</View> : null}
  <View style={styles.panel}><Text style={styles.panelTitle}>Rabbis ({rabbis.length})</Text>{rabbis.map((rabbi) => <View key={rabbi.id} style={styles.row}><View style={styles.copy}><Text style={styles.rowTitle}>{rabbi.name}</Text><Text style={styles.rowMeta}>{rabbi.photoUrl ? 'Cover set' : 'Fallback cover'} · {rabbi.enabled ? 'Visible' : 'Hidden'}</Text></View><Pressable onPress={() => edit(rabbi)}><Text style={styles.action}>Manage</Text></Pressable></View>)}</View>
  {message ? <Text style={styles.message}>{message}</Text> : null}
  </AdminShell>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 20 }, panelTitle: { color: '#193b42', fontSize: 17, fontWeight: '700' },
  label: { color: '#50686d', fontSize: 12, fontWeight: '700', marginTop: 14 }, input: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, color: '#193b42', minHeight: 46, marginTop: 6, paddingHorizontal: 12 }, textarea: { minHeight: 84, paddingTop: 12 },
  toggle: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }, primary: { alignItems: 'center', backgroundColor: '#086963', borderRadius: 8, justifyContent: 'center', marginTop: 16, minHeight: 48 }, primaryText: { color: '#ffffff', fontWeight: '800' },
  secondary: { alignItems: 'center', borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, justifyContent: 'center', marginTop: 14, minHeight: 44 }, secondaryText: { color: '#086963', fontWeight: '700' }, coverPreview: { alignSelf: 'center', borderRadius: 12, height: 128, marginTop: 16, width: 128 },
  row: { alignItems: 'center', borderBottomColor: '#cddcd6', borderBottomWidth: 1, flexDirection: 'row', gap: 12, paddingVertical: 12 }, copy: { flex: 1 }, rowTitle: { color: '#193b42', flex: 1, fontSize: 14, fontWeight: '700' }, rowMeta: { color: '#50686d', fontSize: 11, marginTop: 4 }, action: { color: '#086963', fontWeight: '700' }, disabled: { color: '#59636E' }, delete: { color: '#a52d36', fontSize: 12, fontWeight: '700', marginTop: 12 }, cancel: { color: '#50686d', marginTop: 14, textAlign: 'center' }, muted: { color: '#50686d', fontSize: 12, marginTop: 7 }, message: { color: '#086963', marginTop: 14, textAlign: 'center' },
});
