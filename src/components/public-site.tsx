import { triggerDownload } from '@/lib/download-recording';
import { RabbiGallery } from './rabbi-gallery';
import { TopicTiles } from './category-tiles';
import { ContributorFooter } from '@/components/contributor-footer';
import { useRecordingSort } from '@/components/recording-sort';
import { StackBrowser } from '@/components/stack-browser';
import { Image } from 'expo-image';
import { Link as RouterLink, useFocusEffect, useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useRef, useState, memo, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { getShiurSkipSeconds, useListenerActions, useListenerLibrary, useListenerPlayback } from '@/components/listener-provider';
import { RangeSlider } from '@/components/slider';
import { normalizeRecordingTitle } from '@/lib/recording-title';
import { fetchPublicJson, getCachedPublicJson } from '@/lib/public-api-cache';
import { getInstantFolder, getInstantHome, loadFullCatalogSnapshot, subscribeCatalogUpdate } from '@/lib/instant-catalog';
import { getSavedCatalogFolder } from '@/lib/public-catalog-fallback';
import { hasFullTranscript } from '@/lib/generated-transcript-availability';
import { prefetchTranscript, usePlayShiurForStudy, useShiurStudy } from '@/components/shiur-study';
import { CHANUKAH_CATEGORY_HREF, isChanukahLabel } from '@/lib/chanukah-topic';
import { apiUrl, toListenerRecording } from '@/lib/public-recordings';
import { registerAudioWarmElement, warmAudioBatch, warmAudioSource } from '@/lib/audio-player';
import { recordingBrowseHref, RecordingRabbiLabel, RecordingTopicLabel } from '@/components/recording-browse-metadata';
import { buildListeningSession } from '@/lib/listening-session';
import { groupParshaRecordings } from '@/lib/parsha-groups';
import { publicDesign as design } from '@/constants/public-design';
import { PublicIcon } from '@/components/public-icon';

const Link: any = RouterLink;
const shivtiLogo = require('@/assets/images/shivti-logo.png');
const analyticsVisitorKey = 'shivti.analytics.visitor';

function trackPublicPage(pathname: string) {
  if (!pathname || pathname.startsWith('/admin')) return;
  if (typeof window !== 'undefined' && ['127.0.0.1', 'localhost'].includes(window.location?.hostname || '')) return;
  const run = async () => {
    try {
      let visitorId = await AsyncStorage.getItem(analyticsVisitorKey);
      if (!visitorId) {
        visitorId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 32);
        await AsyncStorage.setItem(analyticsVisitorKey, visitorId);
      }
      const eventId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.slice(0, 24);
      await fetch(apiUrl('/api/analytics/pageview'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visitorId, eventId, pagePath: pathname }),
      });
    } catch {
      // Analytics must never block public navigation.
    }
  };
  if (typeof setTimeout !== 'undefined') setTimeout(() => { void run(); }, 1200);
}


export type Recording = { modifiedTime?: string | null; updatedAt?: string | null; recordedAt?: string | null; hotlineId?: string | null; id: string; name: string; title?: string; rabbiId?: string | null; rabbiName?: string | null; rabbiPhotoUrl?: string | null; category?: string; categoryId?: string | null; categoryPath?: Array<{ id: string; name: string }>; folderPath?: Array<{ id: string; name: string }>; description?: string; streamUrl: string; coverUrl?: string | null; createdTime?: string | null; recordedDateLabel?: string | null; durationSeconds?: number | null; shiurStartSeconds?: number | null; shiurSkipEnabled?: boolean };
type DriveFolder = { id: string; name: string; parentId: string };
type Rabbi = { id: string; name: string; description?: string; photoUrl?: string | null; featured?: boolean };
type Category = { id: string; name: string; imageUrl?: string | null; description?: string; parentId?: string | null; calendarDate?: string | null; calendarTime?: string | null; timeZone?: string };
type CarouselItem = { id: string; kind: string; title: string; altText?: string; subtitle?: string; coverUrl?: string | null; recordingId?: string | null; countdownAt?: string | null; link?: string | null };
type HomePayload = { nextParshaChangeAt?: string; holidayShelves?: { name: string; recordings: Recording[] }[]; recordings?: Recording[]; folders?: DriveFolder[]; rabbis?: Rabbi[]; categories?: Category[]; featuredShiurim?: Recording[]; dateFeaturedShiurim?: Recording[]; thisWeekParsha?: string[] | null; thisWeekParshaName?: string | null; thisWeekParshaRecordings?: Recording[]; newThisWeek?: Recording[]; trending?: Recording[]; carousel?: CarouselItem[] };
type FolderPayload = { folder?: DriveFolder; recordings?: Recording[]; folders?: DriveFolder[]; error?: string };

const Cover = memo(function Cover({ recording, large = false, mobile = false }: { recording: Recording; large?: boolean; mobile?: boolean }) {
  const coverStyle = StyleSheet.flatten([styles.cover, large && styles.coverLarge, mobile && styles.coverLargeMobile]);
  const artworkUrls = [recording.coverUrl, recording.rabbiPhotoUrl].filter((url, index, values): url is string => Boolean(url) && values.indexOf(url) === index);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const artworkUrl = artworkUrls.find((url) => url !== failedUrl);
  const imageSource = artworkUrl ? { uri: artworkUrl.startsWith('http://') || artworkUrl.startsWith('https://') ? artworkUrl : apiUrl(artworkUrl) } : null;
  if (!imageSource) return <BrandedCover style={coverStyle} />;
  return (
    <View style={coverStyle}>
      <View style={styles.coverLoading} />
      {Platform.OS === 'web' ? (
        <img
          alt=""
          decoding="async"
          loading="lazy"
          onError={() => setFailedUrl(artworkUrl || null)}
          src={imageSource.uri}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        <Image
          cachePolicy="memory-disk"
          contentFit="cover"
          onError={() => setFailedUrl(artworkUrl || null)}
          source={imageSource}
          style={styles.coverImage}
          transition={0}
        />
      )}
    </View>
  );
});

function BrandedCover({ style }: { style: object }) {
  return <View style={[style, styles.coverFallback]}><Image contentFit="contain" source={shivtiLogo} style={styles.coverLogo} /><Text style={styles.coverCaption}>Shivti · Shiurim</Text></View>;
}

export const PublicHeader = memo(function PublicHeader({ query: value, setQuery: update, hideSearch = false }: { query?: string; setQuery?: (value: string) => void; hideSearch?: boolean } = {}) {
  const [localQuery, setLocalQuery] = useState('');
  const query = value ?? localQuery;
  const setQuery = update ?? setLocalQuery;
  const router = useRouter();
  const pathname = usePathname() || '/';
  const folderParam = useLocalSearchParams<{ folder?: string }>().folder;
  const { activeRecording } = useListenerPlayback();
  const { width } = useWindowDimensions();
  const [hydrated, setHydrated] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  useEffect(() => setHydrated(true), []);
  useEffect(() => {
    trackPublicPage(pathname);
    setMobileMenuOpen(false);
  }, [pathname]);
  const isMobile = hydrated && width < 768;
  const submitSearch = () => {
    const normalizedQuery = query.trim();
    setMobileSearchOpen(false);
    if (normalizedQuery) router.push(`/search?q=${encodeURIComponent(normalizedQuery)}` as never);
    else router.push('/search' as never);
  };
  const navItems = [
    { href: '/', label: 'Home', match: (p: string) => p === '/' && !folderParam },
    { href: '/rabbis', label: 'Rabbis', match: (p: string) => p === '/rabbis' || p.startsWith('/rabbis/') },
    { href: '/categories', label: 'Categories', match: (p: string) => p === '/categories' || p.startsWith('/categories/') },
    { href: '/collections', label: 'Collections', match: (p: string) => p === '/collections' || p.startsWith('/collections/') },
    { href: '/favorites', label: 'My Library', match: (p: string) => p === '/favorites' || p === '/recent' || p === '/playlists' },
  ] as const;

  const warmNav = (href: string) => {
    void loadFullCatalogSnapshot();
    if (href === '/rabbis') void fetchPublicJson('/api/rabbis').catch(() => {});
    if (href === '/collections') void fetchPublicJson('/api/collections').catch(() => {});
  };

  return (
    <View style={[styles.header, isMobile && styles.headerMobile]}>
      <View style={[styles.headerTop, isMobile && styles.headerTopMobile]}>
        <Link href="/" asChild>
          <Pressable style={styles.brandPressable} accessibilityLabel="Shivti Home">
            <Image accessibilityLabel="Shivti logo" contentFit="contain" source={shivtiLogo} style={[styles.brandLogo, isMobile && styles.brandLogoMobile]} />
            <View style={styles.brandTextWrap}>
              <Text style={[styles.logo, isMobile && styles.logoMobile]}>Shivti</Text>
              <Text style={styles.tagline}>A HOME FOR TORAH</Text>
            </View>
          </Pressable>
        </Link>

        {!isMobile && (
          <View style={styles.desktopNav} role="navigation" accessibilityLabel="Primary navigation">
            {navItems.map((item) => {
              const isActive = item.match(pathname);
              return (
                <Link key={item.href} href={item.href as never} asChild>
                  <Pressable onHoverIn={() => warmNav(item.href)} onFocus={() => warmNav(item.href)} accessibilityState={{ selected: isActive }} style={StyleSheet.flatten([styles.navItem, isActive && styles.navItemActive])}>
                    <Text style={[styles.navText, isActive && styles.navTextActive]}>{item.label}</Text>
                  </Pressable>
                </Link>
              );
            })}
            {activeRecording && (
              <Pressable onPress={() => router.push('/player' as never)} style={styles.playerLinkButton}>
                <Text style={styles.playerLink}>Now playing</Text>
              </Pressable>
            )}
          </View>
        )}

        {!isMobile && !hideSearch && (
          <View style={[styles.search, Platform.OS === 'web' && styles.searchBoxed]}>
            <View style={styles.searchIcon}><PublicIcon name="search" size={17} color={design.colors.muted} /></View>
            <TextInput
              accessibilityLabel="Search shiurim"
              onChangeText={setQuery}
              onSubmitEditing={submitSearch}
              placeholder="Search shiurim, Rabbis…"
              placeholderTextColor={design.colors.muted}
              style={styles.searchInput}
              value={query}
            />
            {query.length > 0 && (
              <Pressable accessibilityLabel="Clear search" onPress={() => setQuery('')} style={styles.searchClear}>
                <Text style={styles.searchClearText}>✕</Text>
              </Pressable>
            )}
            <Pressable accessibilityLabel="Search" onPress={submitSearch} style={styles.searchSubmit}>
              <Text style={styles.searchSubmitText}>Search</Text>
            </Pressable>
          </View>
        )}

        {isMobile && (
          <View style={styles.mobileHeaderActions}>
            {!hideSearch && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mobileSearchOpen ? 'Close search' : 'Open search'}
                accessibilityState={{ expanded: mobileSearchOpen }}
                onPress={() => { setMobileSearchOpen((v) => !v); setMobileMenuOpen(false); }}
                style={[styles.mobileIconBtn, mobileSearchOpen && styles.mobileIconBtnActive]}
              >
                <PublicIcon name="search" size={18} color={mobileSearchOpen ? design.colors.surface : design.colors.ink} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={mobileMenuOpen ? 'Close menu' : 'Open navigation menu'}
              accessibilityState={{ expanded: mobileMenuOpen }}
              onPress={() => { setMobileMenuOpen((v) => !v); setMobileSearchOpen(false); }}
              style={[styles.mobileMenuBtn, mobileMenuOpen && styles.mobileIconBtnActive]}
            >
              <Text style={[styles.mobileMenuText, mobileMenuOpen && styles.mobileMenuTextActive]}>{mobileMenuOpen ? '✕ Close' : '☰ Menu'}</Text>
            </Pressable>
          </View>
        )}
      </View>

      {isMobile && mobileSearchOpen && !hideSearch && (
        <View style={[styles.search, styles.searchBoxed, styles.searchMobile, { marginTop: 10 }]}>
          <View style={styles.searchIcon}><PublicIcon name="search" size={17} color={design.colors.muted} /></View>
          <TextInput
            accessibilityLabel="Search shiurim"
            autoFocus
            onChangeText={setQuery}
            onSubmitEditing={submitSearch}
            placeholder="Search shiurim, Rabbis…"
            placeholderTextColor={design.colors.muted}
            style={styles.searchInput}
            value={query}
          />
          {query.length > 0 && (
            <Pressable accessibilityLabel="Clear search" onPress={() => setQuery('')} style={styles.searchClear}>
              <Text style={styles.searchClearText}>✕</Text>
            </Pressable>
          )}
          <Pressable accessibilityLabel="Search" onPress={submitSearch} style={styles.searchSubmit}>
            <Text style={styles.searchSubmitText}>Go</Text>
          </Pressable>
        </View>
      )}

      {isMobile && mobileMenuOpen && (
        <View style={styles.mobileDrawer} role="navigation" accessibilityLabel="Mobile menu">
          {navItems.map((item) => {
            const isActive = item.match(pathname);
            return (
              <Link key={item.href} href={item.href as never} asChild>
                <Pressable
                  onPress={() => setMobileMenuOpen(false)}
                  accessibilityState={{ selected: isActive }}
                  style={StyleSheet.flatten([styles.mobileDrawerItem, isActive && styles.mobileDrawerItemActive])}
                >
                  <Text style={[styles.mobileDrawerText, isActive && styles.mobileDrawerTextActive]}>{item.label}</Text>
                  <Text style={[styles.mobileDrawerArrow, isActive && styles.mobileDrawerTextActive]}>→</Text>
                </Pressable>
              </Link>
            );
          })}
          <Link href="/recent" asChild>
            <Pressable onPress={() => setMobileMenuOpen(false)} style={StyleSheet.flatten([styles.mobileDrawerItem, pathname === '/recent' && styles.mobileDrawerItemActive])}>
              <Text style={[styles.mobileDrawerText, pathname === '/recent' && styles.mobileDrawerTextActive]}>Recently Played</Text>
              <Text style={[styles.mobileDrawerArrow, pathname === '/recent' && styles.mobileDrawerTextActive]}>→</Text>
            </Pressable>
          </Link>
          <Link href="/search" asChild>
            <Pressable onPress={() => setMobileMenuOpen(false)} style={StyleSheet.flatten([styles.mobileDrawerItem, pathname === '/search' && styles.mobileDrawerItemActive])}>
              <Text style={[styles.mobileDrawerText, pathname === '/search' && styles.mobileDrawerTextActive]}>Search & Filters</Text>
              <Text style={[styles.mobileDrawerArrow, pathname === '/search' && styles.mobileDrawerTextActive]}>→</Text>
            </Pressable>
          </Link>
        </View>
      )}
    </View>
  );
});

function SectionTitle({ title, link, inverse = false }: { title: string; link?: string; inverse?: boolean }) {
  return <View style={styles.sectionTitleRow}><Text style={[styles.sectionTitle, inverse && styles.sectionTitleInverse]}>{title}</Text>{link && <Link href={link as never}><Text style={styles.viewAll}>View all</Text></Link>}</View>;
}

export function LibraryLoadingState() {
  const waveform = useRef(Array.from({ length: 5 }, () => new Animated.Value(0))).current;
  useEffect(() => {
    const animations = waveform.map((bar, index) => Animated.loop(Animated.sequence([
      Animated.delay(index * 70),
      Animated.timing(bar, { toValue: 1, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(bar, { toValue: 0.12, duration: 430, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
      Animated.delay((waveform.length - index) * 55),
    ])));
    animations.forEach((animation) => animation.start());
    return () => animations.forEach((animation) => animation.stop());
  }, [waveform]);
  return (
    <View accessibilityLiveRegion="polite" style={styles.libraryLoading}>
      <View accessibilityElementsHidden style={styles.loadingWave}>
        {waveform.map((bar, index) => <Animated.View key={index} style={[styles.loadingWaveBar, { height: [10, 17, 13, 20, 9][index], transform: [{ scaleY: bar.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) }] }]} />)}
      </View>
      <Text style={styles.loadingMessage}>מתחיל וגומר— Loading...</Text>
    </View>
  );
}

const CardPlayButton = memo(function CardPlayButton({ recordingListener, title }: { recordingListener: ReturnType<typeof toListenerRecording>; title: string }) {
  const { play } = useListenerActions();
  const { activeRecording, isPlaying } = useListenerPlayback();
  const playing = activeRecording?.id === recordingListener.id && isPlaying;
  const warmAudio = () => {
    if (Platform.OS === 'web') warmAudioSource(recordingListener.source, 'auto');
  };
  return (
    <Pressable
      accessibilityLabel={`${playing ? 'Pause' : 'Play'} ${title || 'recording'}`}
      onFocus={warmAudio}
      onHoverIn={warmAudio}
      onPress={() => play(recordingListener, [recordingListener])}
      onPressIn={warmAudio}
      style={({ pressed }) => [styles.cardActionButton, styles.cardPlay, pressed && styles.cardActionPressed]}
    >
      <PublicIcon name={playing ? 'pause' : 'play'} color={design.colors.surface} size={15} filled={!playing} />
    </Pressable>
  );
});

const CardSkipButton = memo(function CardSkipButton({ recordingListener, skipSeconds }: { recordingListener: ReturnType<typeof toListenerRecording>; skipSeconds: number }) {
  const { play, seekTo, resumePlayback } = useListenerActions();
  const { activeRecording, isPlaying } = useListenerPlayback();
  const active = activeRecording?.id === recordingListener.id;
  const warmAudio = () => {
    if (Platform.OS === 'web') warmAudioSource(recordingListener.source, 'auto');
  };
  const skipToShiur = () => {
    if (active) {
      seekTo(skipSeconds);
      if (!isPlaying) resumePlayback();
      return;
    }
    play(recordingListener, [recordingListener], skipSeconds);
  };
  return <Pressable accessibilityLabel={`Skip to Shiur at ${formatDuration(skipSeconds)}`} onFocus={warmAudio} onHoverIn={warmAudio} onPress={skipToShiur} onPressIn={warmAudio} style={({ pressed }) => [styles.cardSkip, pressed && styles.cardActionPressed]}><Text style={styles.cardSkipText}>Skip to Shiur</Text></Pressable>;
});

const CardFavoriteButton = memo(function CardFavoriteButton({ recordingId }: { recordingId: string }) {
  const { toggleFavorite } = useListenerActions();
  const { favoriteSet } = useListenerLibrary();
  const favorite = favoriteSet.has(recordingId);
  return (
    <Pressable accessibilityLabel={favorite ? 'Remove from favorites' : 'Add to favorites'} accessibilityState={{ selected: favorite }} onPress={() => toggleFavorite(recordingId)} style={({ pressed }) => [styles.cardActionButton, favorite && styles.cardActionSelected, pressed && styles.cardActionPressed]}>
      <PublicIcon name="star" filled={favorite} />
    </Pressable>
  );
});

const CardQueueButton = memo(function CardQueueButton({ recordingListener }: { recordingListener: ReturnType<typeof toListenerRecording> }) {
  const { addToQueue } = useListenerActions();
  const { queueIds } = useListenerPlayback();
  const inQueue = queueIds.has(recordingListener.id);
  return (
    <Pressable accessibilityLabel={inQueue ? 'Added to listening queue' : 'Add to listening queue'} accessibilityState={{ selected: inQueue }} onPress={() => addToQueue(recordingListener)} style={({ pressed }) => [styles.cardActionButton, inQueue && styles.cardActionSelected, pressed && styles.cardActionPressed]}>
      <PublicIcon name="plus" />
    </Pressable>
  );
});

const CardTranscriptButton = memo(function CardTranscriptButton({
  recording,
  recordingListener,
  title,
  collection,
  onOpen,
}: {
  recording: Recording;
  recordingListener: ReturnType<typeof toListenerRecording>;
  title: string;
  collection: boolean;
  onOpen?: () => void;
}) {
  const study = useShiurStudy();
  const playForStudy = usePlayShiurForStudy();
  const warmTranscript = () => {
    if (Platform.OS === 'web') {
      void prefetchTranscript(recording.id).catch(() => {});
      warmAudioSource(recordingListener.source, 'auto');
    }
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Transcript for ${title || 'recording'}`}
      accessibilityState={{ expanded: study.selectedId === recording.id }}
      onHoverIn={warmTranscript}
      onFocus={warmTranscript}
      onPressIn={warmTranscript}
      onPress={event => {
        event.stopPropagation();
        playForStudy(recordingListener);
        // Reveal the non-modal study drawer behind compact collection pickers.
        if (collection) onOpen?.();
        study.open({recordingId: recording.id, title: title || 'Recording', rabbi: recording.rabbiName || undefined, rabbiHref: recordingBrowseHref('rabbis', recording.rabbiId)}, event.currentTarget);
      }}
      style={({ pressed }) => [styles.cardActionButton, pressed && styles.cardActionPressed]}
    ><PublicIcon name="transcript" size={18} /></Pressable>
  );
});

export const RecordingCard = memo(function RecordingCard({ recording, compact = false, onOpen, collection = false }: { recording: Recording; compact?: boolean; onOpen?:()=>void; collection?:boolean }) {
  const title = normalizeRecordingTitle(recording.title);
  const recordingListener = useMemo(() => toListenerRecording(recording), [recording]);
  const skipSeconds = getShiurSkipSeconds(recordingListener);
  const cardRef = useRef<View | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || !cardRef.current) return;
    return registerAudioWarmElement(cardRef.current, recordingListener.source);
  }, [recordingListener.source]);
  const warmCard = useCallback(() => {
    if (Platform.OS === 'web') warmAudioSource(recordingListener.source, 'auto');
  }, [recordingListener.source]);
  const webCardWarmProps = Platform.OS === 'web'
    ? ({ onMouseEnter: warmCard, onFocus: warmCard, onTouchStart: warmCard } as object)
    : {};

  return (
    <View ref={cardRef} {...webCardWarmProps} testID={compact ? "compact-recording" : "recording-card"} style={[styles.recordingCard, compact && styles.recordingCardCompact, collection && {width:'100%',borderWidth:0}]}>
      {!compact && <Link href={`/recordings/${recording.id}` as never} asChild>
        <Pressable>
          <Cover recording={recording} />
        </Pressable>
      </Link>}

      <View style={[styles.cardBody, compact && styles.cardBodyCompact]}>
        <Link href={`/recordings/${recording.id}` as never} asChild>
          <Pressable accessibilityRole="link" onPress={onOpen}>
            <Text style={styles.cardTitle}>{title}</Text>
          </Pressable>
        </Link>
        <RecordingTopicLabel recording={recording} style={styles.cardCategory} onNavigate={onOpen} />
        {compact && Platform.OS !== 'web'
          ? <Text numberOfLines={1} style={styles.cardMeta}>{recording.durationSeconds ? formatDuration(recording.durationSeconds) : ''}</Text>
          : <RecordingRabbiLabel recording={recording} style={styles.cardMeta} onNavigate={onOpen} suffix={recording.durationSeconds ? ` · ${formatDuration(recording.durationSeconds)}` : ''} />}
        {recording.hotlineId && <Text selectable style={styles.hotlineCode}>Hotline ID · {recording.hotlineId}#</Text>}
        <View style={styles.cardActions}>
          <CardPlayButton recordingListener={recordingListener} title={title} />
          {skipSeconds !== null && <CardSkipButton recordingListener={recordingListener} skipSeconds={skipSeconds} />}
          <CardFavoriteButton recordingId={recording.id} />
          <CardQueueButton recordingListener={recordingListener} />
          <Pressable accessibilityLabel="Download recording" onPress={() => triggerDownload(recording.id)} style={({ pressed }) => [styles.cardActionButton, pressed && styles.cardActionPressed]}>
            <PublicIcon name="download" />
          </Pressable>
          {Platform.OS === 'web' && hasFullTranscript(recording.id) && <CardTranscriptButton recording={recording} recordingListener={recordingListener} title={title} collection={collection} onOpen={onOpen} />}
        </View>
      </View>
    </View>
  );
});

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function formatMinutesLabel(value: number) {
  const minutes = Math.max(0, Math.round(value));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (remainder === 0) return hours === 1 ? '1 hr' : `${hours} hr`;
  return `${hours === 1 ? '1 hr' : `${hours} hr`} ${remainder} min`;
}

function speakerRank(name?:string|null) {
  const key=(name||'').toLowerCase().replace(/[^a-z]/g,'');
  if(key.endsWith('feldstein')) return 0;
  if(key.endsWith('kestenbaum')) return 1;
  if(key.endsWith('shaliachsiboo')) return 3;
  if(key.endsWith('breitowitz')) return 4;
  return 2;
}
function bySpeaker<T extends {name?:string;rabbiName?:string|null}>(items:T[]) {
  const rank=(item:T)=>speakerRank('rabbiName' in item?item.rabbiName:item.name);
  return [...items].sort((a,b)=>rank(a)-rank(b));
}

const SessionTag = memo(function SessionTag({
  value,
  label,
  selected,
  onToggle,
  testID,
}: {
  value: string;
  label: string;
  selected: boolean;
  onToggle: (value: string) => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      aria-selected={selected}
      onPress={() => onToggle(value)}
      style={[styles.sessionTag, selected && styles.sessionTagSelected]}
      testID={testID}
    >
      <Text style={[styles.sessionTagText, selected && styles.sessionTagTextSelected]}>{label}</Text>
    </Pressable>
  );
});

const TimeFrameBuilder = memo(function TimeFrameBuilder({ recordings }: { recordings: Recording[] }) {
  const { playAll } = useListenerActions();
  const [minutes, setMinutes] = useState(30);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedRabbis, setSelectedRabbis] = useState<string[]>([]);
  const [showAllTopics, setShowAllTopics] = useState(false);
  const [showAllRabbis, setShowAllRabbis] = useState(false);
  const [results, setResults] = useState<Recording[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const categoryOptions = useMemo(() => {
    const values = new Map<string, string>();
    recordings.forEach((recording) => {
      if (recording.categoryId && recording.category) values.set(recording.categoryId, recording.category);
      (recording.categoryPath || []).forEach((category) => values.set(category.id, category.name));
    });
    return [...values.entries()].sort((left, right) => left[1].localeCompare(right[1]));
  }, [recordings]);
  const rabbiOptions = useMemo(() => [...new Set(recordings.map((recording) => recording.rabbiName).filter((name): name is string => Boolean(name)))].sort(), [recordings]);
  const toggleCategory = useCallback((value: string) => {
    setSelectedCategories((values) => values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }, []);
  const toggleRabbi = useCallback((value: string) => {
    setSelectedRabbis((values) => values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }, []);
  const build = (overrideMinutes?: number, clearFilters = false) => {
    const targetMinutes = overrideMinutes ?? minutes;
    const cats = clearFilters ? [] : selectedCategories;
    const rabs = clearFilters ? [] : selectedRabbis;
    if (clearFilters) {
      setSelectedCategories([]);
      setSelectedRabbis([]);
    }
    const matches = buildListeningSession(recordings, targetMinutes, cats, rabs) as Recording[];
    setResults(matches);
    setSearchMessage(matches.length ? `${matches.length} shiurim selected (about ${formatMinutesLabel(targetMinutes)} each).` : 'No recordings match every selected filter at this duration.');
  };
  const visibleTopics = showAllTopics ? categoryOptions : categoryOptions.slice(0, 10);
  const visibleRabbis = showAllRabbis ? rabbiOptions : rabbiOptions.slice(0, 10);

  return (
    <View style={styles.sessionCard}>
      <View style={styles.timeFrameHeading}>
        <View>
          <Text style={styles.sessionEyebrow}>TIME FRAME</Text>
          <Text style={styles.sessionTitle}>Build My Listening Session</Text>
        </View>
        <View style={styles.presetRow}>
          {[15, 30, 45, 60].map((preset) => (
            <Pressable
              key={preset}
              accessibilityRole="button"
              accessibilityState={{ selected: minutes === preset }}
              onPress={() => { setMinutes(preset); setSearchMessage(null); }}
              style={[styles.presetChip, minutes === preset && styles.presetChipActive]}
            >
              <Text style={[styles.presetChipText, minutes === preset && styles.presetChipTextActive]}>{formatMinutesLabel(preset)}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={styles.timeFrameControls}>
        <View style={styles.timeFrameSlider}>
          <RangeSlider
            value={minutes}
            min={5}
            max={60}
            step={1}
            onChange={(value) => { setMinutes(value); setSearchMessage(null); }}
            label="How much time do you have?"
            showValue
            formatter={(value) => formatMinutesLabel(value)}
            trackStyle={styles.timeTrackCompact}
            fillStyle={styles.timeFill}
            thumbStyle={styles.timeThumb}
            labelStyle={styles.sessionSliderLabel}
            valueStyle={styles.sessionSliderValue}
            deferChange
          />
        </View>
        <Pressable accessibilityRole="button" onPress={() => build()} style={[styles.sessionButton, styles.timeFrameButton]}>
          <Text style={styles.sessionButtonText}>Build session</Text>
        </Pressable>
      </View>
      <View style={styles.sessionFilterHeader}>
        <Text style={styles.sessionFilterLabel}>Topics{selectedCategories.length ? ` (${selectedCategories.length})` : ''}</Text>
        {categoryOptions.length > 10 && (
          <Pressable accessibilityRole="button" onPress={() => setShowAllTopics((v) => !v)}>
            <Text style={styles.sessionToggleMore}>{showAllTopics ? 'Show fewer' : `Show all ${categoryOptions.length}`}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.sessionTagsWrap}>
        {visibleTopics.map(([id, name]) => <SessionTag key={id} label={name} onToggle={toggleCategory} selected={selectedCategories.includes(id)} testID="session-topic-tag" value={id} />)}
      </View>
      <View style={styles.sessionFilterHeader}>
        <Text style={styles.sessionFilterLabel}>Rabbis{selectedRabbis.length ? ` (${selectedRabbis.length})` : ''}</Text>
        {rabbiOptions.length > 10 && (
          <Pressable accessibilityRole="button" onPress={() => setShowAllRabbis((v) => !v)}>
            <Text style={styles.sessionToggleMore}>{showAllRabbis ? 'Show fewer' : `Show all ${rabbiOptions.length}`}</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.sessionTagsWrap}>
        {visibleRabbis.map((name) => <SessionTag key={name} label={name} onToggle={toggleRabbi} selected={selectedRabbis.includes(name)} testID="session-rabbi-tag" value={name} />)}
      </View>
      {results.length > 0 && (
        <>
          <Pressable accessibilityRole="button" onPress={() => playAll(results.map(toListenerRecording))} style={styles.sessionPlayButton}><Text style={styles.sessionButtonText}>▶  Play this session</Text></Pressable>
          <Text style={styles.sessionResult}>Shiurim about {formatMinutesLabel(minutes)} each</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar contentContainerStyle={styles.timeFrameResults}>
            {results.map((recording) => <RecordingCard key={recording.id} recording={recording} />)}
          </ScrollView>
        </>
      )}
      {searchMessage && (
        <View style={styles.sessionMessageRow}>
          <Text style={styles.sessionHint}>{searchMessage}</Text>
          {results.length === 0 && (selectedCategories.length > 0 || selectedRabbis.length > 0) && (
            <Pressable accessibilityRole="button" onPress={() => build(minutes, true)} style={styles.sessionResetBtn}>
              <Text style={styles.sessionResetText}>Clear filters & retry</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
});

function ParshaRabbiStack({ recordings }: { recordings: Recording[] }) {
  const [expanded, setExpanded] = useState(false);
  const first = recordings[0];
  const rabbiName = first.rabbiName || 'this Rabbi';
  const portraitHref = Platform.OS === 'web' && first.rabbiName && first.rabbiPhotoUrl ? recordingBrowseHref('rabbis', first.rabbiId) : undefined;
  const portrait = <Cover recording={{...first, coverUrl:first.rabbiPhotoUrl || first.coverUrl}} />;
  return <View style={styles.parshaStack}>
    <View style={styles.stackContent}>
      <View style={styles.stackHeading}>
        <RecordingRabbiLabel recording={first} style={styles.stackRabbiName} fallback="this Rabbi" />
        <Text style={styles.stackCount}>{recordings.length} shiurim</Text>
      </View>
      {portraitHref ? <Link href={portraitHref as never} asChild><Pressable accessibilityRole="link" accessibilityLabel={`Browse shiurim by ${rabbiName}`}>{portrait}</Pressable></Link> : portrait}
      <RecordingCard recording={first} compact />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? 'Close' : `Show all ${recordings.length} shiurim by`} ${rabbiName}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => [styles.stackToggle, pressed && styles.cardActionPressed]}>
        <Text style={styles.stackToggleText}>{expanded ? 'Close list' : `Browse ${recordings.length} shiurim`}</Text>
        <PublicIcon name={expanded ? 'minus' : 'plus'} size={16} />
      </Pressable>
      {expanded && <StackBrowser title={rabbiName} cover={first.rabbiPhotoUrl || first.coverUrl} onClose={()=>setExpanded(false)} items={recordings} render={recording=><RecordingCard recording={recording} compact collection onOpen={()=>setExpanded(false)} />} />}
    </View>
  </View>;
}

function Shelf({ title, recordings, link, prominent = false, subtitle, groupByRabbi = false }: { title: string; recordings: Recording[]; link?: string; prominent?: boolean; subtitle?: string; groupByRabbi?: boolean }) {
  const { width } = useWindowDimensions();
  const groups = useMemo(() => groupByRabbi ? groupParshaRecordings(bySpeaker(recordings)) : [], [groupByRabbi, recordings]);
  if (!recordings.length) return null;
  return <View style={[styles.section, prominent && styles.featuredSection, prominent && width < 600 && styles.featuredSectionMobile]}>
    {prominent && <Text style={styles.featuredEyebrow}>SELECTED FOR YOUR LISTENING</Text>}
    <SectionTitle title={title} link={link} inverse={prominent} />
    {subtitle && <View style={styles.shelfSubtitleRow}><Text style={styles.shelfSubtitle}>{subtitle}</Text>{groupByRabbi && <Text style={styles.shelfDescription}>Shiurim grouped by Rabbi</Text>}</View>}
    <ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar contentContainerStyle={[styles.shelf, groupByRabbi && styles.parshaShelf]}>
      {groupByRabbi ? groups.map((group) => group.recordings.length > 1
        ? <ParshaRabbiStack key={group.key} recordings={group.recordings} />
        : <RecordingCard key={group.key} recording={group.recordings[0]} />)
        : recordings.map((recording) => <RecordingCard key={recording.id} recording={recording} />)}
    </ScrollView>
  </View>;
}

function useCountdownLabel(countdownAt?: string | null) {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    if (!countdownAt) { setLabel(null); return; }
    const target = new Date(countdownAt).getTime();
    if (Number.isNaN(target)) { setLabel(null); return; }
    const tick = () => {
      const diffMs = target - Date.now();
      if (diffMs <= 0) { setLabel(null); return; }
      const totalMinutes = Math.floor(diffMs / 60000);
      const hours = Math.floor(totalMinutes / 60);
      const minutes = totalMinutes % 60;
      setLabel(hours > 0 ? `Starts in ${hours}h ${minutes}m` : `Starts in ${minutes}m`);
    };
    tick();
    const interval = setInterval(tick, 30000);
    return () => clearInterval(interval);
  }, [countdownAt]);
  return label;
}

function CarouselCard({ item, width }: { item: CarouselItem; width: number }) {
  const countdown = useCountdownLabel(item.countdownAt);
  const { play, pausePlayback, resumePlayback } = useListenerActions();
  const { activeRecording, isPlaying } = useListenerPlayback();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = activeRecording?.id === item.recordingId;
  const href = item.link || (item.recordingId ? `/recordings/${encodeURIComponent(item.recordingId)}` : null);
  useEffect(() => {
    if (Platform.OS !== 'web' || !item.recordingId) return;
    const rec = getInstantHome<HomePayload>()?.recordings?.find((r) => r.id === item.recordingId);
    warmAudioSource(rec ? toListenerRecording(rec).source : apiUrl(`/api/recordings/${encodeURIComponent(item.recordingId)}`), 'metadata');
  }, [item.recordingId]);
  const listen = async () => {
    if (!item.recordingId || loading) return;
    if (active) { if (isPlaying) pausePlayback(); else resumePlayback(); return; }
    const instant = getInstantHome<HomePayload>()?.recordings?.find((r) => r.id === item.recordingId);
    if (instant) {
      const rec = toListenerRecording(instant);
      play(rec, [rec]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payload = await fetchPublicJson<{ recording: Recording }>(`/api/recording-details/${encodeURIComponent(item.recordingId)}`);
      if (!payload.recording) throw Error('This shiur is unavailable.');
      const recording = toListenerRecording(payload.recording);
      play(recording, [recording]);
    } catch { setError('Unable to play this shiur. Please try again.'); }
    finally { setLoading(false); }
  };
  return <View style={[carouselStyles.card, { width }]}>
    <View style={carouselStyles.artwork}>
      {item.coverUrl
        ? <Image accessibilityLabel={item.altText || item.title} contentFit="contain" source={{ uri: apiUrl(item.coverUrl) }} style={carouselStyles.cardCover} transition={0} />
        : <Image accessibilityLabel="Shivti Torah" contentFit="contain" source={shivtiLogo} style={carouselStyles.cardCover} />}
      {countdown && <View style={carouselStyles.countdownBadge}><Text style={carouselStyles.countdownText}>{countdown}</Text></View>}
    </View>
    <View style={carouselStyles.cardBody}>
      {item.kind === 'introduction' && <Text style={carouselStyles.introEyebrow}>THE SHIVTI TORAH LIBRARY</Text>}
      {item.kind !== 'introduction' && item.subtitle ? <Text numberOfLines={1} style={carouselStyles.cardSubtitle}>{item.subtitle}</Text> : null}
      <Text numberOfLines={3} style={[carouselStyles.cardTitle, width < 600 && { fontSize: 21, lineHeight: 27 }]}>{item.title}</Text>
      {item.kind === 'introduction' && <Text numberOfLines={width < 600 ? 4 : 2} style={carouselStyles.introDescription}>{item.subtitle}</Text>}
      {item.kind === 'introduction' && (
        <View style={carouselStyles.actions}>
          <Link href="/rabbis" asChild>
            <Pressable accessibilityRole="link" style={carouselStyles.playButton}>
              <Text style={carouselStyles.playText}>Explore Rabbis →</Text>
            </Pressable>
          </Link>
          <Link href="/categories" asChild>
            <Pressable accessibilityRole="link" style={carouselStyles.detailsOutline}>
              <Text style={carouselStyles.detailsText}>Browse Categories</Text>
            </Pressable>
          </Link>
        </View>
      )}
      {(item.recordingId || href) && <View style={carouselStyles.actions}>
        {item.recordingId && <Pressable
          accessibilityLabel={active && isPlaying ? 'Pause featured shiur' : 'Play featured shiur'}
          disabled={loading}
          onFocus={() => {
            if (Platform.OS === 'web') {
              const rec = getInstantHome<HomePayload>()?.recordings?.find((r) => r.id === item.recordingId);
              if (rec) warmAudioSource(toListenerRecording(rec).source, 'auto');
            }
          }}
          onHoverIn={() => {
            if (Platform.OS === 'web') {
              const rec = getInstantHome<HomePayload>()?.recordings?.find((r) => r.id === item.recordingId);
              if (rec) warmAudioSource(toListenerRecording(rec).source, 'auto');
            }
          }}
          onPress={() => void listen()}
          onPressIn={() => {
            if (Platform.OS === 'web') {
              const rec = getInstantHome<HomePayload>()?.recordings?.find((r) => r.id === item.recordingId);
              if (rec) warmAudioSource(toListenerRecording(rec).source, 'auto');
            }
          }}
          style={carouselStyles.playButton}>
          <Text style={carouselStyles.playText}>{loading ? 'Loading…' : active && isPlaying ? 'Ⅱ  Pause' : '▶  Listen now'}</Text>
        </Pressable>}
        {href && <Link href={href as never} asChild><Pressable style={carouselStyles.details}><Text style={carouselStyles.detailsText}>{item.recordingId ? 'View shiur' : 'Explore'} →</Text></Pressable></Link>}
      </View>}
      {error && <Text accessibilityRole="alert" style={carouselStyles.error}>{error}</Text>}
    </View>
  </View>;
}

const ContentCarousel = memo(function ContentCarousel({ items }: { items: CarouselItem[]; inMasthead?: boolean }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [autoplay, setAutoplay] = useState(true);
  const { isPlaying } = useListenerPlayback();
  const [reducedMotion, setReducedMotion] = useState(false);
  const { width: viewportWidth } = useWindowDimensions();
  const availableWidth = Math.min(1200, viewportWidth - (viewportWidth < 650 ? 48 : 96));
  const cardWidth = Math.max(220, availableWidth);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (activeIndex >= items.length && items.length) setActiveIndex(0);
  }, [activeIndex, items.length]);
  useEffect(() => {
    if (!items.length || paused || isPlaying || !autoplay || reducedMotion || items.length < 2) return;
    const interval = setInterval(() => {
      setActiveIndex((index) => (index + 1) % items.length);
    }, 7000);
    return () => clearInterval(interval);
  }, [items.length, paused, isPlaying, autoplay, reducedMotion]);
  useEffect(() => () => {
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
  }, []);
  if (!items.length) return null;
  const pauseForInteraction = () => {
    setPaused(true);
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setPaused(false), 3000);
  };
  const scrollBy = (direction: 1 | -1) => {
    pauseForInteraction();
    setActiveIndex((activeIndex + direction + items.length) % items.length);
  };
  const activeItem = items[Math.min(activeIndex, items.length - 1)];
  return <View style={carouselStyles.wrapper} {...({ onMouseEnter: () => setPaused(true), onMouseLeave: () => setPaused(false) } as object)}>
    <View style={carouselStyles.section}>
      <View style={[carouselStyles.activeSlide, { width: cardWidth }]} onTouchStart={pauseForInteraction} onTouchEnd={() => setPaused(false)}>
        <CarouselCard key={activeItem.id} item={activeItem} width={cardWidth} />
      </View>
    </View>
    <View style={carouselStyles.navigation}>
      <Pressable accessibilityLabel="Previous slide" onPress={() => scrollBy(-1)} style={carouselStyles.arrow}><PublicIcon name="left" /></Pressable>
      <Pressable accessibilityLabel="Next slide" onPress={() => scrollBy(1)} style={carouselStyles.arrow}><PublicIcon name="right" /></Pressable>
      <Text style={carouselStyles.position}>{Math.min(activeIndex + 1, items.length)} / {items.length}</Text>
      <View style={carouselStyles.indicators}>{items.map((item, index) => <Pressable key={item.id} accessibilityLabel={`Show ${item.title}`} accessibilityState={{ selected: index === activeIndex }} onPress={() => { pauseForInteraction(); setActiveIndex(index); }} style={[carouselStyles.indicator, index === activeIndex && carouselStyles.indicatorActive]} />)}</View>
      {items.length > 1 && <Pressable accessibilityLabel={autoplay ? 'Pause carousel rotation' : 'Resume carousel rotation'} onPress={() => setAutoplay(value => !value)} style={carouselStyles.rotation}><Text style={carouselStyles.detailsText}>{autoplay ? 'Ⅱ' : '▶'}</Text></Pressable>}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={carouselStyles.choices}>
      {items.map((item, index) => <Pressable key={item.id} accessibilityLabel={`Select ${item.title}`} accessibilityState={{ selected: index === activeIndex }} onPress={() => { setAutoplay(false); setActiveIndex(index); }} style={[carouselStyles.choice, index === activeIndex && carouselStyles.choiceActive]}>
        {item.coverUrl ? <Image source={{ uri: apiUrl(item.coverUrl) }} contentFit="cover" style={carouselStyles.thumbnail} transition={0} /> : null}
        <View style={carouselStyles.choiceCopy}><Text numberOfLines={2} style={[carouselStyles.choiceTitle, index === activeIndex && carouselStyles.choiceTitleActive]}>{item.title}</Text>{item.subtitle ? <Text numberOfLines={1} style={[carouselStyles.choiceSubtitle, index === activeIndex && { color: '#c6ded5' }]}>{item.subtitle}</Text> : null}</View>
      </Pressable>)}
    </ScrollView>
  </View>;
});

const carouselStyles = StyleSheet.create({
  wrapper: { width: '100%', paddingVertical: 8 },
  section: { alignItems: 'center', justifyContent: 'center', position: 'relative', width: '100%' },
  activeSlide: { alignItems: 'center', padding: 4 },
  card: { flexDirection: 'row', minHeight: 210, backgroundColor: '#fffdf8', borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderColor: '#d8e1db', shadowColor: '#183b3d', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.08, shadowRadius: 24 },
  artwork: { width: '34%', backgroundColor: '#e8efeb', padding: 16, position: 'relative', justifyContent: 'center', borderRightWidth: 1, borderRightColor: '#dce5dd' },
  cardCover: { height: 170, width: '100%', borderRadius: 15 },
  cardBody: { paddingHorizontal: 26, paddingVertical: 18, flex: 1, justifyContent: 'center', borderTopWidth: 3, borderTopColor: '#c4a36c' },
  cardTitle: { color: '#163b40', fontSize: 30, lineHeight: 36, fontFamily: design.editorialFont, marginTop: 8 },
  introNote: { color: '#647a74', fontSize: 8, letterSpacing: 1.3, marginTop: 10 },
  introEyebrow: { color: '#3e776d', fontSize: 9, fontWeight: '700', letterSpacing: 1.4 },
  introDescription: { color: '#526961', fontSize: 12, lineHeight: 19, marginTop: 10, maxWidth: 620 },
  cardSubtitle: { color: '#3e776d', fontSize: 12, fontWeight: '600', lineHeight: 19 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 12 },
  playButton: { backgroundColor: '#16685e', paddingHorizontal: 20, paddingVertical: 13, borderRadius: 99, minHeight: 46, justifyContent: 'center' },
  playText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  details: { padding: 10 },
  detailsOutline: { borderColor: '#b7cec8', borderWidth: 1, backgroundColor: '#f3f8f6', paddingHorizontal: 18, paddingVertical: 13, borderRadius: 99, minHeight: 46, justifyContent: 'center' },
  detailsText: { color: '#285c55', fontSize: 13, fontWeight: '700' },
  error: { color: '#9e342b', fontSize: 12, marginTop: 10 },
  countdownBadge: { backgroundColor: '#102f3b', borderRadius: 99, left: 20, top: 20, paddingHorizontal: 12, paddingVertical: 7, position: 'absolute' },
  countdownText: { color: '#ffffff', fontSize: 11, fontWeight: '600' },
  arrow: { alignItems: 'center', backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 99, borderWidth: 1, height: 42, justifyContent: 'center', width: 42, zIndex: 2 },
  arrowLeft: { left: 0, position: 'absolute' },
  arrowRight: { right: 0, position: 'absolute' },
  navigation: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 6, paddingHorizontal: 20 },
  position: { color: design.colors.muted, fontSize: 11, fontVariant: ['tabular-nums'] },
  rotation: { padding: 12, minWidth: 44, alignItems: 'center' },
  indicators: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: 5, justifyContent: 'center' },
  indicator: { backgroundColor: '#c5d4d9', borderRadius: 99, height: 8, width: 8, marginVertical: 10 },
  indicatorActive: { backgroundColor: design.colors.accent, width: 24 },
  choices: { gap: 9, paddingHorizontal: 4, paddingVertical: 10 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 205, padding: 8, borderRadius: 14, borderWidth: 1, borderColor: design.colors.border, backgroundColor: design.colors.surface },
  choiceActive: { backgroundColor: '#163f3f', borderColor: '#163f3f' },
  thumbnail: { width: 44, height: 38, borderRadius: 8, backgroundColor: '#e9eeeb' },
  choiceCopy: { flex: 1 },
  choiceTitle: { color: design.colors.muted, fontSize: 12, fontWeight: '600', lineHeight: 17 },
  choiceTitleActive: { color: '#ffffff' },
  choiceSubtitle: { color: design.colors.muted, fontSize: 10, marginTop: 4 },
});

function RabbiCard({ rabbi }: { rabbi: Rabbi }) {
  const prepare = () => { void fetchPublicJson(`/api/recordings/folder/${encodeURIComponent(rabbi.id)}`).catch(() => {}); };
  return <Link href={`/rabbis/${rabbi.id}` as never} asChild><Pressable onHoverIn={prepare} onFocus={prepare} onPressIn={prepare} style={styles.rabbiCard}>{rabbi.photoUrl ? <Image contentFit="cover" cachePolicy="memory-disk" contentPosition="top" source={{ uri: apiUrl(rabbi.photoUrl) }} style={styles.rabbiPhoto} /> : <View style={[styles.rabbiPhoto, styles.rabbiFallback]}><Text style={styles.rabbiInitials}>{rabbi.name.slice(0, 2).toUpperCase()}</Text></View>}<Text numberOfLines={2} style={styles.rabbiName}>{rabbi.name}</Text><Text numberOfLines={2} style={styles.rabbiDescription}>{rabbi.description || 'Explore this Rabbi\'s shiurim'}</Text></Pressable></Link>;
}

function FolderCard({ folder, onPress }: { folder: DriveFolder; onPress: () => void }) {
  return <Pressable accessibilityLabel={`Open Rabbi profile ${folder.name}`} onPress={onPress} style={folderStyles.folderCard}><Text style={folderStyles.folderIcon}>◉</Text><Text numberOfLines={2} style={folderStyles.folderName}>{folder.name}</Text><Text style={folderStyles.folderDescription}>Rabbi profile · recordings</Text></Pressable>;
}

function FolderSection({ folders, onOpen }: { folders: DriveFolder[]; onOpen: (folder: DriveFolder) => void }) {
  if (!folders.length) return null;
  return <View style={styles.section}><SectionTitle title="Recordings" /><View style={folderStyles.folderGrid}>{folders.map((folder) => <FolderCard key={folder.id} folder={folder} onPress={() => onOpen(folder)} />)}</View></View>;
}

export function CategoryShelf({ categories }: { categories: Category[] }) {
  const topLevelCategories = categories.filter((category) => !category.parentId);
  if (!topLevelCategories.length) return null;
  if (Platform.OS==='web') return <View testID="home-category-shelf" style={styles.section}>
    <SectionTitle title="Categories" link="/categories" />
    <TopicTiles items={topLevelCategories.slice().sort((a,b)=>Number(b.name.toLowerCase()==='parsha')-Number(a.name.toLowerCase()==='parsha'))}/>
  </View>;
  return <View testID="home-category-shelf" style={styles.section}>
    <SectionTitle title="Categories" link="/categories" />
    <ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar contentContainerStyle={styles.shelf}>
      {topLevelCategories.map((category) => <Link key={category.id} href={`/categories/${category.id}` as never} asChild>
        <Pressable onPressIn={()=>void fetchPublicJson('/api/categories/'+encodeURIComponent(category.id)+'?navigation=1').catch(()=>{})} style={styles.rabbiCard}>
          {category.imageUrl
            ? <Image contentFit="cover" source={{ uri: apiUrl(category.imageUrl) }} style={styles.rabbiPhoto} />
            : <View style={[styles.rabbiPhoto, styles.rabbiFallback]}><Text style={styles.rabbiInitials}>{category.name.slice(0, 2).toUpperCase()}</Text></View>}
          <Text numberOfLines={2} style={styles.rabbiName}>{category.name}</Text>
          {category.description ? <Text numberOfLines={2} style={styles.rabbiDescription}>{category.description}</Text> : null}
        </Pressable>
      </Link>)}
    </ScrollView>
  </View>;
}

function HolidayShelves({ shelves }: { shelves?: HomePayload['holidayShelves'] }) {
  return <>{shelves?.map(({ name, recordings }) => recordings.length
    ? <Shelf key={name} title={`Explore ${name}`} link={isChanukahLabel(name) ? CHANUKAH_CATEGORY_HREF : undefined} recordings={recordings} groupByRabbi />
    : <View key={name} style={styles.section}><SectionTitle title={`Explore ${name}`} /><Text style={styles.stateText}>No matching shiurim yet.</Text></View>)}</>;
}

function PublicFolderView({ folderId }: { folderId: string }) {
  const router = useRouter();
  const path = `/api/recordings/folder/${encodeURIComponent(folderId)}`;
  const [payload, setPayload] = useState<FolderPayload | null>(() => getInstantFolder(folderId) || getCachedPublicJson<FolderPayload>(path, true) || getSavedCatalogFolder<Recording>(folderId) || null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let active = true;
    setError(null);
    void fetchPublicJson<FolderPayload>(path)
      .then((value) => { if (active) setPayload(value); })
      .catch(() => { if (active && !payload) setError('The folder could not refresh.'); });
    return () => { active = false; };
  }, [path, retry]);
  const folderSort=useRecordingSort(payload?.recordings || []);
  const openFolder = (folder: DriveFolder) => router.push(`/?folder=${encodeURIComponent(folder.id)}` as never);
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.push('/rabbis' as never);
  };
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}><View style={styles.shell}><PublicHeader query={query} setQuery={setQuery} />
    <View style={styles.breadcrumbBar} role="navigation" accessibilityLabel="Breadcrumb">
      <Pressable accessibilityLabel="Back to previous page" onPress={goBack} style={folderStyles.backButton}><Text style={folderStyles.backText}>← Back</Text></Pressable>
      <Text style={styles.breadcrumbSep}>|</Text>
      <Link href="/" asChild><Pressable accessibilityRole="link"><Text style={styles.breadcrumbLink}>Home</Text></Pressable></Link>
      <Text style={styles.breadcrumbSep}>›</Text>
      <Link href="/rabbis" asChild><Pressable accessibilityRole="link"><Text style={styles.breadcrumbLink}>Rabbis</Text></Pressable></Link>
      <Text style={styles.breadcrumbSep}>›</Text>
      <Text style={styles.breadcrumbCurrent} numberOfLines={1}>{payload?.folder?.name || 'Folder'}</Text>
    </View>
    {!payload && !error && <View style={styles.state}><ActivityIndicator color={design.colors.accent} size="large" /></View>}{error && <View style={styles.state}><Text accessibilityRole="alert" style={styles.stateText}>{payload ? 'Showing saved recordings. The folder could not refresh.' : error}</Text><Pressable accessibilityRole="button" onPress={() => setRetry(n => n + 1)} style={styles.searchSubmit}><Text style={styles.searchSubmitText}>Try again</Text></Pressable></View>}{payload && <><Text style={styles.pageEyebrow}>RECORDINGS</Text><Text style={styles.pageTitle}>{payload.folder?.name || 'Folder'}</Text>{Boolean(payload.folders?.length) && <View style={styles.section}><SectionTitle title="Folders" /><View style={folderStyles.folderGrid}>{payload.folders?.map((folder) => <FolderCard key={folder.id} folder={folder} onPress={() => openFolder(folder)} />)}</View></View>}<View style={styles.section}><SectionTitle title="Recordings" />{folderSort.control}<View style={styles.recordingGrid}>{folderSort.sorted.map((recording) => <RecordingCard key={recording.id} recording={recording} />)}</View>{!payload.recordings?.length && !payload.folders?.length && <Text style={styles.stateText}>This folder is empty.</Text>}</View></>}
    <ContributorFooter />
  </View></ScrollView>;
}

const folderStyles = StyleSheet.create({ backButton: { paddingVertical: 6, paddingRight: 6 }, backText: { color: design.colors.accentInk, fontSize: 14, fontWeight: '700' }, folderGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 18 }, folderCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 16, borderWidth: 1, minHeight: 118, padding: 16, width: 220 }, folderIcon: { color: design.colors.accent, fontSize: 22, fontWeight: '800' }, folderName: { color: design.colors.ink, fontSize: 18, fontWeight: '700', marginTop: 12 }, folderDescription: { color: design.colors.muted, fontSize: 12, marginTop: 6 } });

export function PublicBrowse() {
  const [query, setQuery] = useState('');
  const [holidayShelves, setHolidayShelves] = useState<HomePayload['holidayShelves']>(() => getInstantHome<HomePayload>()?.holidayShelves);
  useEffect(() => {
    let active = true;
    fetchPublicJson<HomePayload>('/api/home?summary=1')
      .then((home) => { if (active) setHolidayShelves(home.holidayShelves); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const { width } = useWindowDimensions();
  const destinations = [
    { title: 'Rabbis', href: '/rabbis', description: 'Learn from familiar voices and discover a new Maggid Shiur.' },
    { title: 'Categories', href: '/categories', description: 'Browse by Parsha, Yom Tov, Masechta, or Torah topic.' },
    { title: 'Collections', href: '/collections', description: 'Explore curated paths through the Torah library.' },
    { title: 'Search All Shiurim', href: '/search', description: 'Filter the entire library by Rabbi, length, topic, or date.' },
    { title: 'My Library', href: '/favorites', description: 'Return to your saved shiurim, recently played, and listening queue.' },
  ];
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
    <View style={[styles.shell, width < 600 && styles.shellMobile]}>
      <PublicHeader query={query} setQuery={setQuery} />
      <Text style={styles.pageEyebrow}>THE SHIVTI LIBRARY</Text>
      <Text style={styles.pageTitle}>Find your next shiur</Text>
      <Text style={styles.pageDescription}>Browse shiurim by Rabbi, topic, or collection, and return to your saved library.</Text>
      <HolidayShelves shelves={holidayShelves} />
      <View style={styles.browseGrid}>{destinations.map((item) => <Link key={item.href} href={item.href as never} asChild>
        <Pressable style={({ pressed }) => [styles.browseCard, pressed && styles.cardActionPressed]}>
          <Text style={styles.categoryName}>{item.title}</Text>
          <Text style={styles.browseDescription}>{item.description}</Text>
          <Text style={styles.browseArrow}>Explore →</Text>
        </Pressable>
      </Link>)}</View>
      <ContributorFooter />
    </View>
  </ScrollView>;
}

function ContinueListeningSection({ recordings }: { recordings: Recording[] }) {
  const { positions, recent } = useListenerLibrary();
  const continueListening = useMemo(
    () => recent.filter((id) => positions[id] > 5).map((id) => recordings.find((recording) => recording.id === id)).filter((recording): recording is Recording => Boolean(recording)),
    [positions, recent, recordings],
  );
  if (!continueListening.length) return null;
  return <Shelf title="Continue Where You Left Off" recordings={continueListening} />;
}

export function PublicHome() {
  const [payload, setPayload] = useState<HomePayload | null>(() => getInstantHome<HomePayload>());
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !getInstantHome<HomePayload>());
  const [retryToken, setRetryToken] = useState(0);
  const { width } = useWindowDimensions();
  const [hydrated, setHydrated] = useState(false);
  const folderParam = useLocalSearchParams<{ folder?: string }>().folder;
  const folderId = Array.isArray(folderParam) ? folderParam[0] : folderParam;
  useEffect(() => setHydrated(true), []);
  useEffect(() => subscribeCatalogUpdate(() => {
    setPayload(getInstantHome<HomePayload>());
  }), []);
  useFocusEffect(useCallback(() => {
    if (folderId) return;
    let active = true;
    fetchPublicJson<HomePayload>('/api/home?summary=1')
      .then((value) => { if (active) { setPayload(value); setError(null); } })
      .catch((reason) => {
        if (!active || getInstantHome<HomePayload>()) return;
        const message = reason instanceof Error && reason.name === 'AbortError'
          ? 'The library took too long to respond. Please try again.'
          : reason instanceof Error ? reason.message : 'Unable to load the library';
        setError(message);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [folderId, retryToken]));
  useEffect(() => {
    if (folderId || !payload?.nextParshaChangeAt) return;
    const changeAt = Date.parse(payload.nextParshaChangeAt);
    if (!Number.isFinite(changeAt)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      void fetchPublicJson<HomePayload>(`/api/home?summary=1&parshaAfter=${changeAt}`)
        .then(value => {
          if (!active) return;
          if (Date.parse(value.nextParshaChangeAt || '') <= Date.now()) {
            timer = setTimeout(refresh, 60000);
          } else setPayload(value);
        })
        .catch(() => { if (active) timer = setTimeout(refresh, 60000); });
    };
    timer = setTimeout(refresh, Math.max(0, changeAt - Date.now() + 1000));
    return () => { active = false; clearTimeout(timer); };
  }, [folderId, payload?.nextParshaChangeAt]);
  const router = useRouter();
  const recordings = payload?.recordings || [];
  const featuredShiurim = useMemo(() => bySpeaker(payload?.featuredShiurim || []).filter((recording) => normalizeRecordingTitle(recording.title).length > 0), [payload?.featuredShiurim]);
  const parshaRecordings = payload?.thisWeekParshaRecordings || [];
  const parshaTitle = payload?.thisWeekParshaName;
  const homeCategories = payload?.categories || [];
  const orderedRabbis = useMemo(() => bySpeaker(payload?.rabbis || []), [payload?.rabbis]);
  const carouselItems = useMemo(() => [{
    id: 'shivti-introduction', kind: 'introduction',
    title: 'Torah, wherever your day takes you.',
    subtitle: 'Explore shiurim from your favorite Rabbis. Make room for a little more learning, every day.',
  }, ...(payload?.carousel || [])], [payload?.carousel]);
  useEffect(() => {
    if (Platform.OS !== 'web' || folderId) return;
    const shelfItems = [
      ...featuredShiurim,
      ...parshaRecordings,
      ...(payload?.holidayShelves || []).flatMap((shelf) => shelf.recordings.slice(0, 6)),
      ...(payload?.trending || []).slice(0, 4),
    ];
    const candidates = [...featuredShiurim, ...parshaRecordings].filter((item) => hasFullTranscript(item.id)).slice(0, 6);
    if (!candidates.length && !shelfItems.length) return;
    const fastFirst = [
      ...shelfItems.filter((item) => !/\.(aac|m4a|m4b)$/i.test(item.name || '')),
      ...shelfItems.filter((item) => /\.(aac|m4a|m4b)$/i.test(item.name || '')),
    ];
    const timer = setTimeout(() => {
      candidates.forEach((item) => prefetchTranscript(item.id));
      warmAudioBatch(fastFirst.map((item) => toListenerRecording(item).source), { decodeLimit: 6, headLimit: 24 });
    }, 25);
    return () => clearTimeout(timer);
  }, [featuredShiurim, folderId, parshaRecordings, payload?.holidayShelves, payload?.trending]);
  if (folderId) return <PublicFolderView key={folderId} folderId={folderId} />;
  const isNarrow = hydrated && width < 600;
  return <HomeBackdrop><ScrollView style={[styles.page, styles.homePage]} contentContainerStyle={styles.pageContent}><View style={[styles.shell, isNarrow && styles.shellMobile]}>
    <PublicHeader query={query} setQuery={setQuery} />
    {!payload && loading ? <LibraryLoadingState /> : !payload && error ? <View style={styles.state}><Text style={styles.stateTitle}>The homepage is unavailable</Text><Text style={styles.stateText}>{error}</Text><Pressable accessibilityLabel="Retry homepage loading" onPress={() => { setError(null); setLoading(true); setRetryToken((token) => token + 1); }} style={styles.sessionButton}><Text style={styles.sessionButtonText}>Retry</Text></Pressable></View> : <>
      {error && <View accessibilityRole="alert" style={styles.refreshNotice}><Text style={styles.stateText}>Showing your saved library. {error}</Text><Pressable accessibilityRole="button" onPress={() => setRetryToken((token) => token + 1)} style={styles.searchSubmit}><Text style={styles.searchSubmitText}>Refresh</Text></Pressable></View>}
      <View style={styles.homeMasthead}>
        <ContentCarousel items={carouselItems} />
      </View>
      <ContinueListeningSection recordings={recordings} />
      <Shelf title="Featured Shiurim" recordings={featuredShiurim} prominent />
      {parshaTitle && <Shelf title="Explore This Week’s Parsha" subtitle={parshaTitle} recordings={parshaRecordings} groupByRabbi />}
      <HolidayShelves shelves={payload?.holidayShelves} />
      {Boolean(orderedRabbis.length) ? <View style={styles.section}>{Platform.OS === 'web' ? <RabbiGallery shelf items={orderedRabbis}/> : <><SectionTitle title="Rabbis" link="/rabbis" /><ScrollView horizontal showsHorizontalScrollIndicator persistentScrollbar contentContainerStyle={styles.shelf}>{orderedRabbis.map((rabbi) => <RabbiCard key={rabbi.id} rabbi={rabbi} />)}</ScrollView></>}</View> : <FolderSection folders={payload?.folders || []} onOpen={(folder) => router.push(`/?folder=${encodeURIComponent(folder.id)}` as never)} />}
      <TimeFrameBuilder recordings={recordings} />
      <CategoryShelf categories={homeCategories} />
      {Boolean(payload?.trending?.length) && <Shelf title="Trending" recordings={payload?.trending || []} />}
    </>}
    <ContributorFooter />
  </View></ScrollView></HomeBackdrop>;
}

function HomeBackdrop({ children }: { children: ReactNode }) {
  return <View style={styles.homeBackdrop}>{children}</View>;
}

export function PublicRecordingList({ title, description, recordings, subcategories = [], calendarDate, calendarTime, timeZone, pending=false, incomplete=false, sectionLabel='Categories', sectionHref='/categories', itemNoun='category' }: { pending?:boolean; incomplete?:boolean; title: string; description?: string; recordings: Recording[]; subcategories?: Category[]; calendarDate?: string | null; calendarTime?: string | null; timeZone?: string; sectionLabel?: string; sectionHref?: string; itemNoun?: string }) {
  const [minutes, setMinutes] = useState(35);
  const [filterEnabled, setFilterEnabled] = useState(false);
  const [limit,setLimit]=useState(24);
  const filteredRecordings = useMemo(() => {
    if (!filterEnabled) return recordings;
    return recordings.filter((recording) => {
      const durationMinutes = Number(recording.durationSeconds) / 60;
      return Number.isFinite(durationMinutes) && Math.abs(durationMinutes - minutes) <= 1;
    });
  }, [filterEnabled, minutes, recordings]);
  useEffect(() => {
    if (Platform.OS !== 'web' || !recordings.length) return;
    const timer = setTimeout(() => {
      warmAudioBatch(recordings.slice(0, 16).map((item) => toListenerRecording(item).source), { decodeLimit: 4, headLimit: 16 });
    }, 40);
    return () => clearTimeout(timer);
  }, [recordings]);
  const categorySort=useRecordingSort(filteredRecordings);
  const schedule = calendarDate ? `${calendarDate}${calendarTime ? ` · ${calendarTime}` : ''}${timeZone ? ` · ${timeZone}` : ''}` : null;
  const nounUpper = itemNoun.toUpperCase();
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}><View style={styles.shell}><PublicHeader />
    <View style={styles.breadcrumbBar} role="navigation" accessibilityLabel="Breadcrumb">
      <Link href="/" asChild><Pressable accessibilityRole="link"><Text style={styles.breadcrumbLink}>Home</Text></Pressable></Link>
      <Text style={styles.breadcrumbSep}>›</Text>
      <Link href={sectionHref as never} asChild><Pressable accessibilityRole="link"><Text style={styles.breadcrumbLink}>{sectionLabel}</Text></Pressable></Link>
      <Text style={styles.breadcrumbSep}>›</Text>
      <Text style={styles.breadcrumbCurrent} numberOfLines={1}>{title}</Text>
    </View>
    <Text style={styles.pageTitle}>{title}</Text>{description && <Text style={styles.pageDescription}>{description}</Text>}{schedule && <Text style={styles.cardDate}>Schedule · {schedule}</Text>}{subcategories.length > 0 && <View style={styles.categoryGrid}>{subcategories.map((category) => <Link key={category.id} href={`/categories/${category.id}` as never} asChild><Pressable style={styles.categoryCard}><Text style={styles.categoryName}>{category.name}</Text><Text numberOfLines={2} style={styles.categoryDescription}>{category.description || 'Browse this subcategory'}</Text></Pressable></Link>)}</View>}<View style={styles.categoryTimeCard}><Text style={styles.sessionEyebrow}>{`${nounUpper} TIME FILTER`}</Text><Text style={styles.sessionTitle}>How much time do you have?</Text><RangeSlider accessibilityLabel={`Filter ${title} recordings by duration`} value={minutes} min={5} max={60} step={1} onChange={(value) => { setMinutes(value); setFilterEnabled(true); }} label="Minutes" showValue formatter={(value) => formatMinutesLabel(value)} trackStyle={styles.timeTrack} fillStyle={styles.timeFill} thumbStyle={styles.timeThumb} labelStyle={styles.sessionSliderLabel} valueStyle={styles.sessionSliderValue} deferChange /><View style={styles.categoryTimeActions}><Text style={styles.sessionHint}>{filterEnabled ? `${filteredRecordings.length} matching recordings` : `${recordings.length} recordings in this ${itemNoun}`}</Text>{filterEnabled && <Pressable accessibilityLabel={`Reset ${itemNoun} time filter`} onPress={() => setFilterEnabled(false)}><Text style={styles.viewAll}>Reset</Text></Pressable>}</View></View>{categorySort.control}<View style={styles.recordingGrid}>{categorySort.sorted.slice(0,limit).map((recording) => <RecordingCard key={recording.id} recording={recording} />)}</View>{limit<filteredRecordings.length && <Pressable style={styles.stackToggle} onPress={()=>setLimit(v=>v+24)}><Text style={styles.stackToggleText}>Show more shiurim</Text></Pressable>}{pending && <ActivityIndicator accessibilityLabel="Loading shiurim"/>}{!pending && !incomplete && !filteredRecordings.length && <Text style={styles.stateText}>{filterEnabled ? `No recordings match this duration in this ${itemNoun}.` : 'No recordings found.'}</Text>}
    <ContributorFooter />
  </View></ScrollView>;
}

export function PublicDirectory({ title, description, items, kind, loading, status, onRetry }: { title: string; description: string; items: Array<Rabbi | Category>; kind: 'rabbi' | 'category' | 'collection'; loading?: boolean; status?: string; onRetry?: () => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const matches = useMemo(() => {
    const normalized = filter.trim().toLocaleLowerCase();
    return normalized ? items.filter((item) => `${item.name} ${item.description || ''}`.toLocaleLowerCase().includes(normalized)) : items;
  }, [filter, items]);
  const orderedMatches = useMemo(() => (kind === 'rabbi' ? bySpeaker(matches) : matches), [kind, matches]);
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}><View style={styles.shell}>
    <PublicHeader query={query} setQuery={setQuery} />
    {kind === 'rabbi' && Platform.OS === 'web' ? <RabbiGallery items={orderedMatches} query={filter} change={setFilter} /> : <><Text style={styles.pageEyebrow}>SHIVTI</Text><Text style={styles.pageTitle}>{title}</Text><Text style={styles.pageDescription}>{description}</Text>
    {items.length > 0 && <View style={styles.directoryTools}><View style={[styles.directorySearch, Platform.OS === 'web' && styles.wrapperUnboxed]}><PublicIcon name="search" /><TextInput accessibilityLabel={`Find ${title.toLowerCase()}`} value={filter} onChangeText={setFilter} placeholder={kind === 'rabbi' ? 'Find a Rabbi…' : `Find ${title.toLowerCase()}…`} placeholderTextColor={design.colors.muted} style={styles.directoryInput} /></View><Text style={styles.stateText}>{matches.length} {kind === 'rabbi' ? 'Rabbis' : 'results'}</Text></View>}
</>}
    {loading && !items.length && <View style={styles.state}><ActivityIndicator color={design.colors.accent} /><Text style={styles.stateText}>Loading {title.toLowerCase()}…</Text></View>}
    {status && <View style={styles.refreshNotice}><Text accessibilityRole="alert" style={styles.stateText}>{status}</Text>{onRetry && <Pressable accessibilityRole="button" onPress={onRetry} style={styles.searchSubmit}><Text style={styles.searchSubmitText}>Try again</Text></Pressable>}</View>}
    {kind === 'rabbi' ? Platform.OS === 'web' ? null : <View style={styles.rabbiGrid}>{orderedMatches.map((item) => <RabbiCard key={item.id} rabbi={item as Rabbi} />)}</View> : <View style={styles.categoryGrid}>{orderedMatches.map((item) => <Link key={item.id} href={(kind === 'category' ? `/categories/${item.id}` : `/collections/${item.id}`) as never} asChild><Pressable style={styles.categoryCard}><Text style={styles.categoryName}>{item.name}</Text><Text numberOfLines={3} style={styles.categoryDescription}>{item.description || (kind === 'category' ? 'Browse shiurim in this category' : 'Listen to this collection')}</Text></Pressable></Link>)}</View>}
    {items.length > 0 && !matches.length && <View style={styles.state}><Text style={styles.stateTitle}>No matches</Text><Text style={styles.stateText}>Try a different spelling or a shorter name.</Text><Pressable accessibilityRole="button" onPress={() => setFilter('')} style={styles.searchSubmit}><Text style={styles.searchSubmitText}>Clear search</Text></Pressable></View>}
    <ContributorFooter />
  </View></ScrollView>;
}

export function PublicPrivacyPolicy() {
  const [query, setQuery] = useState('');
  return <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}><View style={styles.shell}>
    <PublicHeader query={query} setQuery={setQuery} />
    <View style={styles.privacyHero}>
      <Text style={styles.pageEyebrow}>SHIVTI</Text>
      <Text style={styles.pageTitle}>Privacy Policy</Text>
      <Text style={styles.pageDescription}>Last updated: October 1, 2026</Text>
    </View>
    <View style={styles.privacyCard}>
      <Text style={styles.privacyLead}>Shivti is a Torah listening service. This policy explains how the Shivti website and Android app handle information when you listen to recordings or use the optional Admin tools.</Text>

      <PrivacySection title="Information Shivti uses">
        <Text style={styles.privacyText}>Public listening does not require an account. Shivti does not ask public listeners for a name, email address, phone number, or payment information.</Text>
        <Text style={styles.privacyText}>The app stores your favorites, playlists, recently played recording IDs, listening positions, and playback-rate preference locally on your device or browser. This information stays in your local app or browser storage and is not sent to Shivti as part of normal listening.</Text>
      </PrivacySection>

      <PrivacySection title="Audio recordings and playback">
        <Text style={styles.privacyText}>Torah recordings and folder information are provided from the Shivti recordings library hosted in Google Drive. When you play or download a recording, Shivti's backend retrieves and streams the selected audio to your device. Audio streaming supports byte-range requests so playback can seek efficiently.</Text>
        <Text style={styles.privacyText}>The backend may record an aggregate play count for a recording. This count is associated with the recording, not with a public listener account or profile.</Text>
      </PrivacySection>

      <PrivacySection title="Admin access">
        <Text style={styles.privacyText}>Admin tools are limited to authorized content managers. An Admin username and password are used only to authenticate access to Admin functions. On the web, Shivti uses a signed, time-limited Admin session cookie and browser session storage to keep an authorized Admin signed in while navigating Admin pages.</Text>
        <Text style={styles.privacyText}>Admin-created content settings, including recording metadata, categories, Featured selections, Carousel items, and uploaded Rabbi or recording covers, are retained by the backend so they can be shown in the service.</Text>
      </PrivacySection>

      <PrivacySection title="Cookies and local storage">
        <Text style={styles.privacyText}>Public listening features use local device or browser storage for the preferences listed above. The public site does not use advertising cookies. Admin sessions use a necessary authentication cookie and browser session storage; signing out or closing the applicable session removes access, and the server-issued session expires automatically.</Text>
      </PrivacySection>

      <PrivacySection title="Analytics and advertising">
        <Text style={styles.privacyText}>The current Shivti application code does not include advertising networks, behavioral advertising, or third-party analytics SDKs. Shivti does not sell personal information.</Text>
      </PrivacySection>

      <PrivacySection title="Third-party services">
        <Text style={styles.privacyText}>Shivti uses Google Drive as the source for recordings and Render to host the backend that serves the application's API and audio streams. These providers may process technical connection information necessary to deliver their services under their own policies.</Text>
      </PrivacySection>

      <PrivacySection title="Data security, retention, and deletion">
        <Text style={styles.privacyText}>Shivti keeps Google Drive service-account credentials on the server only; they are not included in the public website or Android app. Local listening preferences remain until you clear app data, browser site data, or uninstall the app. Admin session access expires automatically. Admin content and covers are retained until an authorized Admin changes or removes them, subject to the backend's configured storage lifecycle.</Text>
      </PrivacySection>

      <PrivacySection title="Children's privacy">
        <Text style={styles.privacyText}>Shivti is not directed at collecting personal information from children. Because public listening does not require a public account or personal information, Shivti does not knowingly collect personal information from children through normal use of the service.</Text>
      </PrivacySection>

      <PrivacySection title="Changes to this policy">
        <Text style={styles.privacyText}>Shivti may update this Privacy Policy when the service or applicable requirements change. The current version will be posted on this page with an updated effective date.</Text>
      </PrivacySection>

      <PrivacySection title="Contact">
        <Text style={styles.privacyText}>For privacy questions or requests, use the Shivti project support channel on GitHub.</Text>
        <Link href="https://github.com/DTorah/Darchei-Torah/issues" asChild><Pressable accessibilityLabel="Contact Shivti privacy support on GitHub" style={styles.privacyContact}><Text style={styles.privacyContactText}>Open Shivti support on GitHub</Text></Pressable></Link>
      </PrivacySection>
    </View>
    <ContributorFooter />
  </View></ScrollView>;
}

function PrivacySection({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.privacySection}><Text style={styles.privacyHeading}>{title}</Text>{children}</View>;
}

const styles = StyleSheet.create({
  directoryTools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginTop: 24, marginBottom: 10 },
  directorySearch: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: design.colors.surface, borderWidth: 1, borderColor: design.colors.border, borderRadius: 12, paddingHorizontal: 14, flexGrow: 1, maxWidth: 440 },
  directoryInput: { flex: 1, minWidth: 0, minHeight: 48, color: design.colors.ink, fontSize: 15 },
  refreshNotice: { backgroundColor: design.colors.tint, borderRadius: 14, padding: 16, gap: 12, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitleInverse: { color: design.colors.surface },
  featuredEyebrow: { color: design.colors.onNavy, fontSize: 9, fontWeight: '700', letterSpacing: 1.9, marginBottom: 10 },
  mastheadLogo: { height: 190, width: 190 },
  mastheadBrand: { alignItems: 'center', backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 28, borderWidth: 1, justifyContent: 'center', minHeight: 280 },
  mastheadNote: { color: design.colors.muted, fontSize: 9, fontWeight: '600', letterSpacing: 2, marginTop: 13 },
  mastheadRule: { backgroundColor: design.colors.gold, height: 2, marginTop: 25, width: 42 },
  mastheadDescription: { color: design.colors.muted, fontSize: 15, lineHeight: 25, marginTop: 20, maxWidth: 390 },
  mastheadTitleMobile: { fontSize: 36, lineHeight: 43, letterSpacing: -1 },
  mastheadTitle: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 48, fontWeight: '400', letterSpacing: -1.8, lineHeight: 55 },
  mastheadEyebrow: { color: design.colors.accentInk, fontSize: 10, fontWeight: '700', letterSpacing: 2.2, marginBottom: 16 },
  mastheadMediaWide: { flex: 0.56 },
  mastheadMedia: { minWidth: 0 },
  mastheadCopyWide: { flex: 0.44 },
  mastheadCopy: { paddingVertical: 16 },
  homeMastheadWide: { alignItems: 'center', flexDirection: 'row', gap: 36, minHeight: 320 },
  homeMasthead: { marginTop: 18, marginBottom: 6 },
  headerTop: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 16, justifyContent: 'space-between', paddingBottom: 0 },
  page: { backgroundColor: design.colors.canvas, flex: 1 },
  homePage: { backgroundColor: 'transparent' },
  homeBackdrop: { backgroundColor: design.colors.canvas, flex: 1 },
  homeBackdropBase: { ...StyleSheet.absoluteFill, backgroundColor: design.colors.canvas },
  homeBackdropDark: { ...StyleSheet.absoluteFill, backgroundColor: design.colors.navy },
  pageContent: { paddingBottom: 210 },
  shell: { alignSelf: 'center', maxWidth: 1320, paddingHorizontal: 24, width: '100%' },
  shellMobile: { paddingHorizontal: 20 },
  privacyHero: { marginTop: 38, maxWidth: 800 },
  privacyCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 20, borderWidth: 1, marginTop: 22, maxWidth: 920, padding: 26 },
  privacyLead: { color: design.colors.muted, fontSize: 16, lineHeight: 25 },
  privacySection: { borderTopColor: design.colors.border, borderTopWidth: 1, marginTop: 24, paddingTop: 24 },
  privacyHeading: { color: design.colors.ink, fontSize: 18, fontWeight: '800', marginBottom: 9 },
  privacyText: { color: design.colors.muted, fontSize: 14, lineHeight: 23, marginTop: 8 },
  privacyContact: { alignSelf: 'flex-start', backgroundColor: design.colors.tint, borderRadius: 999, marginTop: 14, paddingHorizontal: 14, paddingVertical: 10 },
  privacyContactText: { color: design.colors.accentInk, fontSize: 13, fontWeight: '800' },
  sessionCard: { backgroundColor: design.colors.tint, borderColor: '#cbded9', borderRadius: 28, borderWidth: 1, marginTop: 48, padding: 26, width: '100%' },
  timeFrameHeading: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 16, justifyContent: 'space-between' },
  timeFrameControls: { alignItems: 'center', backgroundColor: design.colors.surface, borderColor: '#d4e3de', borderRadius: 16, borderWidth: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 20, marginTop: 22, padding: 18, width: '100%' },
  timeFrameSlider: { flex: 1, minWidth: 180 },
  timeFrameButton: { alignSelf: 'center', minHeight: 44, paddingHorizontal: 22 },
  categoryTimeCard: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 16, borderWidth: 1, marginTop: 22, padding: 16 },
  homeCategoryFilter: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 10, borderWidth: 1, marginBottom: 10, marginTop: 8, paddingHorizontal: 9, paddingVertical: 5 },
  categoryGroup: { borderTopColor: design.colors.border, borderTopWidth: 1, marginTop: 14, paddingTop: 4 },
  categoryGroupTitle: { color: design.colors.ink, fontSize: 18, fontWeight: '800', marginTop: 8 },
  categoryTimeActions: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  sessionEyebrow: { color: design.colors.accentInk, fontSize: 9, fontWeight: '700', letterSpacing: 1.8 },
  sessionTitle: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 28, fontWeight: '400', letterSpacing: -0.6, marginTop: 8 },
  sessionDescription: { backgroundColor: design.colors.surface, borderColor: '#d4e3de', borderRadius: 999, borderWidth: 1, color: design.colors.accentInk, fontSize: 12, fontWeight: '700', paddingHorizontal: 14, paddingVertical: 9 },
  sessionFilterLabel: { color: design.colors.ink, fontSize: 10, fontWeight: '700', letterSpacing: 1.2, marginTop: 22, textTransform: 'uppercase' },
  sessionTags: { gap: 8, paddingTop: 10, paddingBottom: 2 },
  sessionTag: { backgroundColor: design.colors.surface, borderColor: '#d4e3de', borderRadius: 10, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 9 },
  sessionTagSelected: { backgroundColor: design.colors.accent, borderColor: design.colors.accent },
  sessionTagText: { color: design.colors.muted, fontSize: 11, fontWeight: '600' },
  sessionTagTextSelected: { color: design.colors.surface },
  sessionOptions: { gap: 7, paddingVertical: 14 },
  sessionOption: { backgroundColor: design.colors.canvas, borderColor: design.colors.border, borderRadius: 10, borderWidth: 1, paddingHorizontal: 11, paddingVertical: 8 },
  sessionOptionActive: { backgroundColor: design.colors.accent, borderColor: design.colors.accent },
  sessionOptionText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  sessionOptionTextActive: { color: design.colors.surface },
  sessionButton: { alignItems: 'center', backgroundColor: design.colors.navy, borderRadius: 12, minHeight: 46, justifyContent: 'center', paddingHorizontal: 18 },
  sessionButtonDisabled: { opacity: 0.65 },
  sessionButtonText: { color: design.colors.surface, fontSize: 13, fontWeight: '800' },
  sessionResult: { color: design.colors.accent, fontSize: 13, fontWeight: '700', marginTop: 14 },
  sessionList: { marginTop: 8 },
  timeFrameResults: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
  sessionItem: { color: design.colors.muted, fontSize: 12, marginTop: 5 },
  sessionPlay: { alignSelf: 'flex-start', borderColor: design.colors.border, borderRadius: 10, borderWidth: 1, marginTop: 12, paddingHorizontal: 14, paddingVertical: 9 },
  sessionPlayButton: { alignSelf: 'flex-start', backgroundColor: design.colors.accent, borderRadius: 10, marginTop: 12, paddingHorizontal: 14, paddingVertical: 9 },
  sessionPlayText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '800' },
  sessionHint: { color: design.colors.muted, fontSize: 12, marginTop: 12 },
  sessionSliderLabel: { color: design.colors.ink, fontSize: 12, fontWeight: '700' },
  sessionSliderValue: { color: design.colors.accent, fontSize: 13, fontWeight: '800' },
  timeTrack: { backgroundColor: design.colors.border, borderRadius: 999, height: 16, marginTop: 12 },
  timeTrackCompact: { backgroundColor: design.colors.subtle, borderRadius: 999, height: 6, marginTop: 10 },
  timeFill: { backgroundColor: design.colors.accent, borderRadius: 999 },
  timeThumb: { backgroundColor: design.colors.surface, borderColor: design.colors.accent, borderWidth: 2 },
  header: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 22, borderWidth: 1, marginTop: 18, paddingHorizontal: 20, paddingVertical: 14, shadowColor: design.colors.navy, shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.04, shadowRadius: 24 },
  headerMobile: { borderRadius: 18, marginTop: 12, paddingHorizontal: 14, paddingVertical: 10 },
  headerTopMobile: { flexWrap: 'nowrap', gap: 10, paddingBottom: 0 },
  brandPressable: { alignItems: 'center', flexDirection: 'row', gap: 11 },
  brandLogo: { height: 46, width: 46 },
  brandLogoMobile: { height: 38, width: 38 },
  brandTextWrap: { alignItems: 'flex-start' },
  logo: { color: design.colors.ink, fontSize: 25, fontWeight: '700', letterSpacing: -0.9 },
  logoMobile: { fontSize: 21 },
  tagline: { color: design.colors.accentInk, fontSize: 8, fontWeight: '700', letterSpacing: 1.7, marginTop: 2 },
  desktopNav: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  navScroll: { borderTopColor: design.colors.subtle, borderTopWidth: 1 },
  nav: { alignItems: 'center', flexDirection: 'row', gap: 3, paddingTop: 12 },
  navItem: { borderRadius: 12, minHeight: 40, justifyContent: 'center', paddingHorizontal: 13, paddingVertical: 9 },
  navItemActive: { backgroundColor: design.colors.navy },
  navText: { color: design.colors.muted, fontSize: 13, fontWeight: '600' },
  navTextActive: { color: design.colors.surface, fontWeight: '700' },
  playerLinkButton: { borderColor: design.colors.border, borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  playerLink: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  adminLinkButton: { paddingHorizontal: 12, paddingVertical: 8 },
  adminLinkText: { color: '#8598b8', fontSize: 12, fontWeight: '700' },
  mobileHeaderActions: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  mobileIconBtn: { alignItems: 'center', justifyContent: 'center', backgroundColor: design.colors.canvas, borderColor: design.colors.border, borderWidth: 1, borderRadius: 12, width: 40, height: 40 },
  mobileIconBtnActive: { backgroundColor: design.colors.navy, borderColor: design.colors.navy },
  mobileMenuBtn: { alignItems: 'center', justifyContent: 'center', backgroundColor: design.colors.canvas, borderColor: design.colors.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 40 },
  mobileMenuText: { color: design.colors.ink, fontSize: 13, fontWeight: '700' },
  mobileMenuTextActive: { color: design.colors.surface },
  mobileDrawer: { borderTopColor: design.colors.subtle, borderTopWidth: 1, marginTop: 10, paddingTop: 8, gap: 4 },
  mobileDrawerItem: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 },
  mobileDrawerItemActive: { backgroundColor: design.colors.navy },
  mobileDrawerText: { color: design.colors.ink, fontSize: 15, fontWeight: '600' },
  mobileDrawerTextActive: { color: design.colors.surface, fontWeight: '700' },
  mobileDrawerArrow: { color: design.colors.muted, fontSize: 15, fontWeight: '700' },
  search: { alignItems: 'center', backgroundColor: design.colors.canvas, borderColor: design.colors.border, borderRadius: 14, borderWidth: 1, flexDirection: 'row', minHeight: 44, paddingHorizontal: 12, maxWidth: '100%', width: 280 },
  searchBoxed: { backgroundColor: design.colors.canvas, borderColor: design.colors.border, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12 },
  wrapperUnboxed: { backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0, paddingHorizontal: 0 },
  searchMobile: { flexBasis: '100%', width: '100%' },
  searchIcon: { justifyContent: 'center', marginRight: 8 },
  searchInput: { color: design.colors.ink, flex: 1, fontSize: 13, minWidth: 0, paddingVertical: 10 },
  searchClear: { alignItems: 'center', backgroundColor: design.colors.subtle, borderRadius: 999, height: 24, justifyContent: 'center', marginRight: 4, width: 24 },
  searchClearText: { color: design.colors.muted, fontSize: 11, fontWeight: '700' },
  searchSubmit: { backgroundColor: design.colors.accent, borderRadius: 9, marginLeft: 6, paddingHorizontal: 13, paddingVertical: 9 },
  searchSubmitText: { color: design.colors.surface, fontSize: 12, fontWeight: '800' },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: { backgroundColor: design.colors.surface, borderColor: '#d4e3de', borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  presetChipActive: { backgroundColor: design.colors.navy, borderColor: design.colors.navy },
  presetChipText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  presetChipTextActive: { color: design.colors.surface },
  sessionFilterHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 20 },
  sessionToggleMore: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700', paddingVertical: 4 },
  sessionTagsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 10 },
  sessionMessageRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12 },
  sessionResetBtn: { backgroundColor: design.colors.surface, borderColor: design.colors.accent, borderRadius: 999, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 7 },
  sessionResetText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  breadcrumbBar: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 18, marginBottom: 4 },
  breadcrumbLink: { color: design.colors.accentInk, fontSize: 13, fontWeight: '600', paddingVertical: 4 },
  breadcrumbSep: { color: design.colors.muted, fontSize: 13 },
  breadcrumbCurrent: { color: design.colors.ink, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  hero: {
    backgroundColor: design.colors.tint,
    borderColor: design.colors.border,
    borderRadius: 28,
    borderWidth: 1,
    flexDirection: 'row',
    marginTop: 32,
    minHeight: 250,
    overflow: 'hidden',
    shadowColor: '#7a9bc4',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
  },
  heroCompact: { minHeight: 240 },
  featuredPlay: { alignSelf: 'flex-start', backgroundColor: design.colors.ink, borderRadius: 10, marginTop: 14, paddingHorizontal: 14, paddingVertical: 10 },
  featuredPlayText: { color: design.colors.surface, fontSize: 12, fontWeight: '800' },
  heroMobile: { flexDirection: 'column' },
  cover: { backgroundColor: design.colors.tint, height: 176, overflow: 'hidden', width: '100%' },
  coverLarge: { height: '100%', minHeight: 250, width: '34%' },
  coverLargeMobile: { minHeight: 210, width: '100%' },
  coverImage: { ...StyleSheet.absoluteFill },
  coverLoading: { ...StyleSheet.absoluteFill, backgroundColor: design.colors.border },
  coverFallback: { alignItems: 'center', backgroundColor: design.colors.tint, justifyContent: 'center' },
  coverLogo: { height: 88, width: 88 },
  coverMark: { color: design.colors.accent, fontFamily: 'serif', fontSize: 44, fontWeight: '700' },
  coverCaption: { color: design.colors.accentInk, fontSize: 9, fontWeight: '600', letterSpacing: 1.5, marginTop: 12 },
  heroCopy: { flex: 1, justifyContent: 'center', padding: 38 },
  heroCopyMobile: { padding: 24 },
  heroTitle: { color: design.colors.ink, fontSize: 31, fontWeight: '800', lineHeight: 37, marginTop: 12 },
  heroTitleMobile: { fontSize: 27, lineHeight: 33 },
  eyebrow: { color: design.colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.7 },
  heroMeta: { color: '#4c688d', fontSize: 14, marginTop: 12 },
  heroDescription: { color: design.colors.muted, fontSize: 15, lineHeight: 23, marginTop: 16, maxWidth: 540 },
  heroAction: { marginTop: 20 },
  section: { marginTop: 48 },
  featuredSectionMobile: { paddingHorizontal: 12 },
  featuredSection: { backgroundColor: design.colors.navy, borderColor: design.colors.navyRaised, borderRadius: 28, borderWidth: 1, marginTop: 26, paddingHorizontal: 24, paddingTop: 24, paddingBottom: 10 },
  sectionTitleRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', marginBottom: 20 },
  sectionTitle: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 29, fontWeight: '400', letterSpacing: -0.7 },
  viewAll: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700', paddingVertical: 6 },
  shelf: { alignItems: 'flex-start', gap: 20, paddingBottom: 20, paddingTop: 6 },
  shelfSubtitleRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: -8, marginBottom: 14 },
  shelfSubtitle: { backgroundColor: design.colors.mint, borderRadius: 8, color: design.colors.accentInk, fontSize: 11, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 7 },
  shelfDescription: { color: design.colors.muted, fontSize: 12 },
  parshaShelf: { paddingTop: 16 },
  parshaStack: { paddingTop: 10, width: 254 },
  stackBackLayer: { backgroundColor: design.colors.border, borderColor: design.colors.border, borderRadius: 18, borderWidth: 1, height: 70, left: 12, position: 'absolute', right: 12, top: 0 },
  stackMiddleLayer: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 18, borderWidth: 1, height: 70, left: 6, position: 'absolute', right: 6, top: 5 },
  stackContent: { backgroundColor: design.colors.surface, borderColor: '#c4d9d4', borderRadius: 20, borderWidth: 1, overflow: 'hidden' },
  stackHeading: { alignItems: 'center', backgroundColor: design.colors.navy, flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', padding: 16 },
  stackRabbiName: { color: design.colors.surface, flexShrink: 1, fontSize: 13, fontWeight: '700', lineHeight: 20 },
  stackCount: { color: design.colors.mint, fontSize: 10, fontWeight: '600' },
  recordingCardCompact: { borderColor: design.colors.border, borderRadius: 0, borderWidth: 0, borderBottomWidth: 1, shadowOpacity: 0, width: '100%' },
  cardBodyCompact: { minHeight: 0, padding: 18 },
  stackToggle: { alignItems: 'center', backgroundColor: design.colors.tint, flexDirection: 'row', justifyContent: 'space-between', minHeight: 50, paddingHorizontal: 18 },
  stackToggleText: { color: design.colors.accentInk, fontSize: 12, fontWeight: '700' },
  stackToggleIcon: { color: design.colors.accentInk, fontSize: 20 },
  recordingCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 20, borderWidth: 1, overflow: 'hidden', width: 254, shadowColor: design.colors.navy, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.04, shadowRadius: 18 },
  cardBody: { minHeight: 172, padding: 18 },
  cardCategory: { color: design.colors.accentInk, fontSize: 9, fontWeight: '700', letterSpacing: 1.3, textTransform: 'uppercase' },
  cardTitle: { color: design.colors.ink, fontSize: 16, fontWeight: '600', letterSpacing: -0.25, lineHeight: 23, marginTop: 9, textAlign: 'left' },
  hotlineCode: { color: design.colors.accentInk, fontSize: 11, fontWeight: '600', marginTop: 10, fontVariant: ['tabular-nums'] },
  cardMeta: { color: design.colors.muted, fontSize: 13, lineHeight: 19, marginTop: 8 },
  cardDate: { color: design.colors.muted, fontSize: 11, marginTop: 5 },
  cardSkip: { backgroundColor: design.colors.tint, borderColor: design.colors.border, borderRadius: 9, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 9 },
  cardSkipText: { color: design.colors.accentInk, fontSize: 10, fontWeight: '800' },
  cardActions: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 17 },
  cardActionButton: { alignItems: 'center', backgroundColor: design.colors.canvas, borderColor: design.colors.border, borderRadius: 12, borderWidth: 1, height: 44, justifyContent: 'center', width: 44 },
  cardPlay: { backgroundColor: design.colors.navy, borderColor: design.colors.navy },
  cardActionPressed: { opacity: 0.72, transform: [{ scale: 0.95 }] },
  cardActionSelected: { backgroundColor: design.colors.mint, borderColor: design.colors.accent },
  favorite: { color: design.colors.accentInk, fontSize: 19 },
  queue: { color: design.colors.accentInk, fontSize: 20 },
  download: { color: design.colors.accentInk, fontSize: 18 },
  playIcon: { color: design.colors.surface, fontSize: 11, fontWeight: '800' },
  rabbiCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 22, borderWidth: 1, padding: 12, width: 210 },
  rabbiPhoto: { backgroundColor: design.colors.tint, borderRadius: 14, height: 162, width: '100%' },
  rabbiFallback: { alignItems: 'center', justifyContent: 'center' },
  rabbiInitials: { color: design.colors.accent, fontSize: 38, fontWeight: '800' },
  rabbiName: { color: design.colors.ink, fontSize: 16, fontWeight: '600', marginTop: 14, paddingHorizontal: 4 },
  rabbiDescription: { color: design.colors.muted, fontSize: 13, lineHeight: 19, marginTop: 6, paddingHorizontal: 4, paddingBottom: 7 },
  rabbiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 18 },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 18 },
  browseGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 20, marginTop: 36 },
  browseCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 24, borderWidth: 1, flexBasis: 260, flexGrow: 1, minHeight: 205, padding: 26 },
  browseDescription: { color: design.colors.muted, fontSize: 14, lineHeight: 22, marginTop: 12, maxWidth: 280 },
  browseArrow: { color: design.colors.accentInk, fontSize: 11, fontWeight: '700', letterSpacing: 0.3, marginTop: 28 },
  categoryCard: { backgroundColor: design.colors.surface, borderColor: design.colors.border, borderRadius: 18, borderWidth: 1, minHeight: 126, padding: 22, width: 238 },
  categoryName: { color: design.colors.ink, fontSize: 18, fontWeight: '600', letterSpacing: -0.4 },
  categoryDescription: { color: design.colors.muted, fontSize: 12, lineHeight: 20, marginTop: 10 },
  recordingGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginTop: 28 },
  pageEyebrow: { color: design.colors.accentInk, fontSize: 10, fontWeight: '700', letterSpacing: 2, marginTop: 48 },
  pageTitle: { color: design.colors.ink, fontFamily: design.editorialFont, fontSize: 42, fontWeight: '400', letterSpacing: -1.2, lineHeight: 50, marginTop: 12 },
  pageDescription: { color: design.colors.muted, fontSize: 15, lineHeight: 26, marginTop: 16, maxWidth: 650 },
  state: { alignItems: 'center', minHeight: 360, justifyContent: 'center' },
  stateTitle: { color: design.colors.ink, fontSize: 24, fontWeight: '800', marginTop: 15 },
  stateText: { color: design.colors.muted, fontSize: 14, marginTop: 12, textAlign: 'center' },
  libraryLoading: { alignItems: 'center', alignSelf: 'center', flexDirection: 'column', gap: 8, justifyContent: 'center', marginTop: 30, maxWidth: 420, minHeight: 92, paddingHorizontal: 16, width: '100%' },
  loadingWave: { alignItems: 'center', flexDirection: 'row', gap: 3, height: 24, justifyContent: 'center', width: 32 },
  loadingWaveBar: { backgroundColor: '#159b95', borderRadius: 2, width: 3 },
  loadingMessage: { color: '#087e79', fontSize: 14, fontWeight: '700', lineHeight: 20, textAlign: 'center' },
});
