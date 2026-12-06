import { drawKeyHint as drawLegend } from "../p5js/artworks/shared/key-hint.js";

// Measure text in the thumbnail's logical coordinates at every output scale.
export function drawKeyHint(p, segments, width, height, scale) {
  p.push();
  try {
    p.scale(p.width / width, p.height / height);
    return drawLegend(p, segments, width, height, scale);
  } finally {
    p.pop();
  }
}
