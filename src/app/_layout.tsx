import '@/global.css';
import { DarkTheme, DefaultTheme, Slot, ThemeProvider } from 'expo-router';
import Head from 'expo-router/head';
import * as SplashScreen from 'expo-splash-screen';
import { Platform, useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { ListenerProvider } from '@/components/listener-provider';
import { MiniPlayer } from '@/components/mini-player';
import { MobileNavBar } from '@/components/mobile-nav-bar';
import { ShiurStudyProvider } from '@/components/shiur-study';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <Head><title>Shivti | Torah listening</title><meta name="description" content="Listen to shiurim and Torah recordings from Shivti." /></Head>
      <ListenerProvider>
        <AnimatedSplashOverlay />
        {Platform.OS !== 'web' ? <AppTabs /> : <ShiurStudyProvider><Slot /></ShiurStudyProvider>}
        <MiniPlayer />
        <MobileNavBar />
      </ListenerProvider>
    </ThemeProvider>
  );
}

