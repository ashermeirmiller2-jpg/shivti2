import { publicDesign as design } from '@/constants/public-design';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useListener } from '@/components/listener-provider';

export function SleepTimerControls({ compact = false }: { compact?: boolean }) {
  const { sleepTimer, setSleepTimer } = useListener();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!sleepTimer) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [sleepTimer]);

  const remaining = sleepTimer ? Math.max(0, Math.ceil((sleepTimer.endsAt - now) / 1000)) : 0;
  const remainingLabel = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;

  return (
    <View style={[styles.container, compact && styles.compactContainer]}>
      {!compact && <Text style={styles.label}>Sleep timer</Text>}
      <View style={styles.options}>
        {[15, 30, 60].map((minutes) => (
          <Pressable
            accessibilityLabel={`Stop playback in ${minutes} minutes`}
            accessibilityRole="button"
            key={minutes}
            onPress={() => setSleepTimer(minutes)}
            style={[styles.option, minutes === 15 && styles.firstOption, minutes === 60 && styles.lastOption, sleepTimer?.minutes === minutes && styles.optionActive]}
          >
            <Text style={[styles.optionText, sleepTimer?.minutes === minutes && styles.optionTextActive]}>{minutes}m</Text>
          </Pressable>
        ))}
        {sleepTimer && (
          <>
            <Text accessibilityLiveRegion="polite" style={styles.remaining}>Stops in {remainingLabel}</Text>
            <Pressable accessibilityLabel="Cancel sleep timer" onPress={() => setSleepTimer(null)} style={styles.cancel}>
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'flex-start', marginTop: 12, width: '100%' },
  compactContainer: { flexGrow: 1, marginTop: 0, width: 'auto' },
  label: { color: design.colors.muted, fontSize: 11, fontWeight: '700', marginBottom: 5 },
  options: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap' },
  option: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderLeftWidth: 0, borderRadius: 0, borderWidth: 1, minHeight: 30, justifyContent: 'center', paddingHorizontal: 9, paddingVertical: 5 },
  firstOption: { borderBottomLeftRadius: 999, borderLeftWidth: 1, borderTopLeftRadius: 999 },
  lastOption: { borderBottomRightRadius: 999, borderTopRightRadius: 999 },
  optionActive: { backgroundColor: design.colors.accent, borderColor: design.colors.accent },
  optionText: { color: design.colors.accentInk, fontSize: 11, fontWeight: '800' },
  optionTextActive: { color: design.colors.surface },
  remaining: { color: design.colors.muted, fontSize: 10, fontWeight: '700', marginHorizontal: 3 },
  cancel: { paddingHorizontal: 5, paddingVertical: 5 },
  cancelText: { color: '#8b3340', fontSize: 10, fontWeight: '800' },
});

