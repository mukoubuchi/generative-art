import { N, SIZE, opening } from "./score.js";

const STEEL = [104,144,204], ICE = [248,250,255], GOLD = [252,204,116];
const centre = SIZE / 2, left = centre - (N - 1) / 2;

export function colour(id) {
  const t = 2 * id / (N - 1);
  const edge = t < 1 ? STEEL : GOLD;
  return ICE.map((c, i) => Math.round(c + (edge[i] - c) * (1 - (1 - Math.abs(t - 1)) ** 2)));
}

const inks = Array.from({ length: N }, (_, i) => `rgb(${colour(i)})`);
const halos = Array.from({ length: N }, (_, i) => `rgba(${colour(i)},0.20)`);
const ages = [0, 1, 2, 4, 7, 11, 16, 22, 30, 40, 52, 66, 82, 100, 120];

// Between two visits the light must have occupied every intervening
// place. Each thread connects two visits by this same light.
export function paint(ctx, score, frame) {
  const open = opening(frame), row = score.places[frame];
  ctx.fillStyle = "rgb(6,7,12)";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.globalCompositeOperation = "lighter";
  for (const { offset, m } of score.sections) {
    const trail = ages.map(age => Math.round(age * m / N));
    for (let id = offset; id < offset + m; id++) {
      const x = left + row[id], y = centre + open * score.height[id];
      ctx.fillStyle = inks[id];
      ctx.globalAlpha = 0.14 * (1 - open) + 0.15;
      ctx.fillRect(x - 0.5, centre - 1.2, 1, 2.4);
      ctx.globalAlpha = 0.058 * (1 - open);
      ctx.fillRect(x - 0.5, centre - 3, 1, 6);
      if (open) {
        let end = x;
        for (let j = 1; j < trail.length; j++) {
          if (trail[j] === trail[j - 1]) continue;
          const start = left + score.places[Math.max(0, frame - trail[j])][id];
          const width = Math.abs(end - start);
          if (width) {
            const fade = (1 - ages[j - 1] / 120) ** 2;
            ctx.globalAlpha = 0.92 * open * fade;
            ctx.fillRect(Math.min(start, end), y - 0.32, width, 0.64);
            ctx.globalAlpha = 0.062 * open * fade;
            ctx.fillRect(Math.min(start, end), y - 1.4, width, 2.8);
          }
          end = start;
        }
      }
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 13);
      glow.addColorStop(0, inks[id]);
      glow.addColorStop(0.26, halos[id]);
      glow.addColorStop(1, "transparent");
      ctx.fillStyle = glow;
      ctx.globalAlpha = 0.028 + 0.53 * open;
      ctx.fillRect(x - 13, y - 13, 26, 26);
      ctx.fillStyle = inks[id];
      ctx.globalAlpha = 0.60 + 0.17 * open;
      ctx.beginPath();
      ctx.arc(x, y, 0.56 + 0.78 * open, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}
