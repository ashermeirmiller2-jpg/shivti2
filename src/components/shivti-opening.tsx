import * as SplashScreen from 'expo-splash-screen';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { cubicBezier } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const storageKey = 'shivti-logo-assembly-v1';
const logo = require('@/assets/images/shivti-logo.png');
const tiles = [
  { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
  { x: -1, y: 1 }, { x: 0, y: 1 }, { x: 1, y: 1 },
];
const motionCurve = cubicBezier(0.22, 1, 0.36, 1);

function dismissOpening(setVisible: (visible: boolean) => void) {
  try { window.sessionStorage.setItem(storageKey, '1'); } catch { /* Storage is optional. */ }
  setVisible(false);
}

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(false);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  if (!visible) return null;
  const tileWidth = Math.floor(Math.min(width - 56, 360) / 3);
  const tileHeight = Math.round(tileWidth * 0.72);
  const logoWidth = tileWidth * 3;
  const logoHeight = tileHeight * 2;
  return (
    <Animated.View testID="shivti-logo-assembly" accessibilityViewIsModal style={[styles.overlay, {
      animationName: { from: { opacity: 1 }, to: { opacity: 0 } },
      animationDelay: 2000, animationDuration: 300, animationFillMode: 'forwards',
    }]}>
      <View pointerEvents="none" style={{ width: logoWidth, height: logoHeight }}>
        {tiles.map(({ x, y }, index) => {
          const left = (x + 1) * tileWidth;
          const top = (y === 1 ? 1 : 0) * tileHeight;
          return <Animated.View key={index} style={[styles.tile, {
            left, top, width: tileWidth, height: tileHeight,
            animationName: {
              from: { opacity: 0, transform: [{ translateX: x * 22 }, { translateY: y * 13 }] },
              to: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }] },
            },
            animationDuration: 740, animationDelay: index * 65,
            animationTimingFunction: motionCurve, animationFillMode: 'both',
          }]}>
            <Image accessible={false} source={logo} contentFit="contain" style={{ position: 'absolute', width: logoWidth, height: logoHeight, left: -left, top: -top }} />
          </Animated.View>;
        })}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
          animationName: { from: { opacity: 0 }, to: { opacity: 1 } },
          animationDelay: 1090, animationDuration: 120, animationFillMode: 'both',
        }]}>
          <Image accessibilityLabel="Shivti Torah" source={logo} contentFit="contain" style={StyleSheet.absoluteFill} />
        </Animated.View>
      </View>
      <Animated.View pointerEvents="none" style={[styles.rule, {
        animationName: { from: { opacity: 0, transform: [{ scaleX: 0 }] }, to: { opacity: 1, transform: [{ scaleX: 1 }] } },
        animationDuration: 420, animationDelay: 940, animationTimingFunction: motionCurve, animationFillMode: 'both',
      }]} />
      <Pressable accessibilityRole="button" onPress={() => dismissOpening(setVisible)} style={[styles.skip, { top: insets.top + 16 }]}>
        <Text style={styles.skipText}>Skip intro</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: '#f5f8f5', zIndex: 1000, elevation: 100, alignItems: 'center', justifyContent: 'center' },
  tile: { position: 'absolute', overflow: 'hidden' },
  rule: { height: 1, width: 56, backgroundColor: '#b69b65', marginTop: 18 },
  skip: { position: 'absolute', right: 18, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderWidth: 1, borderRadius: 24, borderColor: '#cdded7', backgroundColor: '#fff' },
  skipText: { color: '#086368', fontSize: 12, fontWeight: '700' },
});
