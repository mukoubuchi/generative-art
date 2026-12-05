import { drawKeyHint as drawLegend } from "../p5js/artworks/shared/key-hint.js";

// The turn draws its legend after restoring the unscaled canvas coordinates.
export function drawKeyHint(p, segments, width, height, scale) {
  return drawLegend(p, segments, p.width, p.height, scale);
}
