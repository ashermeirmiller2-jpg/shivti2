import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { invalidatePublicCache } from '@/lib/public-api-cache';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AdminLogin, AdminShell, adminApiUrl, adminFetch, useAdminSession } from '@/components/admin-shell';

type Item = {
  id: string;
  title: string;
  source?:string;
  featuredMode?:'auto'|'pin'|'exclude';
  name?: string;
  recordedDateLabel?: string | null;
  description?: string;
  rabbiId?: string | null;
  categoryId?: string | null;
  category?: string | null;
  rabbiName?: string | null;
  durationSeconds?: number | null;
  coverUrl?: string | null;
  visible?: boolean;
  featured?: boolean;
  trending?: boolean;
  new?: boolean;
  sortOrder?: number;
  shiurStartSeconds?: number | null;
  shiurStartSource?: 'automatic' | 'manual' | null;
  shiurStartConfidence?: number | null;
  shiurSkipEnabled?: boolean;
};

type Option = { id: string; name: string };

function formatShiurStart(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'Not set';
  const total = Math.max(0, Math.floor(value));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export default function RecordingsAdmin() {
  const router = useRouter();
  const {edit}=useLocalSearchParams<{edit?:string}>();
  const session = useAdminSession();
  const [items, setItems] = useState<Item[]>([]);
  const [rabbis, setRabbis] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ rabbi: '', category: '', visibility: 'all', featured: 'all', new: 'all', title: 'all', source: 'all' });
  const [editing, setEditing] = useState<Item | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [recovering, setRecovering] = useState(false);

  const load = async () => {
    const headers = { Authorization: `Bearer ${session.token}` };
    const [recordingsResponse, rabbisResponse, contentResponse] = await Promise.all([
      adminFetch(session.token!, '/api/admin/recordings', { headers }),
      adminFetch(session.token!, '/api/admin/rabbis', { headers }),
      adminFetch(session.token!, '/api/admin/content', { headers }),
    ]);
    const recordings = await recordingsResponse.json() as { recordings?: Item[] };
    const rabbiPayload = await rabbisResponse.json() as { rabbis?: Option[] };
    const content = await contentResponse.json() as { content?: { rabbis?: Option[]; categories?: Option[] } };
    if (!recordingsResponse.ok) throw Error('Unable to load recordings.');
    setItems(recordings.recordings || []);
    setRabbis(rabbiPayload.rabbis || []);
    setCategories(content.content?.categories || []);
  };

  useEffect(() => { if (session.token) void load().catch(e=>setMessage(e.message)); }, [session.token]);

  useEffect(()=>{
    if(!edit||!items.length)return;
    const item=items.find(r=>r.id===edit);
    if(item){setQuery(item.title);setEditing({...item});}
    router.setParams({edit:undefined});
  },[edit,items,router]);

  const [limit,setLimit]=useState(24);
  const filtered = useMemo(() => items.filter((item) => {
    const text = query.trim().toLowerCase();
    return (!text || item.title.toLowerCase().includes(text))
      && (filters.source==='all'||(filters.source==='imported')===Boolean(item.source && item.source!=='drive'))
      && (!filters.rabbi || item.rabbiId === filters.rabbi)
      && (!filters.category || item.categoryId === filters.category)
      && (filters.title === 'all' || !item.title.trim())
      && (filters.visibility === 'all' || (filters.visibility === 'visible') === (item.visible !== false))
      && (filters.featured === 'all' || (filters.featured === 'yes') === (item.featuredMode==='pin'))
      && (filters.new === 'all' || (filters.new === 'yes') === Boolean(item.new));
  }), [items, query, filters]);

  if (!session.token) return <AdminLogin onLogin={session.setToken} />;

  const save = async () => {
    if (!editing) return;
    await saveEditing(editing);
  };

  const saveEditing = async (item: Item) => {
    if (saving || !session.token) return;
    setSaving(true);
    const body = {
      title: item.title,
      description: item.description || '',
      rabbiId: item.rabbiId || null,
      categoryId: item.categoryId || null,
      visible: item.visible !== false,
      featuredMode: item.featuredMode || 'auto',
      trending: Boolean(item.trending),
      new: Boolean(item.new),
      sortOrder: Number(item.sortOrder || 0),
      shiurStartSeconds: item.shiurStartSeconds === null || item.shiurStartSeconds === undefined ? null : Number(item.shiurStartSeconds),
      shiurStartConfidence: item.shiurStartConfidence === null || item.shiurStartConfidence === undefined ? null : Number(item.shiurStartConfidence),
      shiurStartSource: item.shiurStartSource || null,
      shiurSkipEnabled: Boolean(item.shiurSkipEnabled),
    };
    try {
      const response = await adminFetch(session.token, `/api/admin/recordings/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Unable to save recording');
      setMessage('Recording saved');
      invalidatePublicCache();
      setEditing(null);
      void load();
    } catch (error) {
      setMessage(error instanceof DOMException && error.name === 'AbortError' ? 'Saving took too long. Please try again.' : error instanceof Error ? error.message : 'Unable to save recording');
    } finally {
      setSaving(false);
    }
  };

  const missingTitleCount = items.filter((item) => !item.title.trim()).length;

  const recoverTitles = async () => {
    if (recovering || !session.token) return;
    setRecovering(true);
    setMessage('Checking untitled recordings for embedded title tags…');
    try {
      const response = await adminFetch(session.token, '/api/admin/recordings/recover-titles', { method: 'POST' });
      const payload = await response.json() as { error?: string; checked?: number; recovered?: number; remainingToCheck?: number };
      if (!response.ok) throw new Error(payload.error || 'Unable to recover titles');
      setMessage(`Checked ${payload.checked ?? 0}, recovered ${payload.recovered ?? 0}. ${payload.remainingToCheck ? `${payload.remainingToCheck} more to check — run again.` : 'All untitled recordings have been checked.'}`);
      void load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to recover titles');
    } finally {
      setRecovering(false);
    }
  };

  const update = (key: keyof Item, value: string | boolean | number | null) => setEditing((current) => current ? { ...current, [key]: value } : current);

  const reAnalyze = async (id: string) => {
    const response = await adminFetch(session.token!, `/api/admin/recordings/${id}/analyze-shiur-start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
    });
    const payload = await response.json() as { error?: string; detected?: { startSeconds?: number }; recording?: Item };
    if (!response.ok) {
      setMessage(payload.error || 'Unable to analyze shiur start');
      return;
    }
    if (payload.recording) setEditing(payload.recording);
    setMessage(payload.detected?.startSeconds ? `Shiur start detected at ${formatShiurStart(payload.detected.startSeconds)}` : 'Speech-start analysis finished.');
    void load();
  };

  return (
    <AdminShell token={session.token} title="Recording Management">
      {editing && (
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Edit metadata</Text>
          <Editor label="Title" value={editing.title} onChange={(value) => update('title', value)} />
          <Editor label="Description" value={editing.description || ''} onChange={(value) => update('description', value)} multiline />
          <Filter label="Rabbi" value={editing.rabbiId || ''} options={[{ id: '', name: 'Unassigned' }, ...rabbis]} onChange={(value) => update('rabbiId', value || null)} />
          <Filter label="Category" value={editing.categoryId || ''} options={[{ id: '', name: 'Unassigned' }, ...categories]} onChange={(value) => update('categoryId', value || null)} />
          <Editor label="Sort order" value={String(editing.sortOrder || 0)} onChange={(value) => update('sortOrder', Number(value) || 0)} />

          <View style={styles.skipSection}>
            <Text style={styles.panelTitle}>Shiur Start</Text>
            <Text style={styles.meta}>{editing.shiurStartSeconds ? `Detected start: ${formatShiurStart(editing.shiurStartSeconds)}` : 'Detected start: Not set'}</Text>
            <Text style={styles.meta}>{editing.shiurStartConfidence ? `Confidence: ${Math.round((editing.shiurStartConfidence || 0) * 100)}%` : 'Confidence: Not available'}</Text>
            <TextInput
              keyboardType="numeric"
              onChangeText={(value) => update('shiurStartSeconds', value === '' ? null : Number(value))}
              placeholder="Shiur start in seconds"
              placeholderTextColor="#50686d"
              style={styles.input}
              value={editing.shiurStartSeconds === null || editing.shiurStartSeconds === undefined ? '' : String(editing.shiurStartSeconds)}
            />
            <View style={styles.buttonRow}>
              <Pressable onPress={() => { const next = { ...editing, shiurStartSource: 'manual' as const, shiurSkipEnabled: true }; setEditing(next); void saveEditing(next); }} style={styles.primary}><Text style={styles.primaryText}>Accept</Text></Pressable>
              <Pressable onPress={() => { update('shiurStartSource', 'manual'); update('shiurSkipEnabled', true); }} style={styles.secondary}><Text style={styles.secondaryText}>Edit Timestamp</Text></Pressable>
              <Pressable onPress={() => { const next = { ...editing, shiurSkipEnabled: false }; setEditing(next); void saveEditing(next); }} style={styles.secondary}><Text style={styles.secondaryText}>Disable Skip</Text></Pressable>
              {(!editing.source||editing.source==='drive') && <Pressable onPress={() => void reAnalyze(editing.id)} style={styles.secondary}><Text style={styles.secondaryText}>{editing.shiurStartSeconds ? 'Re-analyze' : 'Analyze'}</Text></Pressable>}
            </View>
          </View>

          <Toggle label="Visible" value={editing.visible !== false} onChange={(value) => update('visible', value)} />
          <Filter label="Homepage Featured" value={editing.featuredMode || 'auto'} options={[{id:'auto',name:'Automatic'},{id:'pin',name:'Pinned'},{id:'exclude',name:'Excluded'}]} onChange={value=>update('featuredMode',value)}/>
          <Toggle label="Trending" value={Boolean(editing.trending)} onChange={(value) => update('trending', value)} />
          <Toggle label="New" value={Boolean(editing.new)} onChange={(value) => update('new', value)} />

          <Pressable disabled={saving} onPress={() => void save()} style={[styles.primary, saving && styles.disabled]}><Text style={styles.primaryText}>{saving ? 'Saving...' : 'Save metadata'}</Text></Pressable>
          <Pressable onPress={() => router.push('/admin/covers')} style={styles.coverLink}><Text style={styles.action}>Open Cover Manager</Text></Pressable>
          <Pressable onPress={() => setEditing(null)}><Text style={styles.cancel}>Cancel</Text></Pressable>
        </View>
      )}
      <View style={styles.panel}>
        <Text style={styles.panelTitle}>Recording library</Text>
        <Text style={styles.muted}>Edit the details listeners see and hear for any shiur.</Text>
        <Text style={styles.muted}>{missingTitleCount} recordings have no title. Titles are only taken from the saved title, a readable Drive filename, or the audio file's own title tag.</Text>
        <Pressable disabled={recovering} onPress={() => void recoverTitles()}><Text style={styles.action}>{recovering ? 'Checking…' : 'Recover titles from audio tags'}</Text></Pressable>
        <TextInput onChangeText={setQuery} placeholder="Search by title" placeholderTextColor="#50686d" style={styles.input} value={query} />
        <View style={styles.filters}>
          <Filter label="Source" value={filters.source} options={[{id:'all',name:'All'},{id:'drive',name:'Drive'},{id:'imported',name:'Imported'}]} onChange={source=>setFilters(current=>({...current,source}))}/>
          <Filter label="Rabbi" value={filters.rabbi} options={rabbis} onChange={(rabbi) => setFilters((current) => ({ ...current, rabbi }))} />
          <Filter label="Category" value={filters.category} options={categories} onChange={(category) => setFilters((current) => ({ ...current, category }))} />
          <Filter label="Title" value={filters.title} options={[{ id: 'all', name: 'All' }, { id: 'missing', name: 'Needs title' }]} onChange={(value) => setFilters((current) => ({ ...current, title: value }))} />
          <Filter label="Visibility" value={filters.visibility} options={[{ id: 'all', name: 'All' }, { id: 'visible', name: 'Visible' }, { id: 'hidden', name: 'Hidden' }]} onChange={(visibility) => setFilters((current) => ({ ...current, visibility }))} />
          <Filter label="Featured" value={filters.featured} options={[{ id: 'all', name: 'All' }, { id: 'yes', name: 'Yes' }, { id: 'no', name: 'No' }]} onChange={(featured) => setFilters((current) => ({ ...current, featured }))} />
          <Filter label="New" value={filters.new} options={[{ id: 'all', name: 'All' }, { id: 'yes', name: 'Yes' }, { id: 'no', name: 'No' }]} onChange={(value) => setFilters((current) => ({ ...current, new: value }))} />
        </View>
      </View>

      {filtered.slice(0,limit).map((item) => (
        <View key={item.id} style={styles.row}>
          <View style={styles.copy}>
            <Text style={styles.rowTitle}>{item.title.trim() || 'Needs title — click Edit to enter it'}</Text>
            {!item.title.trim() && <Text style={styles.meta}>File: {item.name || item.id}{item.recordedDateLabel ? ` · ${item.recordedDateLabel}` : ''}</Text>}
            <Text style={styles.meta}>{item.source==='torahanytime'?'TorahAnytime':item.source||'Drive'} · {item.rabbiName || 'Unassigned Rabbi'} · {item.durationSeconds ? `${Math.round(item.durationSeconds / 60)} min` : 'Duration unavailable'} · {item.coverUrl ? 'Cover set' : 'Fallback cover'}</Text>
            <Text style={styles.meta}>{item.visible === false ? 'Hidden' : 'Visible'} · {item.featuredMode==='pin'?'Pinned':item.featuredMode==='exclude'?'Excluded from Featured':'Automatic Featured'} · {item.trending ? 'Trending' : 'Not trending'}</Text>
          </View>
          <Pressable onPress={() => setEditing({ ...item })}><Text style={styles.action}>Edit</Text></Pressable>
        </View>
      ))}

      <Text style={styles.meta}>{filtered.length} matching recordings</Text>{limit<filtered.length&&<Pressable onPress={()=>setLimit(n=>n+24)}><Text style={styles.action}>Show more recordings</Text></Pressable>}



      {message && <Text style={styles.message}>{message}</Text>}
    </AdminShell>
  );
}

function Editor({ label, value, onChange, multiline = false }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <TextInput multiline={multiline} onChangeText={onChange} style={[styles.input, multiline && styles.textarea]} value={value} />
    </>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Text style={styles.label}>{label}</Text>
      <Switch onValueChange={onChange} value={value} trackColor={{ false: '#cddcd6', true: '#086963' }} />
    </View>
  );
}

function Filter({ label, value, options, onChange }: { label: string; value: string; options: Option[]; onChange: (value: string) => void }) {
  return (
    <View style={styles.filter}>
      <Text style={styles.label}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options}>
        {options.map((option) => (
          <Pressable key={option.id} onPress={() => onChange(option.id)} style={[styles.option, value === option.id && styles.selected]}>
            <Text style={styles.optionText}>{option.name}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 20 },
  panelTitle: { color: '#193b42', fontSize: 17, fontWeight: '700' },
  muted: { color: '#50686d', fontSize: 12, lineHeight: 18, marginTop: 7 },
  input: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, color: '#193b42', fontSize: 14, marginTop: 8, padding: 10 },
  textarea: { minHeight: 84, textAlignVertical: 'top' },
  label: { color: '#193b42', fontSize: 12, fontWeight: '700', marginTop: 14 },
  toggle: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 },
  filter: { marginTop: 14 },
  filters: { gap: 8 },
  options: { gap: 8, paddingRight: 6 },
  option: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  selected: { backgroundColor: '#cce8df', borderColor: '#086963' },
  optionText: { color: '#193b42', fontSize: 12, fontWeight: '700' },
  row: { alignItems: 'center', backgroundColor: '#ffffff', borderColor: '#eff5f2', borderRadius: 10, borderWidth: 1, flexDirection: 'row', justifyContent: 'space-between', marginTop: 12, padding: 12 },
  copy: { flex: 1 },
  rowTitle: { color: '#193b42', fontSize: 14, fontWeight: '700' },
  meta: { color: '#50686d', fontSize: 12, marginTop: 5 },
  action: { color: '#086963', fontWeight: '700' },
  primary: { backgroundColor: '#086963', borderRadius: 8, marginTop: 18, paddingHorizontal: 12, paddingVertical: 10 },
  primaryText: { color: '#ffffff', fontWeight: '800' },
  secondary: { backgroundColor: '#ffffff', borderColor: '#193b42', borderRadius: 8, borderWidth: 1, marginTop: 10, paddingHorizontal: 12, paddingVertical: 10 },
  secondaryText: { color: '#142950', fontWeight: '700' },
  skipSection: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 10, borderWidth: 1, marginTop: 18, padding: 14 },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  coverLink: { marginTop: 10 },
  cancel: { color: '#a52d36', marginTop: 10, textAlign: 'center' },
  message: { color: '#086963', fontSize: 12, marginTop: 12 },
  disabled: { opacity: 0.5 },
});
