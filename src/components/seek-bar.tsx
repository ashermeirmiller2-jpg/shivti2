import { publicDesign as design } from '@/constants/public-design';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { useState } from 'react';

type SeekBarProps = {
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  style?: object;
};

export function SeekBar({ currentTime, duration, onSeek, style }: SeekBarProps) {
  const [width, setWidth] = useState(0);
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const seekFromEvent = (event: GestureResponderEvent) => {
    if (duration <= 0) return;
    const locationX = event.nativeEvent.locationX;
    if (width > 0 && Number.isFinite(locationX)) onSeek((Math.max(0, Math.min(width, locationX)) / width) * duration);
  };

  return (
    <Pressable
      accessibilityRole="adjustable"
      accessibilityLabel="Seek in recording"
      onPress={seekFromEvent}
      onPressIn={seekFromEvent}
      onPressMove={seekFromEvent}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.track, style]}
    >
      <View style={[styles.fill, { width: `${progress * 100}%` }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: { backgroundColor: design.colors.border, borderRadius: 999, height: 8, overflow: 'hidden' },
  fill: { backgroundColor: design.colors.accent, height: '100%' },
});

