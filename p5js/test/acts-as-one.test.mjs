import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { corner, lottery, swaps, tableau } from "../artworks/acts-as-one/network.js";
import { ACT, FPS, FRAMES, N, PARTS, SIZE, exchange, history, opening } from "../artworks/acts-as-one/score.js";
import { paint } from "../artworks/acts-as-one/loom.js";
import { buildPostBody, weightedCharacterCount } from "../lib/post-text.mjs";
import { loadCatalog } from "../lib/catalog.mjs";

const range = n => Array.from({ length: n }, (_, i) => i);
const divided = history(PARTS), united = history([N]);

// 2520 is divisible by 1 through 10. Starting cell and successive
// hook choices take fewer than five draws on either staircase.
const unit = 2520n ** 5n;
function cornerMasses(n, cells) {
  const rows = range(n).fill(0), cols = rows.slice(), masses = new Map();
  for (const c of cells) {
    rows[Math.floor(c / n)]++;
    cols[c % n]++;
  }
  function walk(cell, choices, weight) {
    let k = 0, fork;
    const dest = corner(cell, rows, cols, size => {
      if (k === choices.length) fork = size;
      return choices[k++] ?? 0;
    });
    if (fork) {
      assert.equal(weight % BigInt(fork), 0n);
      for (let i = 0; i < fork; i++) walk(cell, [...choices, i], weight / BigInt(fork));
    } else {
      assert.ok(cells.includes(dest) && !cells.includes(dest + n) && !cells.includes(dest + 1));
      masses.set(dest, (masses.get(dest) ?? 0n) + weight);
    }
  }
  for (const cell of cells) walk(cell, [], unit / BigInt(cells.length));
  assert.equal([...masses.values()].reduce((a, b) => a + b), unit);
  return masses;
}

function reverseOnce(word, n) {
  const row = range(n);
  assert.equal(word.length, n * (n - 1) / 2);
  for (const i of word) {
    assert.ok(row[i] < row[i + 1]);
    [row[i], row[i + 1]] = [row[i + 1], row[i]];
  }
  assert.deepEqual(row, range(n).reverse());
}

for (const [n, count] of [[4, 16], [5, 768]]) {
  test(`order ${n}: all ${count} tableaux have equal rational mass and distinct reduced words`, () => {
    const words = new Set(), shapes = new Map();
    const cells = range(n * n).filter(c => Math.floor(c / n) + c % n < n - 1);
    const denominator = unit ** BigInt(cells.length);
    function enumerate(live, choices, order, mass) {
      if (!live.length) {
        assert.equal(mass * BigInt(count), denominator);
        // Replay direct hits on these corners through the production sampler.
        let i = 0;
        const actual = tableau(n, size => {
          assert.equal(size, cells.length - i);
          return choices[i++];
        });
        assert.deepEqual([...actual], order);
        const word = swaps(n, actual);
        reverseOnce(word, n);
        assert.ok(!words.has(word.join()));
        words.add(word.join());
        return;
      }
      const shape = live.toSorted((a, b) => a - b).join();
      if (!shapes.has(shape)) shapes.set(shape, cornerMasses(n, live));
      for (const [cell, weight] of shapes.get(shape)) {
        const index = live.indexOf(cell), next = live.slice();
        next[index] = next.at(-1);
        next.pop();
        enumerate(next, [...choices, index], [cell, ...order], mass * weight);
      }
    }
    enumerate(cells, [], [], 1n);
    assert.equal(words.size, count);
  });
}

function checkCuts(score, cuts) {
  const used = new Set();
  for (const { m, offset, word } of score.sections) {
    for (let k = 0; k < N * (m - 1); k++) used.add(offset + exchange(word, m, k) + 1);
  }
  assert.deepEqual(range(N).slice(1).filter(i => !used.has(i)), cuts);
}

test("four cuts survive every exchange, and joining just the last two sections is detected", () => {
  const cuts = [60, 180, 380, 500];
  checkCuts(divided, cuts);
  checkCuts(united, []);
  const joined = history([60, 120, 200, 220]);
  checkCuts(joined, cuts.slice(0, -1));
  assert.throws(() => checkCuts(joined, cuts), assert.AssertionError);
});

test("replay all exchanges, checking each pair, every frame, the heights and both totals", () => {
  assert.deepEqual([N, ACT, FPS, FRAMES, SIZE], [600, 360, 30, 720, 680]);
  assert.deepEqual(PARTS, [60, 120, 200, 120, 100]);
  for (const [score, total] of [[divided, 357000], [united, 359400]]) {
    let count = 0;
    for (const { m, offset, word } of score.sections) {
      assert.equal(N % m, 0);
      assert.equal(word.length, m * (m - 1) / 2);
      const row = range(m), reach = row.map(i => Math.abs(2 * i + 1 - m));
      const seen = new Uint8Array(m * m);
      let k = 0;
      for (let f = 0; f <= ACT; f++) {
        while ((k + 1) * ACT <= f * N * (m - 1)) {
          const i = exchange(word, m, k);
          assert.ok(Number.isInteger(i) && i >= 0 && i + 1 < m);
          // Two identical reversals also return everyone home. Check the
          // reflection against the first half independently of that endpoint.
          const site = word[k % word.length];
          if (k % (2 * word.length) < word.length) assert.equal(i, site);
          else assert.equal((i + 1) + (site + 1), m);
          const a = row[i], b = row[i + 1];
          const pair = m * Math.min(a, b) + Math.max(a, b);
          assert.equal(seen[pair]++, Math.floor(k / word.length));
          row[i] = b;
          row[i + 1] = a;
          for (const j of [i, i + 1]) reach[row[j]] = Math.max(reach[row[j]], Math.abs(2 * j + 1 - m));
          k++;
          if (k % word.length === 0) {
            assert.deepEqual(row, k % (2 * word.length) ? range(m).reverse() : range(m));
          }
        }
        for (let j = 0; j < m; j++) assert.equal(score.places[f][offset + row[j]], offset + j);
      }
      assert.equal(k, 2 * word.length * (N / m));
      count += k;
      const heights = [...score.height.slice(offset, offset + m)];
      const ranked = range(m).sort((a, b) => Math.abs(heights[a]) - Math.abs(heights[b]) || heights[b] - heights[a]);
      ranked.forEach((id, rank) => {
        if (rank) assert.ok(reach[id] <= reach[ranked[rank - 1]]);
        assert.equal(2 * heights[id], rank % 2 ? -rank : rank + 1);
      });
    }
    assert.equal(count, total);
    assert.equal(count, N * (N - score.sections.length));
    for (const frame of score.places) assert.equal(new Set(frame).size, N);
  }
  assert.deepEqual([...united.places[ACT / 2]], range(N).reverse());
});

// Independent exponential clocks have the same chance of ringing next.
// Ignore rings at pairs which have already crossed.
function comparisonWord(n, clocks) {
  const at = Array.from({ length: n }, (_, i) => i);
  const word = [], draw = lottery(37);
  for (let end = n - 1; end > 0; end--) {
    for (let j = 0; j < end; j++) {
      let i = j;
      if (clocks) {
        do { i = draw(n - 1); } while (at[i] > at[i + 1]);
      }
      [at[i], at[i + 1]] = [at[i + 1], at[i]];
      word.push(i);
    }
  }
  return word;
}

// Project each path on the sine and cosine at one turn per period.
// Their mean squares on this grid are 1/2 and their inner product is zero.
function residual(word, n) {
  const at = Array.from({ length: n }, (_, i) => i);
  const sine = new Float64Array(n), cosine = new Float64Array(n);
  let squares = 0, k = 0;
  for (let f = 0; f < 360; f++) {
    while (k < Math.floor(f * 2 * word.length / 360)) {
      const i = exchange(word, n, k++);
      [at[i], at[i + 1]] = [at[i + 1], at[i]];
    }
    const angle = 2 * Math.PI * f / 360;
    for (let i = 0; i < n; i++) {
      const x = (2 * i + 1 - n) / n;
      squares += x * x;
      sine[at[i]] += x * Math.sin(angle);
      cosine[at[i]] += x * Math.cos(angle);
    }
  }
  for (let i = 0; i < n; i++) squares -= (sine[i] ** 2 + cosine[i] ** 2) / 180;
  return Math.sqrt(squares / (n * 360));
}

test("the same reversal under two other orders loses the close sinusoidal fit", () => {
  const words = [united.sections[0].word, comparisonWord(N, true), comparisonWord(N, false)];
  for (const word of words) reverseOnce(word, N);
  const errors = words.map(word => residual(word, N));
  assert.ok(errors[0] < errors[1] && errors[1] < errors[2]);
  assert.deepEqual(errors.map(e => e.toFixed(4)), ["0.0154", "0.0604", "0.2505"]);
});

test("the line stays flat for 31 frames at both joins and opens and closes over 64 frames", () => {
  const aperture = range(FRAMES).map(f => opening(f % ACT));
  for (const join of [0, ACT]) {
    const at = delta => aperture[(join + delta + FRAMES) % FRAMES];
    const flat = range(ACT).map(i => i - ACT / 2).filter(i => at(i) === 0);
    assert.deepEqual(flat, range(31).map(i => i - 15));
    for (let step = 1; step <= 64; step++) {
      assert.ok(at(15 + step) > at(14 + step));
      assert.equal(at(-15 - step), at(15 + step));
    }
    assert.equal(at(79), 1);
    assert.equal(aperture.slice(join, join + ACT).filter(x => x === 1).length, 203);
  }
});

test("the recording canvas sees occupied places, fixed colours and threads confined to past visits", () => {
  const colours = range(N).map(id => {
    const t = 2 * Math.min(id, N - 1 - id) / (N - 1);
    const edge = id < N / 2 ? [104, 144, 204] : [252, 204, 116];
    return "rgb(" + [248, 250, 255].map((c, i) => Math.round(edge[i] + t * t * (c - edge[i]))) + ")";
  });
  let lights = 0, threads = 0;
  for (const score of [divided, united]) {
    const low = range(N), high = range(N);
    for (let f = 0; f < ACT; f++) {
      let id = 0;
      const x = () => 40.5 + score.places[f][id];
      const y = () => 340 + score.height[id] * opening(f);
      const ctx = {
        beginPath() {},
        createRadialGradient(cx, cy) {
          assert.equal(cx, x());
          assert.equal(cy, y());
          return { addColorStop(u, colour) { if (!u) assert.equal(colour, colours[id]); } };
        },
        fillRect(a, b, w, h) {
          if (h !== 0.64) return;
          assert.equal(this.fillStyle, colours[id]);
          assert.equal(b, y() - 0.32);
          assert.ok(a >= 40.5 + low[id] && a + w <= 40.5 + high[id]);
          assert.ok(Number.isInteger(w) && Number.isInteger(a - 0.5));
          threads++;
        },
        arc(cx, cy, radius) {
          assert.ok(radius > 0 && this.globalAlpha > 0);
          assert.equal(cx, x());
          assert.equal(cy, y());
        },
        fill() {
          assert.equal(this.fillStyle, colours[id]);
          id++;
          lights++;
        }
      };
      for (let i = 0; i < N; i++) {
        const place = score.places[f][i];
        low[i] = Math.min(low[i], place);
        high[i] = Math.max(high[i], place);
      }
      paint(ctx, score, f);
      assert.equal(id, N);
    }
  }
  assert.equal(lights, FRAMES * N);
  assert.ok(threads > lights);
  assert.equal(opening(0), 0);
  assert.equal(opening(ACT - 1), 0);
  assert.equal(opening(ACT / 2), 1);
});

test("the shortened sentence travels with the same film in the catalogue and the post", async () => {
  const { manifest, quoteCatalog } = await loadCatalog();
  const art = manifest.artworks.find(a => a.id === "acts-as-one");
  assert.equal(art.title, "Acts as One");
  assert.equal(art.render.durationSeconds * manifest.defaults.fps, FRAMES);
  assert.deepEqual(art.quoteIds, ["hayek-fields-of-vision"]);
  const q = quoteCatalog.quotes.find(q => q.id === art.quoteIds[0]);
  assert.deepEqual([q.author, q.source, q.year], ["F. A. Hayek", "The Use of Knowledge in Society", 1945]);
  assert.match(q.text, /fields of vision sufficiently overlap…$/u);
  assert.equal(weightedCharacterCount(buildPostBody(art, q, manifest.defaults.interactiveBaseUrl)), 249);
  const notes = (await readFile(new URL("../README.md", import.meta.url), "utf8")).split("## Acts as One\n")[1];
  for (const error of ["0.0154", "0.0604", "0.2505"]) assert.ok(notes.includes(error));
});
