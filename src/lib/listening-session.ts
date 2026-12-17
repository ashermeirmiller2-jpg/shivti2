export type ListeningSessionRecording = {
  id: string;
  durationSeconds?: number | null;
  category?: string;
  categoryId?: string | null;
  categoryPath?: Array<{ id: string; name: string }>;
  rabbiName?: string | null;
};

export function buildListeningSession(
  recordings: ListeningSessionRecording[],
  minutes: number,
  categoryIds: string[] = [],
  rabbiNames: string[] = [],
) {
  const targetMinutes = Math.max(0, minutes);
  const selectedCategories = new Set(categoryIds);
  const selectedRabbis = new Set(rabbiNames);
  const matches = recordings.filter((recording) => {
    const categoryMatches = !selectedCategories.size
      || selectedCategories.has(recording.categoryId || '')
      || (recording.categoryPath || []).some((category) => selectedCategories.has(category.id));
    const rabbiMatches = !selectedRabbis.size || selectedRabbis.has(recording.rabbiName || '');
    return categoryMatches && rabbiMatches && Number(recording.durationSeconds) > 0;
  });
  if (!targetMinutes) return matches;

  return matches.filter((recording) => {
    const durationMinutes = Number(recording.durationSeconds) / 60;
    return Number.isFinite(durationMinutes) && Math.abs(durationMinutes - targetMinutes) <= 1;
  });
}
