import { invalidatePublicCache } from '@/lib/public-api-cache';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { AdminLogin, AdminShell, adminApiUrl, adminFetch, useAdminSession } from '@/components/admin-shell';

type Category = { id: string; name: string; description: string; enabled: boolean; sortOrder: number; imageUrl?: string | null; parentId?: string | null; folderIds?: string[]; calendarDate?: string | null; calendarTime?: string | null; timeZone?: string };
type Recording = { id: string; title: string; rabbiName?:string; folderPath?:{name:string}[]; categoryId: string | null };
type DriveFolder = { id: string; name: string; parentId: string | null };
const empty = { name: '', description: '', enabled: true, sortOrder: '0', parentId: '', calendarDate: '', calendarTime: '', timeZone: '' };

export default function CategoriesAdmin() {
  const session = useAdminSession();
  const [categories, setCategories] = useState<Category[]>([]);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const editingCategory = categories.find((category) => category.id === editing);
  const [defaultTimeZone, setDefaultTimeZone] = useState('America/New_York');
  const [driveFolders, setDriveFolders] = useState<DriveFolder[]>([]);
  const [driveFolder, setDriveFolder] = useState<DriveFolder | null>(null);
  const [drivePath, setDrivePath] = useState<DriveFolder[]>([]);
  const [selectedFolderCategory, setSelectedFolderCategory] = useState<string | null>(null);
  const [weeklyParshaCategoryId, setWeeklyParshaCategoryId] = useState<string | null>(null);

  const [section,setSection]=useState('Shiurim');
  const [search,setSearch]=useState('');
  const [unfiled,setUnfiled]=useState(false);
  const [offset,setOffset]=useState(0);
  const [chosen,setChosen]=useState<string[]>([]);
  const [destination,setDestination]=useState('');
  const [destQuery,setDestQuery]=useState('');
  const [ready,setReady]=useState(false);
  const auth = { Authorization: `Bearer ${session.token}` };
  const headers = { ...auth, 'Content-Type': 'application/json' };
  const load = async () => {
    const [categoryResponse, recordingResponse, driveResponse, contentResponse] = await Promise.all([
      adminFetch(session.token!, '/api/admin/categories', { headers: auth }),
      adminFetch(session.token!, '/api/admin/recordings', { headers: auth }),
      adminFetch(session.token!, '/api/admin/drive/folders', { headers: auth }),
      adminFetch(session.token!, '/api/admin/content', { headers: auth }),
    ]);
    if (![categoryResponse,recordingResponse,driveResponse,contentResponse].every(response=>response.ok)) throw Error('Unable to load the library.');
    const categoryPayload = await categoryResponse.json() as { categories?: Category[]; defaultTimeZone?: string };
    const recordingPayload = await recordingResponse.json() as { recordings?: Recording[] };
    setCategories(categoryPayload.categories || []);
    setDefaultTimeZone(categoryPayload.defaultTimeZone || 'America/New_York');
    setRecordings(recordingPayload.recordings || []);
    const drivePayload = await driveResponse.json() as { folder?: DriveFolder; folders?: DriveFolder[] };
    setDriveFolder(drivePayload.folder || null);
    setDriveFolders(drivePayload.folders || []);
    setDrivePath(drivePayload.folder ? [drivePayload.folder] : []);
    setSelectedFolderCategory((current) => current || categoryPayload.categories?.[0]?.id || null);
    const contentPayload = await contentResponse.json() as { content?: { settings?: { weeklyParshaCategoryId?: string | null } } };
    setReady(true);
    setWeeklyParshaCategoryId(contentPayload.content?.settings?.weeklyParshaCategoryId || categoryPayload.categories?.find((category) => category.name.toLowerCase() === 'shmuzin')?.id || null);
  };
  useEffect(() => { if (session.token) void load().catch(()=>setMessage('Could not load the library. Please try again.')); }, [session.token]);
  if (!session.token) return <AdminLogin onLogin={session.setToken} />;

  const save = async () => {
    if (saving || !session.token) return;
    setSaving(true);
    try {
      const response = await adminFetch(session.token, editing ? `/api/admin/categories/${editing}` : '/api/admin/categories', {
        method: editing ? 'PATCH' : 'POST',
        headers,
        body: JSON.stringify({ ...form, parentId: form.parentId || null, calendarDate: form.calendarDate || null, calendarTime: form.calendarTime || null, timeZone: form.timeZone || defaultTimeZone, sortOrder: Number(form.sortOrder) }),
      });
      const payload = await response.json() as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Unable to save category');
      setMessage('Category saved');
      setForm(empty); setEditing(null); void load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save category');
    } finally {
      setSaving(false);
    }
  };
  const uploadCover = async () => {
    if (!editing || !session.token || uploading) return;
    setUploading(true);
    setMessage(null);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
      if (result.canceled) return;
      const asset = result.assets[0];
      const data = new FormData();
      data.append('image', asset.file || {
        uri: asset.uri,
        name: asset.fileName || 'category-cover.jpg',
        type: asset.mimeType || 'image/jpeg',
      } as unknown as Blob);
      const response = await adminFetch(session.token, `/api/admin/categories/${encodeURIComponent(editing)}/image`, {
        method: 'POST',
        body: data,
      });
      const payload = await response.json() as { category?: Category; error?: string };
      if (!response.ok || !payload.category) throw new Error(payload.error || 'Unable to upload category cover');
      const category = payload.category;
      setCategories((current) => current.map((item) => item.id === category.id ? category : item));
      setMessage('Category cover saved');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to upload category cover');
    } finally {
      setUploading(false);
    }
  };
  const edit = (category: Category) => {
    setSection('Categories'); setEditing(category.id);
    setForm({ name: category.name, description: category.description, enabled: category.enabled, sortOrder: String(category.sortOrder), parentId: category.parentId || '', calendarDate: category.calendarDate || '', calendarTime: category.calendarTime || '', timeZone: category.timeZone || defaultTimeZone });
  };
  const remove = async (id: string) => {
    const response = await adminFetch(session.token!, `/api/admin/categories/${id}`, { method: 'DELETE', headers });
    setMessage(response.ok ? 'Category deleted' : 'Unable to delete category');
    if (response.ok) void load();
  };
  const saveBatch=async()=>{
    if(saving||!chosen.length||!destination||!session.token)return;
    setSaving(true);
    try{
      const response=await adminFetch(session.token,'/api/admin/recording-categories',{method:'POST',headers,body:JSON.stringify({ids:chosen,categoryId:destination==='__inherit'?null:destination})});
      if(!response.ok)throw Error('Could not save assignments. Your selection is still here.');
      setMessage('Saved assignments for '+chosen.length+' shiurim.');setChosen([]);invalidatePublicCache();await load();
    }catch(e){setMessage(e instanceof Error?e.message:'Unable to refresh assignments.')}finally{setSaving(false)}
  };
  const toggleFolder = async (category: Category, folderId: string) => {
    const current = new Set(category.folderIds || []);
    if (current.has(folderId)) current.delete(folderId); else current.add(folderId);
    const response = await adminFetch(session.token!, `/api/admin/categories/${category.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ folderIds: [...current] }),
    });
    setMessage(response.ok ? 'Rabbi folder assignment saved' : 'Unable to assign Rabbi folder');
    if (response.ok) void load();
  };
  const openDriveFolder = async (folder: DriveFolder) => {
    try {
      const response = await adminFetch(session.token!, `/api/admin/drive/folders?parentId=${encodeURIComponent(folder.id)}`, { headers: auth });
      const payload = await response.json() as { folder?: DriveFolder; folders?: DriveFolder[]; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Unable to browse Drive folder');
      setDriveFolder(payload.folder || folder);
      setDriveFolders(payload.folders || []);
      setDrivePath((current) => [...current, payload.folder || folder]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to browse Drive folder');
    }
  };
  const openDrivePath = async (index: number) => {
    const target = drivePath[index];
    if (!target) return;
    try {
      const response = await adminFetch(session.token!, `/api/admin/drive/folders?parentId=${encodeURIComponent(target.id)}`, { headers: auth });
      const payload = await response.json() as { folder?: DriveFolder; folders?: DriveFolder[]; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Unable to browse Drive folder');
      setDriveFolder(payload.folder || target);
      setDriveFolders(payload.folders || []);
      setDrivePath(drivePath.slice(0, index + 1));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to browse Drive folder');
    }
  };
  const saveWeeklyParshaSource = async (categoryId: string | null) => {
    if (!session.token) return;
    const response = await adminFetch(session.token, '/api/admin/content', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ settings: { weeklyParshaCategoryId: categoryId } }),
    });
    setMessage(response.ok ? 'Weekly Parsha source saved' : 'Unable to save Weekly Parsha source');
    if (response.ok) setWeeklyParshaCategoryId(categoryId);
  };
  const categoryPath = (category: Category) => {
    const names = [category.name];
    const visited = new Set([category.id]);
    let parentId = category.parentId;
    while (parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const parent = categories.find((item) => item.id === parentId);
      if (!parent) break;
      names.unshift(parent.name);
      parentId = parent.parentId || null;
    }
    return names.join(' / ');
  };
  const categoryDepth = (category: Category) => categoryPath(category).split(' / ').length - 1;
  const isDescendantOf = (candidateId: string, ancestorId: string) => {
    let candidate = categories.find((item) => item.id === candidateId);
    const visited = new Set<string>();
    while (candidate?.parentId && !visited.has(candidate.parentId)) {
      if (candidate.parentId === ancestorId) return true;
      visited.add(candidate.parentId);
      candidate = categories.find((item) => item.id === candidate?.parentId);
    }
    return false;
  };

  const q=search.trim().toLowerCase();
  const filtered=recordings.filter(r=>(!unfiled||!r.categoryId)&&(!q||[r.title,r.rabbiName,...(r.folderPath||[]).map(f=>f.name)].some(v=>v?.toLowerCase().includes(q))));
  const start=Math.min(offset,Math.max(0,Math.floor((filtered.length-1)/16)*16));
  const page=filtered.slice(start,start+16);
  const tab=(name:string)=><Pressable key={name} accessibilityRole="button" accessibilityState={{selected:section===name}} onPress={()=>setSection(name)} style={[styles.button,section===name&&styles.selected]}><Text style={styles.buttonText}>{name}</Text></Pressable>;
  return <AdminShell token={session.token} title="Organize the library">
    <View style={styles.panel}><Text style={styles.panelTitle}>Category studio</Text><Text style={styles.muted}>File individual shiurim, assign a whole folder, or edit the category tree.</Text><View style={styles.parentChoices}>{['Shiurim','Folders','Categories','Weekly Parsha'].map(tab)}</View></View>
    {message&&<Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
    {!ready&&(message?<Pressable onPress={()=>void load().catch(()=>setMessage('Unable to load. Please try again.'))}><Text style={styles.action}>Retry loading library</Text></Pressable>:<Text style={styles.muted}>Loading library…</Text>)}
    {section==='Weekly Parsha'&&<View style={styles.panel}>
      <Text style={styles.panelTitle}>Weekly Parsha source</Text>
      <Text style={styles.muted}>Only recordings assigned to this category and its nested descendants are eligible for Explore This Week’s Parsha.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.buttons}>
        <Pressable onPress={() => void saveWeeklyParshaSource(null)} style={[styles.button, !weeklyParshaCategoryId && styles.selected]}><Text style={styles.buttonText}>No source</Text></Pressable>
        {categories.map((category) => <Pressable key={category.id} onPress={() => void saveWeeklyParshaSource(category.id)} style={[styles.button, weeklyParshaCategoryId === category.id && styles.selected]}><Text style={styles.buttonText}>{categoryPath(category)}</Text></Pressable>)}
      </ScrollView>
    </View>}
    {section==='Folders'&&<View style={styles.panel}>
      <Text style={styles.panelTitle}>Assign a folder</Text>
      <Text style={styles.muted}>Choose the destination category, then assign a folder. Its nested recordings inherit that category.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.buttons}>
        {categories.map((category) => <Pressable key={category.id} onPress={() => setSelectedFolderCategory(category.id)} style={[styles.button, selectedFolderCategory === category.id && styles.selected]}><Text style={styles.buttonText}>{categoryPath(category)}</Text></Pressable>)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.buttons}>
        {drivePath.map((folder, index) => <Pressable key={folder.id} onPress={() => void openDrivePath(index)}><Text style={styles.action}>{folder.name}{index < drivePath.length - 1 ? ' /' : ''}</Text></Pressable>)}
      </ScrollView>
      {driveFolder && <Text style={styles.label}>Inside {driveFolder.name}</Text>}
      {!driveFolders.length && <Text style={styles.muted}>No child folders found here.</Text>}
      {driveFolders.map((folder) => {
        const category = categories.find((item) => item.id === selectedFolderCategory);
        const assigned = Boolean(category?.folderIds?.includes(folder.id));
        return <View key={folder.id} style={styles.row}>
          <View style={styles.copy}><Text style={styles.rowTitle}>{folder.name}</Text><Text style={styles.rowMeta}>{assigned ? 'Assigned to selected category' : 'Not assigned'}</Text></View>
          <Pressable disabled={!category} onPress={() => category && void toggleFolder(category, folder.id)}><Text style={assigned ? styles.clear : styles.action}>{assigned ? 'Remove' : 'Assign'}</Text></Pressable>
          <Pressable onPress={() => void openDriveFolder(folder)}><Text style={styles.action}>Open</Text></Pressable>
        </View>;
      })}

    </View>}
    {section==='Categories'&&<><View style={styles.panel}>
      <Text style={styles.panelTitle}>{editing ? 'Edit category' : 'Add category'}</Text>
      {editingCategory && <View style={styles.coverControls}>
        {editingCategory.imageUrl && <Image source={{ uri: adminApiUrl(editingCategory.imageUrl) }} style={styles.coverPreview} contentFit="cover" />}
        <Pressable accessibilityRole="button" disabled={uploading || saving} onPress={() => void uploadCover()} style={styles.button}>
          <Text style={styles.buttonText}>{uploading ? 'Uploading cover…' : editingCategory.imageUrl ? 'Replace category cover' : 'Upload category cover'}</Text>
        </Pressable>
        <Text style={styles.rowMeta}>JPEG, PNG, or WebP up to 5 MB</Text>
      </View>}
      <TextInput onChangeText={(name) => setForm((current) => ({ ...current, name }))} placeholder="Category name" placeholderTextColor="#50686d" style={styles.input} value={form.name} />
      <TextInput multiline onChangeText={(description) => setForm((current) => ({ ...current, description }))} placeholder="Description" placeholderTextColor="#50686d" style={[styles.input, styles.textarea]} value={form.description} />
      <TextInput keyboardType="numeric" onChangeText={(sortOrder) => setForm((current) => ({ ...current, sortOrder }))} placeholder="Sort order" placeholderTextColor="#50686d" style={styles.input} value={form.sortOrder} />
      <Text style={styles.label}>Parent category</Text>
      <View style={styles.parentChoices}>
        <Pressable onPress={() => setForm((current) => ({ ...current, parentId: '' }))} style={[styles.button, !form.parentId && styles.selected]}><Text style={styles.buttonText}>Top level</Text></Pressable>
        {categories.filter((category) => category.id !== editing && !(editing && isDescendantOf(category.id, editing))).map((category) => <Pressable key={category.id} onPress={() => setForm((current) => ({ ...current, parentId: category.id }))} style={[styles.button, form.parentId === category.id && styles.selected]}><Text style={styles.buttonText}>{categoryPath(category)}</Text></Pressable>)}
      </View>
      <Text style={styles.label}>Category date and time</Text>
      <TextInput onChangeText={(calendarDate) => setForm((current) => ({ ...current, calendarDate }))} placeholder="YYYY-MM-DD (optional)" placeholderTextColor="#50686d" style={styles.input} value={form.calendarDate} />
      <TextInput onChangeText={(calendarTime) => setForm((current) => ({ ...current, calendarTime }))} placeholder="HH:MM, 24-hour time (optional)" placeholderTextColor="#50686d" style={styles.input} value={form.calendarTime} />
      <TextInput autoCapitalize="none" onChangeText={(timeZone) => setForm((current) => ({ ...current, timeZone }))} placeholder={`IANA time zone (default: ${defaultTimeZone})`} placeholderTextColor="#50686d" style={styles.input} value={form.timeZone} />
      <View style={styles.toggle}><Text style={styles.label}>Active</Text><Switch onValueChange={(enabled) => setForm((current) => ({ ...current, enabled }))} value={form.enabled} trackColor={{ false: '#cddcd6', true: '#086963' }} /></View>
      <Pressable disabled={saving || uploading} onPress={() => void save()} style={[styles.primary, saving && styles.disabled]}><Text style={styles.primaryText}>{saving ? 'Saving...' : editing ? 'Save changes' : 'Add category'}</Text></Pressable>
      {editing && <Pressable onPress={() => { setEditing(null); setForm(empty); }}><Text style={styles.cancel}>Cancel edit</Text></Pressable>}

    </View>
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>Categories ({categories.length})</Text>
      <Text style={styles.muted}>Assign individual shiurim below, or assign a Rabbi folder to apply the category to every recording in that Drive tree unless a recording has its own category override.</Text>
      {categories.map((category) => <View key={category.id} style={[styles.row, { marginLeft: categoryDepth(category) * 12 }]}>
        <View style={styles.copy}><Text style={styles.rowTitle}>{category.name}</Text><Text style={styles.rowMeta}>{category.enabled ? 'Active' : 'Inactive'} · order {category.sortOrder} · {(category.folderIds || []).length} Rabbi folders · {category.timeZone || defaultTimeZone}{category.calendarDate ? ` · ${category.calendarDate}${category.calendarTime ? ` ${category.calendarTime}` : ''}` : ''}</Text></View>
        <Pressable onPress={() => edit(category)}><Text style={styles.action}>Edit</Text></Pressable><Pressable onPress={() => void remove(category.id)}><Text style={styles.delete}>Delete</Text></Pressable>
      </View>)}
    </View>
    </>}
    {section==='Shiurim'&&<>
    <View style={styles.panel}><Text style={styles.panelTitle}>1 · Select shiurim</Text>
    <TextInput style={styles.input} placeholder="Search by title, Rabbi, or folder" accessibilityLabel="Search recordings" value={search} onChangeText={v=>{setSearch(v);setOffset(0)}}/>
    <View style={styles.parentChoices}><Pressable style={[styles.button,unfiled&&styles.selected]} onPress={()=>{setUnfiled(!unfiled);setOffset(0)}}><Text style={styles.buttonText}>Uncategorized only {unfiled?'✓':''}</Text></Pressable><Pressable disabled={saving} style={styles.button} onPress={()=>setChosen(v=>Array.from(new Set([...v,...page.map(r=>r.id)])).slice(0,200))}><Text style={styles.buttonText}>Select this page</Text></Pressable></View>
    <Text style={styles.muted}>{filtered.length} results · {chosen.length} selected</Text>
    {page.map(r=><Pressable key={r.id} accessibilityRole="checkbox" accessibilityState={{checked:chosen.includes(r.id)}} disabled={saving} onPress={()=>setChosen(v=>v.includes(r.id)?v.filter(id=>id!==r.id):v.length<200?[...v,r.id]:v)} style={styles.row}><Text style={styles.action}>{chosen.includes(r.id)?'☑':'□'}</Text><View style={styles.copy}><Text style={styles.rowTitle}>{r.title||'Untitled shiur'}</Text><Text style={styles.rowMeta}>{[r.rabbiName,categories.find(c=>c.id===r.categoryId)?.name||'Uncategorized'].filter(Boolean).join(' · ')}</Text></View></Pressable>)}
    <View style={styles.parentChoices}><Pressable disabled={!start} style={styles.button} onPress={()=>setOffset(start-16)}><Text style={styles.buttonText}>Previous</Text></Pressable><Text style={styles.muted}>{filtered.length?start+1:0}–{Math.min(start+16,filtered.length)}</Text><Pressable disabled={start+16>=filtered.length} style={styles.button} onPress={()=>setOffset(start+16)}><Text style={styles.buttonText}>Next</Text></Pressable></View></View>
    <View style={styles.panel}><Text style={styles.panelTitle}>2 · Choose a destination</Text><TextInput style={styles.input} value={destQuery} onChangeText={setDestQuery} placeholder="Find a category or subcategory" accessibilityLabel="Find a category"/>
    <View style={styles.parentChoices}>{categories.filter(c=>categoryPath(c).toLowerCase().includes(destQuery.toLowerCase())).map(c=><Pressable style={[styles.button,destination===c.id&&styles.selected]} key={c.id} onPress={()=>setDestination(c.id)}><Text style={styles.buttonText}>{categoryPath(c)}</Text></Pressable>)}<Pressable style={[styles.button,destination==='__inherit'&&styles.selected]} onPress={()=>setDestination('__inherit')}><Text style={styles.buttonText}>Inherit from folder</Text></Pressable></View>
    <Pressable disabled={saving||!chosen.length||!destination} style={[styles.primary,(!chosen.length||!destination||saving)&&styles.disabled]} onPress={()=>void saveBatch()}><Text style={styles.primaryText}>{saving?'Saving…':'Apply to '+chosen.length+' selected'}</Text></Pressable>{chosen.length>0&&<Pressable disabled={saving} onPress={()=>setChosen([])}><Text style={styles.cancel}>Clear selection</Text></Pressable>}</View></>}
  </AdminShell>;
}

const styles = StyleSheet.create({
  coverControls: { alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  coverPreview: { width: 112, height: 112, borderRadius: 12, backgroundColor: '#cddcd6' },
  disabled: { opacity: 0.5 },
  panel: { backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 18, borderWidth: 1, marginTop: 16, padding: 20 }, panelTitle: { color: '#193b42', fontSize: 17, fontWeight: '700' }, muted: { color: '#50686d', fontSize: 12, lineHeight: 18, marginTop: 7 },
  input: { backgroundColor: '#eff5f2', borderColor: '#cddcd6', borderRadius: 8, borderWidth: 1, color: '#193b42', marginTop: 10, minHeight: 46, paddingHorizontal: 12 }, textarea: { minHeight: 78, paddingTop: 12 },
  toggle: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 }, label: { color: '#193b42', fontSize: 12, fontWeight: '700' }, primary: { alignItems: 'center', backgroundColor: '#086963', borderRadius: 8, marginTop: 14, padding: 12 }, primaryText: { color: '#ffffff', fontWeight: '800' }, cancel: { color: '#086963', marginTop: 12, textAlign: 'center' }, message: { color: '#086963', marginTop: 12, textAlign: 'center' },
  row: { alignItems: 'center', borderBottomColor: '#cddcd6', borderBottomWidth: 1, flexDirection: 'row', gap: 12, paddingVertical: 14 }, copy: { flex: 1 }, rowTitle: { color: '#193b42', fontSize: 14, fontWeight: '700' }, rowMeta: { color: '#50686d', fontSize: 11, marginTop: 5 }, action: { color: '#086963', fontSize: 12, fontWeight: '700' }, delete: { color: '#a52d36', fontSize: 12, fontWeight: '700' },
  assignment: { borderBottomColor: '#cddcd6', borderBottomWidth: 1, paddingVertical: 14 }, buttons: { gap: 8, marginTop: 10 }, parentChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, button: { borderColor: '#cddcd6', borderRadius: 999, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 7 }, selected: { backgroundColor: '#cce8df', borderColor: '#086963' }, buttonText: { color: '#193b42', fontSize: 11, fontWeight: '700' }, clear: { color: '#a52d36', fontSize: 11, fontWeight: '700', padding: 8 },
});
