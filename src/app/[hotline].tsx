import { apiUrl } from '@/lib/api';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

export default function HotlineLink() {
  const params = useLocalSearchParams<{ hotline?: string | string[] }>();
  const code = typeof params.hotline === 'string' && /^\d{4,32}$/.test(params.hotline) ? params.hotline : '';
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'missing' | 'retry'>('loading');

  useEffect(() => {
    if (!code) return;
    const controller = new AbortController();
    let active = true;
    setStatus('loading');
    const timer = setTimeout(() => {
      controller.abort();
      if (active) setStatus('retry');
    }, 9500);

    (async () => {
      try {
        const response = await fetch(apiUrl('/api/shiur-link/' + code), {
          signal: controller.signal, headers: { Accept: 'application/json' },
        });
        if (!active || controller.signal.aborted) return;
        if (response.status === 404) return setStatus('missing');
        if (!response.ok) return setStatus('retry');
        const { recordingId } = await response.json();
        if (!active || controller.signal.aborted) return;
        if (typeof recordingId !== 'string' || !/^[A-Za-z0-9_-]{10,200}$/.test(recordingId)) {
          return setStatus('retry');
        }
        router.replace({ pathname: '/recordings/[id]', params: { id: recordingId } });
      } catch {
        if (active && !controller.signal.aborted) setStatus('retry');
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [attempt, code, router]);

  const message = !code || status === 'missing' ? 'Shiur not found' :
    status === 'retry' ? 'Couldn’t look up this shiur right now.' : 'Opening shiur…';
  return (
    <View style={styles.page}>
      {!!code && status === 'loading' && <ActivityIndicator color="#18366c" />}
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.text}>{message}</Text>
      {!!code && status === 'retry' && <Pressable accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}><Text style={styles.link}>Try again</Text></Pressable>}
      <Link href="/" style={styles.link}>Back to Shivti</Link>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 16, justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff' },
  text: { fontSize: 20, color: '#18366c', textAlign: 'center' },
  link: { color: '#18366c', fontSize: 16, padding: 8, textDecorationLine: 'underline' },
});
