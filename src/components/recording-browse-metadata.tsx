import { Link } from 'expo-router';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { recordingFolderLabel, type RecordingFolderMetadata } from '@/lib/public-recordings';
import { CHANUKAH_CATEGORY_HREF, isChanukahLabel } from '@/lib/chanukah-topic';

export type RecordingBrowseMetadata = RecordingFolderMetadata & {
  rabbiId?: string | null;
  rabbiName?: string | null;
  categoryId?: string | null;
  categoryPath?: readonly { id: string; name: string }[];
  folderPath?: readonly { id?: string; name: string }[];
};

type PublicBrowseKind = 'rabbis' | 'categories';
type LabelProps = { recording: RecordingBrowseMetadata; style?: StyleProp<TextStyle>; onNavigate?: () => void; numberOfLines?: number };

export function recordingBrowseHref(kind: PublicBrowseKind, id?: string | null) {
  const target = id?.trim();
  return target && target !== '.' && target !== '..' ? `/${kind}/${encodeURIComponent(target)}` as const : undefined;
}

export function RecordingRabbiLabel({ recording, style, onNavigate, numberOfLines, fallback = 'Shivti', suffix = '' }: LabelProps & { fallback?: string; suffix?: string }) {
  const name = recording.rabbiName?.trim();
  const href = name ? recordingBrowseHref('rabbis', recording.rabbiId) : undefined;
  return <Text style={style} numberOfLines={numberOfLines}>{href ? <Link testID="recording-metadata-link" href={href as never} onPress={event => { event.stopPropagation(); onNavigate?.(); }} style={{ textDecorationLine: 'none' }}>{name}</Link> : (name || fallback)}{suffix}</Text>;
}

export function RecordingTopicLabel({ recording, style, onNavigate, numberOfLines }: LabelProps) {
  const label = recordingFolderLabel(recording);
  const leaf = recording.categoryPath?.[recording.categoryPath.length - 1];
  const categoryHref = recordingBrowseHref('categories', recording.categoryId || leaf?.id);
  const tree = recording.folderPath;
  const folderId = tree && tree.length > 1 ? tree[tree.length - 1].id : undefined;
  const folderHref = folderId && /^[a-zA-Z0-9_-]+$/.test(folderId) ? `/?folder=${encodeURIComponent(folderId)}` : undefined;
  const href = isChanukahLabel(label) || isChanukahLabel(recording.category) || isChanukahLabel(leaf?.name)
    ? CHANUKAH_CATEGORY_HREF : (categoryHref || folderHref);
  return <Text style={style} numberOfLines={numberOfLines}>{href ? <Link testID="recording-metadata-link" href={href as never} onPress={event => { event.stopPropagation(); onNavigate?.(); }} style={{ textDecorationLine: 'none' }}>{label}</Link> : label}</Text>;
}
