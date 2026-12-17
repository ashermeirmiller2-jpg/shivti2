function rabbiArtworkUrl(rabbi) {
  if (!rabbi?.photoUrl) return null;
  const photoUrl = String(rabbi.photoUrl);
  // A replaced image must get a fresh URL in browser and native image caches.
  if (photoUrl.startsWith('/api/rabbis/') && rabbi.updatedAt) {
    return `${photoUrl}${photoUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(rabbi.updatedAt)}`;
  }
  return photoUrl;
}
function applyRabbiArtwork(recordings, rabbis) {
  const byId = new Map(rabbis.map((rabbi) => [rabbi.id, rabbi]));
  const byName = new Map(rabbis.map((rabbi) => [rabbi.name, rabbi]));
  return recordings.map((recording) => {
    const rabbi = byId.get(recording.rabbiId) || byName.get(recording.rabbiName);
    if (!rabbi) return recording;
    const photoUrl = rabbiArtworkUrl(rabbi);
    return { ...recording, rabbiName: rabbi.name, coverUrl: photoUrl, rabbiPhotoUrl: photoUrl };
  });
}
module.exports = { rabbiArtworkUrl, applyRabbiArtwork };
