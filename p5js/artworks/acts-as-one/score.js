import { lottery, swaps, tableau } from "./network.js";

export const N = 600, PARTS = [60, 120, 200, 120, 100];
export const SIZE = 680, FPS = 30, FRAMES = 720, ACT = FRAMES / 2;
const range = n => Uint16Array.from({ length: n }, (_, i) => i);

// Each half-turn reverses the order. Reflecting the places on the
// return journey makes each light trace the other half of its path.
export function exchange(word, m, k) {
  const i = word[k % word.length];
  return Math.floor(k / word.length) % 2 ? m - 2 - i : i;
}

export function history(parts) {
  const draw = lottery(37), tie = lottery(73);
  const places = Array.from({ length: ACT + 1 }, () => new Uint16Array(N));
  const height = new Float64Array(N);
  const sections = [];
  let offset = 0;
  for (const m of parts) {
    const word = swaps(m, tableau(m, draw));
    const at = range(m), reach = new Uint16Array(m);
    const total = N * (m - 1);
    let k = 0;
    for (let frame = 0; frame <= ACT; frame++) {
      const until = Math.floor(frame * total / ACT);
      while (k < until) {
        const i = exchange(word, m, k++);
        const a = at[i], b = at[i + 1];
        at[i] = b;
        at[i + 1] = a;
        // Measure every visit, including those between frames, in half places.
        reach[a] = Math.max(reach[a], Math.abs(2 * (i + 1) - (m - 1)));
        reach[b] = Math.max(reach[b], Math.abs(2 * i - (m - 1)));
      }
      for (let i = 0; i < m; i++) places[frame][offset + at[i]] = offset + i;
    }
    // A stable sort after a separate shuffle breaks ties without lining
    // up the starting colours of all the lights which reached the rim.
    const ranked = range(m);
    for (let i = m - 1; i > 0; i--) {
      const j = tie(i + 1);
      [ranked[i], ranked[j]] = [ranked[j], ranked[i]];
    }
    ranked.sort((a, b) => reach[b] - reach[a]);
    ranked.forEach((id, rank) => {
      height[offset + id] = (rank % 2 ? -1 : 1) * (Math.floor(rank / 2) + 0.5);
    });
    sections.push({ m, offset, word });
    offset += m;
  }
  return { places, height, sections };
}

export function opening(frame) {
  // Hold the line for fifteen frames on either side of each meeting.
  const t = Math.max(0, Math.min(1, (Math.min(frame, ACT - frame) - 15) / 64));
  return t * t * (3 - 2 * t);
}
