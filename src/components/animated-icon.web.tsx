import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';

export function AnimatedSplashOverlay() {
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);
  return null;
}
