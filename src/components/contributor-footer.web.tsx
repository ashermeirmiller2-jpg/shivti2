import { useCallback, useState } from 'react';
import { Link as RouterLink, useFocusEffect } from 'expo-router';
import { fetchPublicJson } from '@/lib/public-api-cache';
import { getInstantContributors } from '@/lib/instant-catalog';

const Link: any = RouterLink;

const FOOTER_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/rabbis', label: 'Rabbis' },
  { href: '/categories', label: 'Categories' },
  { href: '/collections', label: 'Collections' },
  { href: '/favorites', label: 'My Library' },
  { href: '/search', label: 'Search' },
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/admin', label: 'Admin' },
] as const;

export function ContributorFooter() {
  const [names, setNames] = useState<string[]>(() => getInstantContributors());
  useFocusEffect(useCallback(() => {
    let active = true;
    void fetchPublicJson<{ names?: string[] }>('/api/contributors', 60_000)
      .then((payload) => {
        if (active && Array.isArray(payload.names)) {
          setNames(payload.names.filter((n) => typeof n === 'string' && !!n.trim()));
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []));

  return (
    <footer
      style={{
        padding: '24px 12px 16px',
        marginTop: 48,
        textAlign: 'center',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: 13,
        lineHeight: 1.6,
        color: '#546771',
        borderTop: '1px solid #dce6e8',
      }}
    >
      <nav
        aria-label="Footer navigation"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: '8px 18px',
          marginBottom: names.length ? 14 : 0,
        }}
      >
        {FOOTER_LINKS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            style={{
              color: item.href === '/admin' ? '#6c808a' : '#0f5657',
              textDecoration: 'none',
              fontWeight: item.href === '/admin' ? 500 : 600,
              fontSize: 13,
            }}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {names.length > 0 && (
        <div style={{ fontSize: 12, color: '#5b6f79' }}>
          Contributed by{' '}
          {names.map((name, index) => (
            <span key={name}>
              {index > 0 ? ', ' : null}
              <bdi>{name}</bdi>
            </span>
          ))}
        </div>
      )}
    </footer>
  );
}
