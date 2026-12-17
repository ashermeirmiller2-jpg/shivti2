import { Link as RouterLink, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { publicDesign as design } from '@/constants/public-design';
import { PublicIcon } from '@/components/public-icon';

const Link: any = RouterLink;

const MOBILE_TABS = [
  { href: '/', label: 'Home', match: (p: string) => p === '/' },
  { href: '/rabbis', label: 'Rabbis', match: (p: string) => p === '/rabbis' || p.startsWith('/rabbis/') },
  { href: '/categories', label: 'Categories', match: (p: string) => p === '/categories' || p.startsWith('/categories/') },
  { href: '/search', label: 'Search', match: (p: string) => p === '/search' },
  { href: '/favorites', label: 'Library', match: (p: string) => p === '/favorites' || p === '/recent' || p === '/playlists' },
] as const;

export function MobileNavBar() {
  const pathname = usePathname() || '/';
  const { width } = useWindowDimensions();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => setHydrated(true), []);

  if (Platform.OS !== 'web' || !hydrated || width >= 768) return null;
  if (pathname.startsWith('/admin') || pathname === '/player') return null;

  return (
    <View role="navigation" accessibilityLabel="Mobile navigation" style={styles.bar} testID="mobile-nav-bar">
      {MOBILE_TABS.map((tab) => {
        const active = tab.match(pathname);
        return (
          <Link key={tab.href} href={tab.href as never} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityState={{ selected: active }}
              style={[styles.tab, active && styles.tabActive]}
            >
              <View style={styles.iconWrap}>
                {tab.label === 'Search' ? (
                  <PublicIcon name="search" size={18} color={active ? design.colors.accent : design.colors.muted} />
                ) : tab.label === 'Library' ? (
                  <PublicIcon name="star" size={18} filled={active} color={active ? design.colors.accent : design.colors.muted} />
                ) : (
                  <Text style={[styles.glyph, active && styles.glyphActive]}>
                    {tab.label === 'Home' ? '⌂' : tab.label === 'Rabbis' ? '◉' : '▦'}
                  </Text>
                )}
              </View>
              <Text numberOfLines={1} style={[styles.label, active && styles.labelActive]}>
                {tab.label}
              </Text>
            </Pressable>
          </Link>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'fixed' as any,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: design.colors.border,
    paddingHorizontal: 6,
    paddingTop: 6,
    paddingBottom: 8,
    shadowColor: '#0e2840',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    borderRadius: 12,
    minHeight: 48,
  },
  tabActive: {
    backgroundColor: design.colors.tint,
  },
  iconWrap: {
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: {
    fontSize: 16,
    color: design.colors.muted,
    lineHeight: 20,
  },
  glyphActive: {
    color: design.colors.accent,
  },
  label: {
    marginTop: 3,
    fontSize: 11,
    fontWeight: '600',
    color: design.colors.muted,
  },
  labelActive: {
    color: design.colors.accentInk,
    fontWeight: '800',
  },
});
