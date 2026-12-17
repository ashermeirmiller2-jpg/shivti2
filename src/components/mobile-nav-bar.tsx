import { usePathname, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

import { publicDesign as design } from '@/constants/public-design';
import { PublicIcon } from '@/components/public-icon';

const MOBILE_TABS = [
  { href: '/', label: 'Home', match: (p: string) => p === '/' },
  { href: '/rabbis', label: 'Rabbis', match: (p: string) => p === '/rabbis' || p.startsWith('/rabbis/') },
  { href: '/categories', label: 'Categories', match: (p: string) => p === '/categories' || p.startsWith('/categories/') },
  { href: '/search', label: 'Search', match: (p: string) => p === '/search' },
  { href: '/favorites', label: 'Library', match: (p: string) => p === '/favorites' || p === '/recent' || p === '/playlists' },
] as const;

export function MobileNavBar() {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { width } = useWindowDimensions();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => setHydrated(true), []);

  if (Platform.OS !== 'web' || !hydrated || width >= 768) return null;
  if (pathname.startsWith('/admin') || pathname === '/player') return null;

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mobile-nav-bar"
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 18,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        backgroundColor: '#ffffff',
        borderTop: `1px solid ${design.colors.border}`,
        padding: '6px 6px max(8px, env(safe-area-inset-bottom))',
        boxShadow: '0 -4px 16px rgba(14, 40, 64, 0.08)',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      {MOBILE_TABS.map((tab) => {
        const active = tab.match(pathname);
        return (
          <button
            key={tab.href}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => router.push(tab.href as never)}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              minHeight: 48,
              padding: '5px 2px',
              border: 0,
              borderRadius: 12,
              cursor: 'pointer',
              backgroundColor: active ? design.colors.tint : 'transparent',
              color: active ? design.colors.accentInk : design.colors.muted,
              fontWeight: active ? 800 : 600,
              fontSize: 11,
            }}
          >
            <span style={{ height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 16, lineHeight: 1 }}>
              {tab.label === 'Search' ? (
                <PublicIcon name="search" size={18} color={active ? design.colors.accent : design.colors.muted} />
              ) : tab.label === 'Library' ? (
                <PublicIcon name="star" size={18} filled={active} color={active ? design.colors.accent : design.colors.muted} />
              ) : tab.label === 'Home' ? (
                '⌂'
              ) : tab.label === 'Rabbis' ? (
                '◉'
              ) : (
                '▦'
              )}
            </span>
            <span style={{ whiteSpace: 'nowrap' }}>{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
