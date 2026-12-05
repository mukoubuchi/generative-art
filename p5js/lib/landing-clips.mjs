import selection from "../landing/selection.json" with { type: "json" };

// The star opens the original interactive artwork. Other featured videos and
// the additional playback selections use their standard catalogue exports.
export function landingClips(manifest, plan = selection) {
  const ids = new Set([...Object.values(plan.representatives), ...plan.playback]);
  return manifest.artworks.filter(work =>
    work.id !== plan.liveArtwork && work.render.kind === "video" && ids.has(work.id));
}
