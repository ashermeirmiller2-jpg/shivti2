import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { AdminLogin, AdminShell, adminFetch, adminApiUrl, useAdminSession } from '@/components/admin-shell';

type Day = { date: string; uniqueVisitors: number; pageViews: number; firstVisits?: Array<{ visitor: string; firstVisitAt: string }> };
type AnalyticsPayload = { timeZone?: string; today?: Day; history?: Day[]; totals?: Day };

export default function AnalyticsAdmin() {
  const session = useAdminSession();
  const [days,setDays]=useState(30);
  const [refresh,setRefresh]=useState(0);
  const [payload, setPayload] = useState<AnalyticsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!session.token) return;
    let active=true;
    setError(null);setPayload(null);
    adminFetch(session.token!, `/api/admin/analytics?days=${days}`, { headers: { Authorization: `Bearer ${session.token}` } })
      .then(async (response) => {
        const value = await response.json() as AnalyticsPayload & { error?: string };
        if (!response.ok) throw new Error(value.error || 'Unable to load analytics');
        if(active)setPayload(value);
      })
      .catch((reason) => active && setError(reason instanceof Error ? reason.message : 'Unable to load analytics'));
    return ()=>{active=false};
  }, [session.token,days,refresh]);
  if (!session.token) return <AdminLogin onLogin={session.setToken} />;
  const today = payload?.today || { date: 'Today', uniqueVisitors: 0, pageViews: 0 };
  const formatFirstVisit = (value: string) => {
    try {
      return new Intl.DateTimeFormat(undefined, { timeZone: payload?.timeZone, hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(value));
    } catch {
      return value;
    }
  };
  return <AdminShell token={session.token} title="Visitor Analytics">
    <View style={styles.panel}>
      <View style={{flexDirection:'row',gap:8,flexWrap:'wrap'}}>{[7,30,90].map(n=><Pressable key={n} accessibilityState={{selected:n===days}} onPress={()=>setDays(n)} style={{padding:12,borderRadius:10,backgroundColor:n===days?'#cce8df':'#eff5f2'}}><Text style={styles.date}>{n} days</Text></Pressable>)}<Pressable onPress={()=>setRefresh(v=>v+1)} style={{padding:12}}><Text style={styles.date}>Refresh</Text></Pressable></View><Text style={styles.description}>Approximate anonymous counts by calendar date ({payload?.timeZone || 'site time'}). Browsers that clear storage, use private browsing, or visit from multiple devices may count separately.</Text>
      {!payload && !error && <ActivityIndicator color="#086963" />}
      {error && <Text style={styles.error}>{error}</Text>}
      {payload && <><View style={styles.summary}><Metric label="Today's visitors" value={today.uniqueVisitors} /><Metric label="Today's page visits" value={today.pageViews} /><Metric label={`Visitors · ${days} days`} value={payload.totals?.uniqueVisitors || 0} /><Metric label={`Page visits · ${days} days`} value={payload.totals?.pageViews || 0} /></View><Text style={styles.heading}>Daily activity</Text>{payload.history?.length ? payload.history.map((day) => <View key={day.date} style={styles.row}><View><Text style={styles.date}>{day.date}</Text><Text style={styles.firstVisitLabel}>First visits</Text><Text style={styles.firstVisits}>{day.firstVisits?.length ? day.firstVisits.map((visit) => `${visit.visitor} · ${formatFirstVisit(visit.firstVisitAt)}`).join('  ·  ') : 'No first-visit times recorded'}</Text></View><Text style={styles.value}>{day.uniqueVisitors} visitors · {day.pageViews} page visits</Text></View>) : <Text style={styles.empty}>No visitor history yet.</Text>}</>}
    </View>
  </AdminShell>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: '#ffffff', borderColor: '#cddcd6', borderRadius: 12, borderWidth: 1, marginTop: 18, padding: 18 },
  description: { color: '#50686d', fontSize: 13, lineHeight: 20 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 },
  metric: { backgroundColor: '#eff5f2', borderRadius: 10, minWidth: 150, padding: 14 },
  metricValue: { color: '#193b42', fontSize: 24, fontWeight: '800' },
  metricLabel: { color: '#50686d', fontSize: 12, marginTop: 4 },
  heading: { color: '#193b42', fontSize: 17, fontWeight: '700', marginTop: 24 },
  row: { borderBottomColor: '#cddcd6', borderBottomWidth: 1, flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12 },
  date: { color: '#193b42', fontSize: 13, fontWeight: '700' },
  value: { color: '#50686d', fontSize: 13 },
  firstVisitLabel: { color: '#086963', fontSize: 11, fontWeight: '700', marginTop: 7 },
  firstVisits: { color: '#50686d', fontSize: 11, marginTop: 3, maxWidth: 560 },
  empty: { color: '#50686d', marginTop: 14 },
  error: { color: '#a52d36', marginTop: 14 },
});
