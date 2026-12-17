import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { PublicHeader, RecordingCard, type Recording } from '@/components/public-site';
import { ContributorFooter } from '@/components/contributor-footer';
import { publicDesign as design } from '@/constants/public-design';
import { useListenerActions } from '@/components/listener-provider';
import { warmAudioBatch } from '@/lib/audio-player';
import { toListenerRecording } from '@/lib/public-recordings';
import { fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantCollections, getInstantHome, isFullCatalogReady, subscribeCatalogUpdate } from '@/lib/instant-catalog';
import { searchCatalogLocal } from '@/lib/client-search';

type Payload = { results: Recording[]; total?: number; approximate?: boolean; filters: { rabbis: string[]; categories: string[]; collections: string[] } };
const historyKey = 'shivti.search.recent.v1';
const sorts = [['relevance', 'Best match'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['shortest', 'Shortest'], ['title', 'A–Z']];
const durations = [['', 'Any length'], ['short', 'Up to 20 min'], ['medium', '20–60 min'], ['long', 'Over 60 min']];
const read = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || '';

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.choice, selected && styles.choiceActive]}><Text style={[styles.choiceText, selected && styles.choiceTextActive]}>{label}</Text></Pressable>;
}
function FilterGroup({ label, values, selected, onChoose }: { label: string; values: string[]; selected: string; onChoose: (value: string) => void }) {
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState(false);
  const matches = values.filter((value) => value.toLowerCase().includes(filter.toLowerCase()));
  return <View style={styles.filterGroup}>
    <Text style={styles.label}>{label}</Text>
    {values.length > 8 && <TextInput testID="public-search-input" accessibilityLabel={`Find ${label.toLowerCase()} filter`} placeholder={`Find ${label.toLowerCase()}`} placeholderTextColor={design.colors.muted} value={filter} onChangeText={setFilter} style={styles.smallInput} />}
    <View style={styles.choices}><Choice label="All" selected={!selected} onPress={() => onChoose('')} />{(expanded || filter ? matches : matches.slice(0, 8)).map((value) => <Choice key={value} label={value} selected={value === selected} onPress={() => onChoose(value === selected ? '' : value)} />)}</View>
    {!filter && matches.length > 8 && <Pressable accessibilityRole="button" onPress={() => setExpanded((value) => !value)}><Text style={styles.textAction}>{expanded ? 'Show fewer' : `Show all ${matches.length}`}</Text></Pressable>}
  </View>;
}

export default function SearchPage() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const router = useRouter();
  const q = read(params.q);
  const [draft, setDraft] = useState(q);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [remotePayload, setRemotePayload] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(() => !getInstantHome()?.recordings?.length);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [limit, setLimit] = useState(8);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [fromDraft, setFromDraft] = useState(read(params.from));
  const [toDraft, setToDraft] = useState(read(params.to));
  const [dateError, setDateError] = useState('');
  const { width } = useWindowDimensions();
  const { playAll } = useListenerActions();
  const wide = width >= 1000;
  const rabbi = read(params.rabbi); const category = read(params.category); const collection = read(params.collection);
  const duration = read(params.duration); const sort = read(params.sort) || 'relevance';
  const from = read(params.from); const to = read(params.to);
  const active = Object.entries({ rabbi, category, collection, duration, from, to }).filter(([, value]) => value);
  useEffect(() => setDraft(q), [q]);
  useEffect(() => { setFromDraft(from); setToDraft(to); }, [from, to]);
  useEffect(() => subscribeCatalogUpdate(() => setCatalogVersion((v) => v + 1)), []);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(historyKey).then((value) => { const parsed: unknown = JSON.parse(value || '[]'); if (active && Array.isArray(parsed)) setRecent(parsed.filter((item): item is string => typeof item === 'string').slice(0, 6)); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const localPayload = useMemo<Payload | null>(() => {
    const home = getInstantHome<{ recordings?: Recording[] }>();
    const recordings = home?.recordings || [];
    if (!recordings.length) return null;
    const collections = getInstantCollections();
    return searchCatalogLocal(recordings, collections, { q: draft.trim(), rabbi, category, collection, duration, sort, from, to });
  }, [catalogVersion, draft, rabbi, category, collection, duration, sort, from, to]);

  const payload = localPayload || remotePayload;

  useEffect(() => {
    if (Platform.OS !== 'web' || !payload?.results?.length) return;
    const top = payload.results.slice(0, 8).map((r) => toListenerRecording(r).source);
    const timer = setTimeout(() => {
      warmAudioBatch(top, { decodeLimit: 3, headLimit: 8 });
    }, 60);
    return () => clearTimeout(timer);
  }, [payload?.results]);

  useEffect(() => {
    setLimit(8);
    const limitTimer = setTimeout(() => setLimit(24), 80);
    setError('');
    if (localPayload && isFullCatalogReady()) {
      setLoading(false);
      return () => clearTimeout(limitTimer);
    }
    let active = true;
    setLoading(!localPayload);
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ q: draft.trim(), rabbi, category, collection, duration, sort, from, to });
      fetchPublicJson<Payload>(`/api/search?${query}`, 30_000)
        .then((value) => { if (active) setRemotePayload(value); })
        .catch((reason) => { if (active && !localPayload) setError(reason instanceof Error ? reason.message : 'Unable to search. Please try again.'); })
        .finally(() => { if (active) setLoading(false); });
    }, localPayload ? 200 : 0);
    return () => { active = false; clearTimeout(limitTimer); clearTimeout(timer); };
  }, [draft, rabbi, category, collection, duration, sort, from, to, retry, localPayload]);
  function remember(query: string) {
    if (!query.trim()) return;
    const next = [query.trim().slice(0, 200), ...recent.filter((value) => value !== query.trim())].slice(0, 6);
    setRecent(next); void AsyncStorage.setItem(historyKey, JSON.stringify(next)).catch(() => {});
  }
  const choose = (key: string, value: string) => router.setParams({ [key]: value, q: draft.trim() });
  const search = (value = draft) => { setDraft(value); router.setParams({ q: value.trim() }); remember(value); };
  const clearFilters = () => { router.setParams({ rabbi: '', category: '', collection: '', duration: '', from: '', to: '' }); setDateError(''); };
  function applyDates() {
    const valid = (value: string) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
    if (!valid(fromDraft) || !valid(toDraft) || (fromDraft && toDraft && fromDraft > toDraft)) { setDateError('Use YYYY-MM-DD and put the earlier date first.'); return; }
    setDateError(''); router.setParams({ from: fromDraft, to: toDraft, q: draft.trim() });
  }
  const filters = payload?.filters || { rabbis: [], categories: [], collections: [] };
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled">
    <View style={styles.shell}>
      <PublicHeader query={draft} setQuery={setDraft} hideSearch />
      <View style={styles.hero}>
        <Text style={styles.eyebrow}>EXPLORE THE SHIVTI LIBRARY</Text>
        <Text accessibilityRole="header" style={[styles.title, width < 600 && { fontSize: 32, lineHeight: 40 }]}>Your next shiur starts here.</Text>
        <Text style={[styles.description, { color: c.onNavy }]}>Search a topic, Rabbi, title, or English date. Words can appear in any order.</Text>
        <View style={styles.searchBar}>
          <TextInput testID="public-search-input" accessibilityLabel="Search the Torah library" placeholder={width < 520 ? 'Search shiurim, Rabbis…' : 'What would you like to learn?'} placeholderTextColor="#5b7180" value={draft} onChangeText={setDraft} onSubmitEditing={() => search()} returnKeyType="search" maxLength={200} style={styles.searchInput} />
          {Boolean(draft) && <Pressable testID="public-search-clear" accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => search('')} style={styles.clear}><Text style={styles.textAction}>Clear</Text></Pressable>}
          <Pressable testID="public-search-action" accessibilityRole="button" onPress={() => search()} style={styles.primary}><Text testID="public-search-action-text" style={styles.primaryText}>Search</Text></Pressable>
        </View>
        <Text style={styles.hint}>Try “Shabbos”, a Rabbi’s last name, or use quotes for an exact phrase.</Text>
        {recent.length > 0 && <View style={styles.recent}><Text style={[styles.secondary, { color: c.onNavy }]}>Recent</Text>{recent.map((value) => <Choice key={value} label={value} selected={false} onPress={() => search(value)} />)}<Pressable accessibilityRole="button" onPress={() => { setRecent([]); void AsyncStorage.removeItem(historyKey).catch(() => {}); }}><Text style={styles.clearHistoryText}>Clear history</Text></Pressable></View>}
      </View>
      <View style={styles.toolbar}>
        <Text accessibilityLiveRegion="polite" style={styles.resultHeading}>{loading ? 'Searching the library…' : error ? 'Search unavailable' : `${payload?.results.length || 0} shiurim found`}</Text>
        {!wide && <Choice label={`Filters${active.length ? ` (${active.length})` : ''}`} selected={filtersOpen} onPress={() => setFiltersOpen((value) => !value)} />}
        <View style={styles.choices}>{sorts.map(([value, label]) => <Choice key={value} label={label} selected={sort === value} onPress={() => choose('sort', value)} />)}</View>
      </View>
      {active.length > 0 && <View style={styles.activeFilters}>{active.map(([key, value]) => <Choice key={key} label={`${({ rabbi: 'Rabbi', category: 'Category', collection: 'Collection', duration: 'Length', from: 'From', to: 'To' } as Record<string, string>)[key]}: ${key === 'duration' ? durations.find(([id]) => id === value)?.[1] || value : value} ×`} selected onPress={() => choose(key, '')} />)}<Pressable accessibilityRole="button" onPress={clearFilters}><Text style={styles.textAction}>Clear filters</Text></Pressable></View>}
      <View style={[styles.workspace, wide && { flexDirection: 'row' }]}>
        {(wide || filtersOpen) && <View style={[styles.filters, wide && { width: 270 }]}>
          <Text style={styles.filterHeading}>Refine your search</Text>
          <FilterGroup label="Rabbi" values={filters.rabbis} selected={rabbi} onChoose={(value) => choose('rabbi', value)} />
          <FilterGroup label="Category" values={filters.categories} selected={category} onChoose={(value) => choose('category', value)} />
          {filters.collections.length > 0 && <FilterGroup label="Collection" values={filters.collections} selected={collection} onChoose={(value) => choose('collection', value)} />}
          <View style={styles.filterGroup}><Text style={styles.label}>Listening time</Text><View style={styles.choices}>{durations.map(([value, label]) => <Choice key={value} label={label} selected={duration === value} onPress={() => choose('duration', value)} />)}</View></View>
          <View style={styles.filterGroup}><Text style={styles.label}>Recording date</Text><TextInput accessibilityLabel="Earliest recording date YYYY-MM-DD" placeholder="From: YYYY-MM-DD" placeholderTextColor={design.colors.muted} value={fromDraft} onChangeText={setFromDraft} style={styles.smallInput} /><TextInput accessibilityLabel="Latest recording date YYYY-MM-DD" placeholder="To: YYYY-MM-DD" placeholderTextColor={design.colors.muted} value={toDraft} onChangeText={setToDraft} style={styles.smallInput} /><Pressable accessibilityRole="button" onPress={applyDates}><Text style={styles.textAction}>Apply dates</Text></Pressable>{Boolean(dateError) && <Text accessibilityRole="alert" style={styles.errorText}>{dateError}</Text>}</View>
        </View>}
        <View style={styles.results}>
          {loading ? <View style={styles.state}><ActivityIndicator size="large" color={design.colors.accent} /><Text style={styles.description}>Finding your next shiur…</Text></View> : error ? <View accessibilityRole="alert" style={styles.state}><Text style={styles.resultHeading}>We couldn’t reach the library</Text><Text style={styles.description}>{error}</Text><Pressable accessibilityRole="button" onPress={() => setRetry((value) => value + 1)} style={styles.primary}><Text style={styles.primaryText}>Try again</Text></Pressable></View> : !payload?.results.length ? <View style={styles.state}><Text style={styles.resultHeading}>Let’s try another search</Text><Text style={styles.description}>Try fewer words, another spelling, or remove a filter. You can also clear the search to browse the library.</Text><Pressable accessibilityRole="button" onPress={clearFilters}><Text style={styles.textAction}>Remove all filters</Text></Pressable><Pressable accessibilityRole="button" onPress={() => { setDraft(''); router.setParams({ q: '', rabbi: '', category: '', collection: '', duration: '', from: '', to: '' }); }}><Text style={styles.textAction}>Browse all shiurim</Text></Pressable></View> : <>
            <View style={styles.resultsMeta}><Text style={styles.secondary}>{payload.approximate ? 'Includes close spelling matches' : draft.trim() ? 'Matched across titles, Rabbis, topics, and descriptions' : 'Browse the full library'}</Text><Pressable accessibilityRole="button" onPress={() => playAll(payload.results.map(toListenerRecording))}><Text style={styles.textAction}>Play results</Text></Pressable></View>
            <View style={styles.grid}>{payload.results.slice(0, limit).map((recording) => <RecordingCard key={recording.id} recording={recording} />)}</View>
            {limit < payload.results.length && <Pressable accessibilityRole="button" onPress={() => setLimit((value) => value + 24)} style={styles.more}><Text style={styles.textAction}>Show more ({payload.results.length - limit} remaining)</Text></Pressable>}
          </>}
        </View>
      </View>
      <ContributorFooter />
    </View>
  </ScrollView>;
}

const c = design.colors;
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: c.canvas }, pageContent: { paddingBottom: 230 }, shell: { width: '100%', maxWidth: 1440, alignSelf: 'center', paddingHorizontal: 20 },
  hero: { marginTop: 24, borderRadius: 26, backgroundColor: c.navy, padding: 28 }, eyebrow: { color: c.onNavy, fontSize: 12, letterSpacing: 1.5, fontWeight: '700' }, title: { color: c.surface, fontFamily: design.editorialFont, fontSize: 44, lineHeight: 52, marginTop: 12 }, description: { color: c.muted, fontSize: 16, lineHeight: 25, marginVertical: 14, maxWidth: 700 },
  searchBar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, backgroundColor: '#ffffff', borderRadius: 16, padding: 8, marginTop: 12, shadowColor: '#071c30', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.16, shadowRadius: 18 }, searchInput: { flex: 1, minWidth: 160, minHeight: 46, color: '#112f46', paddingHorizontal: 14, fontSize: 16 }, primary: { backgroundColor: c.accent, paddingHorizontal: 20, paddingVertical: 13, borderRadius: 11, alignSelf: 'center' }, primaryText: { color: '#ffffff', fontSize: 14, fontWeight: '800' }, clear: { paddingHorizontal: 10, paddingVertical: 8 }, clearHistoryText: { color: '#9ce3db', fontSize: 13, fontWeight: '700', paddingVertical: 6 }, hint: { color: c.onNavy, fontSize: 13, lineHeight: 21, marginTop: 12 }, recent: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 20 },
  toolbar: { marginTop: 30, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 16 }, resultHeading: { color: c.ink, fontSize: 21, fontWeight: '600' }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 }, choice: { maxWidth: '100%', backgroundColor: c.surface, borderColor: c.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 }, choiceActive: { backgroundColor: c.tint, borderColor: c.accent }, choiceText: { color: c.ink, fontSize: 14 }, choiceTextActive: { color: c.accentInk, fontWeight: '700' },
  activeFilters: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 18 }, workspace: { gap: 24, marginTop: 24, alignItems: 'stretch' }, filters: { backgroundColor: c.surface, padding: 20, borderRadius: 20, borderWidth: 1, borderColor: c.border, alignSelf: 'flex-start', width: '100%' }, filterHeading: { color: c.ink, fontSize: 18, fontWeight: '700' }, filterGroup: { borderTopWidth: 1, borderTopColor: c.border, paddingTop: 18, marginTop: 20 }, label: { color: c.ink, fontSize: 14, fontWeight: '700', marginBottom: 6 }, smallInput: { borderWidth: 1, borderColor: c.border, backgroundColor: c.canvas, padding: 12, minHeight: 44, borderRadius: 10, color: c.ink, fontSize: 14, marginTop: 8 }, textAction: { color: c.accentInk, fontSize: 14, fontWeight: '700', paddingVertical: 8 }, errorText: { color: '#a32636', fontSize: 14, lineHeight: 21 },
  results: { flex: 1, minWidth: 0 }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 18 }, resultsMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 16 }, secondary: { color: c.muted, fontSize: 13, lineHeight: 21 }, state: { padding: 28, minHeight: 280, justifyContent: 'center', alignItems: 'flex-start', backgroundColor: c.surface, borderRadius: 20 }, more: { alignSelf: 'center', padding: 16, marginTop: 20 },
});
