import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { startStaticServer, THUMBNAIL_HINT_SCALE } from "../lib/render.mjs";
import { SITE_DIRECTORY } from "../lib/site.mjs";
import selection from "../landing/selection.json" with { type: "json" };
import manifest from "../manifest.json" with { type: "json" };

async function checkGalleryEntry(browser, baseUrl, width, height) {
  const mobile = width === 390;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
  const gallery = baseUrl + "/";
  const exhibition = gallery + selection.path + "/";
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    // The test server serves files. Pages also serves index.html at each directory URL.
    for (const url of [gallery, exhibition]) {
      await page.route(url, route => route.continue({ url: url + "index.html" }));
    }
    await page.goto(gallery);
    const entry = page.getByRole("link", { name: "Enter the exhibition", exact: true });
    assert.ok(await entry.isVisible(), "The exhibition link is hidden");
    const image = page.locator(".card:first-child.is-revealed .card__image");
    await image.evaluate(async img => {
      await img.decode();
      await Promise.all(img.getAnimations().map(animation => animation.finished));
    });
    const box = await entry.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, "Small exhibition link");
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height,
      "Exhibition link outside the first screen");
    const first = await image.boundingBox();
    assert.ok(first && first.y < height && first.y + first.height > 0 && first.x < width && first.x + first.width > 0,
      "First artwork outside the first screen");

    const follow = link => mobile ? link.tap() : link.click();
    await follow(entry);
    await page.waitForURL(exhibition);
    await page.locator(".roll-stage").waitFor();
    await follow(page.getByRole("link", { name: "Visit the live gallery" }));
    await page.waitForURL(gallery);
    await entry.waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

function exposedPoint(card) {
  return card.evaluate(el => {
    const r = el.getBoundingClientRect();
    for (let y = r.top + 2; y < r.bottom; y += 4) {
      for (let x = r.left + 2; x < r.right; x += 4) {
        if (el.contains(document.elementFromPoint(x, y))) return {x, y};
      }
    }
  });
}

async function checkCoverTimes(browser, url) {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await page.goto(url);
    const ids = [selection.representatives.all, ...selection.selections.flat(), selection.liveArtwork];
    const field = page.locator(".roll-stage");
    for (const id of ids) {
      if (id === selection.liveArtwork) await page.click("#try-star");
      else await field.locator('[data-work="' + id + '"] > button').evaluate(button => button.click());
      assert.equal(await field.getAttribute("data-front"), id);
      await page.waitForFunction(() => document.querySelector("#film-ready").textContent === "Ready");
      const seconds = Math.floor(manifest.artworks.find(work => work.id === id).render.durationSeconds);
      const duration = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
      for (const selector of [".time-ring", ".film-time", ".film-ready"]) {
        assert.ok(await page.locator("#film-controls " + selector).isVisible(), id + " " + selector);
      }
      assert.equal(await page.locator("#film-time").innerText(), "0:00 / " + duration, id);
      assert.equal(await page.locator("#film-controls .time-ring").evaluate(
        ring => ring.style.getPropertyValue("--played")), "0%", id);
    }
  } finally {
    await page.close();
  }
}

async function checkCover(page, width) {
  const field = page.locator(".roll-stage");
  const expected = [selection.representatives.all, ...selection.selections.flat()];
  assert.deepEqual(await field.locator(".roll-card").evaluateAll(cards => cards.map(c => c.dataset.work)), expected);
  assert.equal(await page.getByRole("button", { name: "Auto advance" }).count(), 0);
  const next = page.getByRole("button", { name: "Next artwork" });
  const previous = page.getByRole("button", { name: "Previous artwork" });
  const front = () => field.getAttribute("data-front");
  const settled = id => page.waitForFunction(id => {
    const ring = document.querySelector(".roll-stage");
    return ring.dataset.front === id && ring.dataset.moving === "false";
  }, id);

  // The blank corner of the stage is outside the artwork.
  await page.waitForFunction(() => document.querySelector(".roll-stage").dataset.moving === "true");
  const box = await field.boundingBox();
  await page.mouse.move(box.x + 2, box.y + 2);
  await settled(expected[1]);
  const card = field.locator(".roll-card").first();
  const point = await exposedPoint(card);
  assert.ok(point, "The previous card needs a selectable area");
  const filter = () => card.evaluate(el => getComputedStyle(el).filter);
  const shaded = await filter();
  assert.notEqual(shaded, "brightness(1)");
  await page.mouse.move(point.x, point.y);
  assert.equal(await filter(), "brightness(1)");
  await page.mouse.click(point.x, point.y);
  await settled(expected[0]);
  assert.equal(await card.evaluate(el => [el, ...el.querySelectorAll("*")]
    .every(node => getComputedStyle(node).outlineStyle === "none")), true);
  await page.mouse.move(1, 1);

  // The arrows remain in place as the artwork and its film are exchanged.
  await page.locator("#explore-btn").focus();
  await page.keyboard.press("Tab");
  assert.ok(await previous.evaluate(el => el === document.activeElement));
  await page.keyboard.press("ArrowLeft");
  await settled(expected.at(-1));
  await page.keyboard.press("Tab");
  assert.ok(await next.evaluate(el => el === document.activeElement));
  await page.waitForTimeout(4700);
  assert.equal(await front(), expected.at(-1));
  assert.equal(await field.getAttribute("data-moving"), "false");
  await page.keyboard.press("ArrowRight");
  await settled(expected[0]);
  assert.ok(await next.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle !== "none"));
  await settled(expected[1]);
  assert.ok(await next.evaluate(el => el === document.activeElement));
  await page.keyboard.press("Tab");

  // Let the previous work run long enough to detect a carried-over dwell.
  await page.waitForFunction(() => !document.querySelector("#film-time").textContent.startsWith("0:00 / "));
  await previous.hover();
  // Tab can leave the page scrolling. Wait for the page and arrow to settle.
  const arrow = await previous.evaluateHandle(button => ({ button, still: 0 }));
  await page.waitForFunction(state => {
    const { x, y } = state.button.getBoundingClientRect();
    const position = [scrollX, scrollY, x, y].join();
    state.still = state.position === position ? state.still + 1 : 0;
    state.position = position;
    return state.still >= 2;
  }, arrow);
  await arrow.dispose();
  const timing = await previous.evaluateHandle(button => {
    const ring = document.querySelector(".roll-stage");
    const result = { left: false };
    button.addEventListener("pointerdown", () => {
      button.addEventListener("pointerleave", () => { result.left = true; }, { once: true });
    }, { once: true });
    ring.addEventListener("film-playing", ({ target: film }) => {
      const start = film.currentTime;
      // Sample before the ring checks the clock. Turning unloads the film.
      function sample() {
        if (ring.dataset.moving === "true") {
          result.turned = true;
          return;
        }
        result.played = film.currentTime - start;
        if (result.played > 6) result.turned = false;
        else requestAnimationFrame(sample);
      }
      sample();
    }, { once: true });
    return result;
  });
  await previous.click();
  await settled(expected[0]);
  assert.ok(!await timing.evaluate(t => t.left) && await previous.evaluate(el => el.matches(":hover")),
    "Pointer left the previous arrow during the manual turn");
  await previous.hover({ position: { x: 15, y: 18 } });
  await page.waitForFunction(t => t.left || t.turned !== undefined, timing);
  const { left, turned, played } = await timing.jsonValue();
  await timing.dispose();
  assert.ok(!left, "Pointer left the previous arrow before the automatic turn");
  assert.ok(turned, "No turn after " + played + " s of playback with the pointer on the arrow");
  assert.ok(played >= 4.4, "Turn after using the arrow took " + played + " s of playback");
  await settled(expected[1]);
  assert.ok(await previous.evaluate(el => el.matches(":hover")));
  await page.mouse.move(1, 1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  const viewport = page.viewportSize();
  for (const height of width === 1280 ? [650, 720, 800] : [664, 800]) {
    await page.setViewportSize({width, height});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const rows = await field.evaluate(ring => {
      const cards = [...ring.querySelectorAll(".roll-card")];
      const next = document.querySelector('[aria-label="Next artwork"]');
      return cards.map(() => {
        const front = ring.querySelector('[aria-pressed="true"]').parentElement;
        for (const card of cards) {
          const button = card.querySelector(":scope > button");
          if (getComputedStyle(button).cursor !== (card === front ? "default" : "pointer")) {
            throw new Error("Incorrect cursor on " + card.dataset.work);
          }
        }
        const toggle = document.querySelector("#film-switch");
        if (!toggle.checkVisibility() || toggle.disabled || toggle.textContent.trim() !== "Paused") {
          throw new Error("Missing paused cover switch for " + front.dataset.work);
        }
        if (document.querySelector("video:not([hidden])")?.paused === false) {
          throw new Error("Film playing after a paused selection");
        }
        const r = front.getBoundingClientRect();
        const nav = document.querySelector(".roll-nav").getBoundingClientRect();
        const top = document.querySelector("#work-title").getBoundingClientRect().top;
        const visible = cards.every(c => {
          const b = c.getBoundingClientRect();
          return b.left >= 0 && b.right <= innerWidth;
        });
        const row = [r.width, r.bottom + scrollY, nav.bottom + scrollY, top + scrollY, visible, ring.dataset.moving];
        next.click();
        return row;
      });
    });
    for (const [cardWidth, bottom, controls, title, visible, moving] of rows) {
      assert.ok(bottom <= height && controls <= height && visible, JSON.stringify({width,height,cardWidth,bottom,controls,visible}));
      assert.equal(title, rows[0][3]);
      assert.equal(moving, "false");
      if (width === 390 || height === 800) assert.equal(Math.round(cardWidth), width === 390 ? 240 : 422);
    }
  }
  await page.setViewportSize(viewport);
  const previousFront = await front();
  for (const [id, title] of [["pulse-button", "Temple Bell"], ["turn-it-and-turn-it", "Turn It and Turn It"]]) {
    for (const input of ["click", "Enter", "Space"]) {
      await field.locator('[data-work="' + id + '"] > button').evaluate(button => button.click());
      const activate = field.getByRole("button", {name: "Activate " + title, exact: true});
      assert.equal(await field.locator("iframe").count(), 0);
      if (input === "click") await activate.click();
      else {
        await activate.focus();
        await page.keyboard.press(input);
      }
      await page.waitForFunction(id => {
        const state = document.querySelector(".roll-stage iframe")?.contentWindow.__ARTWORK_STATE__;
        return id === "pulse-button" ? state?.ringCount > 0 : state?.atRest === false;
      }, id);
      assert.equal(await page.locator("#film-switch").getAttribute("aria-checked"), "false");
      await next.click();
    }
  }
  await field.locator('[data-work="' + previousFront + '"] > button').evaluate(button => button.click());
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

async function checkInteractiveWorks(page) {
  const field = page.locator(".roll-stage");
  const toggle = page.locator("#film-switch");
  if (await toggle.getAttribute("aria-checked") === "true") await toggle.click();
  for (const id of ["if-it-is-hidden", "pulse-button", "turn-it-and-turn-it"]) {
    await field.locator('[data-work="' + id + '"] > button').evaluate(button => button.click());
    const frame = page.frameLocator(".roll-stage iframe");
    await frame.locator("canvas").waitFor();
    const child = await (await field.locator("iframe").elementHandle()).contentFrame();
    const canvas = frame.locator("canvas");
    if (id === "if-it-is-hidden") {
      await child.waitForFunction(() => window.__ARTWORK_READY__);
      const paused = await child.evaluate(() => window.__ARTWORK_STATE__.frameIndex);
      await page.waitForTimeout(300);
      assert.equal(await child.evaluate(() => window.__ARTWORK_STATE__.frameIndex), paused);
      await toggle.click();
      await page.waitForFunction(() => !document.querySelector("#film-time").textContent.startsWith("0:00 / "));
      await canvas.hover();
      await page.mouse.down();
      await child.waitForFunction(() => window.__ARTWORK_STATE__.held);
      const stopped = await child.evaluate(() => window.__ARTWORK_STATE__.frameIndex);
      const clock = page.locator("#film-controls .time-ring");
      const progress = () => clock.evaluate(el => el.style.getPropertyValue("--played"));
      const frozen = await progress();
      assert.ok(parseFloat(frozen) > 0);
      await page.waitForTimeout(4700);
      assert.equal(await progress(), frozen);
      assert.equal(await child.evaluate(() => window.__ARTWORK_STATE__.frameIndex), stopped);
      await page.mouse.up();
      await child.waitForFunction(n => window.__ARTWORK_STATE__.frameIndex !== n, stopped);
      await page.waitForTimeout(3500);
      assert.equal(await field.getAttribute("data-front"), id);
      assert.equal(await field.getAttribute("data-moving"), "false");
      assert.ok(parseFloat(await progress()) > parseFloat(frozen));
      const release = await page.evaluate(() => performance.now());
      await page.mouse.move(1, 1);
      await page.waitForFunction(() => document.querySelector(".roll-stage").dataset.moving === "true",
        undefined, { timeout: 6000 });
      const delay = await page.evaluate(() => performance.now()) - release;
      assert.ok(delay >= 4400, "Turn after leaving the work took " + delay + " ms");
      await page.waitForFunction(() => document.querySelector(".roll-stage").dataset.moving === "false");
      await toggle.click();
      await field.locator('[data-work="' + id + '"] > button').evaluate(button => button.click());
      await frame.locator("canvas").waitFor();
    } else {
      await toggle.click();
      await canvas.hover();
      if (id === "pulse-button") {
        await child.waitForFunction(() => window.__ARTWORK_STATE__.ringCount === 1);
        await canvas.click();
        await child.waitForFunction(() => window.__ARTWORK_STATE__.ringCount >= 2);
      } else {
        await child.waitForFunction(() => window.__ARTWORK_STATE__.turningSeconds > 1);
        await canvas.click();
        await child.waitForFunction(() => window.__ARTWORK_STATE__.turningSeconds < .5);
        await child.waitForFunction(() => window.__ARTWORK_STATE__.turningSeconds >= .5);
      }
      await toggle.click();
    }
    const start = await field.evaluate(element => {
      const poster = element.querySelector('[aria-pressed="true"]').parentElement.querySelector("img");
      document.querySelector('[aria-label="Next artwork"]').click();
      return [element.dataset.moving, element.querySelectorAll("iframe, video").length,
        getComputedStyle(element.querySelector(".hero-work-well")).visibility, poster.currentSrc, poster.naturalWidth, document.querySelector("#try-star").disabled];
    });
    assert.deepEqual(start.slice(0, 3), ["true", 0, "hidden"]);
    assert.equal(start[5], true);
    assert.ok(start[3].endsWith("/" + id + ".jpg") && start[4] > 0);
    await page.waitForFunction(() => document.querySelector(".roll-stage").dataset.moving === "false");
  }
}

async function checkCoverLegendSizes(page, url) {
  const reference = await page.context().browser().newPage();
  function relativePlate() {
    const box = window.__KEY_HINT_BOUNDS__;
    return [box.left, box.top, box.width, box.height].map(value => value / box.canvas.width);
  }
  try {
    for (const id of ["turn-it-and-turn-it", "if-it-is-hidden", "pulse-button", "troubling-of-a-star"]) {
      const source = new URL("../p5js/artworks/" + id + "/index.html", url);
      source.search = new URLSearchParams({capture: "1", hint: "1", hintScale: THUMBNAIL_HINT_SCALE});
      await reference.goto(source.href);
      await reference.waitForFunction(() => window.__KEY_HINT_BOUNDS__);
      const expected = await reference.evaluate(relativePlate);
      if (id === "troubling-of-a-star") await page.locator("#try-star").click();
      else await page.locator('.roll-card[data-work="' + id + '"] > button').evaluate(b => b.click());
      const surface = page.locator(".roll-stage .art-surface");
      await page.waitForFunction(id => {
        const frame = document.querySelector(".roll-stage iframe");
        return frame && document.querySelector(".roll-stage").dataset.front === id
          && frame.contentWindow.__KEY_HINT_BOUNDS__;
      }, id);
      const frame = await (await surface.locator("iframe").elementHandle()).contentFrame();
      if (id === "turn-it-and-turn-it") {
        // The dense canvas must measure the legend at the thumbnail's font size.
        const layout = () => {
          const { canvas, size, width, face } = window.__KEY_HINT_BOUNDS__;
          return { canvas, size, width, face };
        };
        assert.deepEqual(await frame.evaluate(layout), await reference.evaluate(layout));
      }
      const actual = await frame.evaluate(relativePlate);
      const { width } = await surface.boundingBox();
      assert.ok(expected.every((value, i) => Math.abs(value - actual[i]) * width <= 2),
        id + ": the front legend must match its thumbnail within two CSS pixels");
    }
  } finally {
    await reference.close();
  }
}

async function checkTurnLegend(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  try {
    await page.goto(url);
    await page.locator("#film-switch").click();
    await page.locator('.roll-card[data-work="turn-it-and-turn-it"] > button').evaluate(button => button.click());
    const surface = page.locator(".roll-stage .art-surface");
    await page.waitForFunction(() => document.querySelector(".roll-stage iframe")?.contentWindow.__ARTWORK_READY__);
    const { poster, live, width } = await surface.evaluate(element => {
      // Only the legend plate is paler than the paper and the three ring inks.
      function plate(image, pixels) {
        const canvas = document.createElement("canvas");
        canvas.width = pixels;
        canvas.height = pixels;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0, pixels, pixels);
        const { data } = ctx.getImageData(0, 0, pixels, pixels);
        let left = pixels, top = pixels, right = -1, bottom = -1;
        for (let y = 0; y < pixels; y++) {
          for (let x = 0; x < pixels; x++) {
            const i = 4 * (y * pixels + x);
            if (data[i] < 246 || data[i + 1] < 246 || data[i + 2] < 238) continue;
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y);
          }
        }
        if (right < left) throw new Error("Missing legend plate");
        const scale = element.getBoundingClientRect().width / pixels;
        return [left, top, right - left + 1, bottom - top + 1].map(n => n * scale);
      }
      const image = element.querySelector("img");
      const canvas = element.querySelector("iframe").contentDocument.querySelector("canvas");
      return { poster: plate(image, image.naturalWidth), live: plate(canvas, canvas.width), width: canvas.width };
    });
    assert.ok(width >= 1360, "The front artwork must retain its high-density canvas");
    for (const [i, dimension] of ["left", "top", "width", "height"].entries()) {
      assert.ok(Math.abs(poster[i] - live[i]) <= 2,
        `Turn legend ${dimension}: poster ${poster[i].toFixed(2)}, live ${live[i].toFixed(2)} CSS px`);
    }
    await checkCoverLegendSizes(page, url);
  } finally {
    await page.close();
  }
}

async function checkPreload(browser, url) {
  const page = await browser.newPage();
  try {
    // The next film buffers off the page. Keep a reference to check its clock
    // and confirm the same element reaches the front.
    await page.addInitScript(() => {
      if (window !== top) return;
      const create = document.createElement.bind(document);
      window.films = [];
      document.createElement = (...args) => {
        const element = create(...args);
        if (element instanceof HTMLVideoElement) {
          // Simulate a short playable prefix and a gap before the rest of the film.
          if (!window.films.length) Object.defineProperty(element, "buffered", {
            configurable: true,
            get: () => ({
              length: 2,
              start: i => i ? element.currentTime + 2 : 0,
              end: i => i ? element.duration : element.currentTime + 1,
            }),
          });
          window.films.push(element);
        }
        return element;
      };
    });
    await page.goto(url);
    const next = page.getByRole("button", { name: "Next artwork" });
    await next.hover();
    await page.waitForFunction(() => document.querySelector("video")?.currentTime > 0);
    const waiting = page.locator(".roll-stage .art-surface[hidden] iframe");
    await page.evaluate(() => window.films[0].dispatchEvent(new Event("progress")));
    assert.equal(await waiting.count(), 0, "Do not compete with a film running low on data");
    await page.evaluate(() => {
      delete window.films[0].buffered;
      window.films[0].dispatchEvent(new Event("progress"));
    });
    const frame = await waiting.elementHandle();
    await page.waitForFunction(el => el.contentWindow.performance.getEntriesByType("resource")
      .some(entry => entry.name.endsWith("/if-it-is-hidden/sketch.js")), frame);
    await page.waitForFunction(el => el.contentWindow.__ARTWORK_READY__ &&
      el.contentDocument.querySelector("canvas"), frame);
    assert.equal(await page.locator(".roll-stage").getAttribute("data-front"), selection.representatives.all);
    assert.equal(await page.locator(".roll-stage").getAttribute("data-moving"), "false");
    await frame.evaluate(el => {
      window.earlyFrames = [];
      function sample() {
        if (!el.parentElement?.hidden) return;
        const state = el.contentWindow.__ARTWORK_STATE__;
        if (state) window.earlyFrames.push(state.frameIndex);
        requestAnimationFrame(sample);
      }
      sample();
    });
    await next.click();
    await page.waitForFunction(() => document.querySelector(".roll-stage iframe")?.contentWindow
      .__ARTWORK_STATE__?.frameIndex > 0);
    assert.ok(await frame.evaluate(el => el.isConnected && el.contentWindow.__ARTWORK_STATE__.frameIndex > 0));
    assert.deepEqual(await page.evaluate(() => [...new Set(window.earlyFrames)]), [0]);

    await page.getByRole("button", { name: "Previous artwork" }).hover();
    await page.waitForFunction(() => window.films[1]?.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
    assert.deepEqual(await page.evaluate(() => {
      const film = window.films[1];
      return [window.films.length, film.isConnected, film.paused, film.currentTime];
    }), [2, false, true, 0]);
    await next.click();
    await page.waitForFunction(() => document.querySelector(".roll-stage video")?.currentTime > 0);
    assert.ok(await page.evaluate(() => window.films[1] === document.querySelector(".roll-stage video")));
  } finally {
    await page.close();
  }
}

async function checkFirstTurn(browser, url, mode) {
  const page = await browser.newPage();
  const splitFilm = mode === "interrupted" || mode === "stepback";
  let release;
  const held = new Promise(resolve => { release = resolve; });
  try {
    if (mode === "denied") {
      await page.addInitScript(() => {
        HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("Blocked", "NotAllowedError"));
      });
    } else if (splitFilm) {
      // Serve a playable prefix, then hold the next range until the film runs dry.
      const film = await readFile(join(SITE_DIRECTORY, selection.path, "clips", "KanizsaSquare.mp4"));
      const split = Math.floor(film.length / 3);
      await page.route("**/KanizsaSquare.mp4", async route => {
        const start = Number(/^bytes=(\d+)-/.exec(route.request().headers().range)?.[1] ?? 0);
        if (start >= split) await held;
        const end = start < split ? split : film.length;
        await route.fulfill({
          status: 206, contentType: "video/mp4",
          headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end - 1}/${film.length}` },
          body: film.subarray(start, end),
        });
      });
    } else {
      await page.route("**/KanizsaSquare.mp4", async route => {
        if (mode === "failed") return route.abort();
        await held;
        await route.continue();
      });
    }
    await page.addInitScript(() => {
      if (window !== top) return;
      const timing = window.opening = {};
      function sample() {
        const ring = document.querySelector(".roll-stage");
        if (ring?.dataset.front) {
          timing.arrival ??= performance.now();
          if (ring.dataset.moving === "true") {
            timing.turn = performance.now();
            return;
          }
          const film = ring.querySelector("video");
          if (film?.currentTime > 0) {
            timing.started ??= performance.now();
            timing.position = film.currentTime;
          }
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const timing = await page.evaluateHandle(() => window.opening);
    if (mode === "delayed") {
      // Hold the opening film past the old deadline, then let it play normally.
      await page.waitForTimeout(4900);
      assert.equal(await timing.evaluate(t => t.turn), undefined, "Turned before playback began");
      release();
    } else if (splitFilm) {
      await page.waitForFunction(() => {
        const film = document.querySelector(".roll-stage video");
        return film?.currentTime > 0.5 && film.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
      });
      if (mode === "stepback") {
        // Reproduce WebKit's half-millisecond retreat just after a release.
        await page.locator(".roll-stage video").evaluate(film => {
          const hold = detail => film.dispatchEvent(new CustomEvent("artwork-hold", { bubbles: true, detail }));
          hold(true);
          Object.defineProperty(film, "currentTime", { configurable: true, value: film.currentTime + 0.0005 });
          hold(false);
          delete film.currentTime;
          window.opening.releasedAt = film.currentTime;
        });
        await page.waitForTimeout(4900);
        assert.equal(await timing.evaluate(t => t.turn), undefined, "Turned during a small step back");
      } else {
        await page.waitForTimeout(1200);
      }
      release();
    } else if (mode === "stalled") {
      // A visit to the artwork restarts even the limit on waiting for data.
      await page.waitForTimeout(2000);
      await page.locator(".roll-card[data-work='kanizsa-square']").hover();
      await page.locator(".work-roll").evaluate(roll => {
        roll.addEventListener("pointerleave", () => { window.opening.left = performance.now(); }, { once: true });
      });
      await page.mouse.move(1, 1);
    }
    await page.waitForFunction(t => t.turn !== undefined, timing,
      { timeout: mode === "stalled" ? 24000 : 9000 });
    const { arrival, started, turn, position, left, releasedAt = 0 } = await timing.jsonValue();
    if (splitFilm) {
      assert.ok(position - releasedAt >= 4.4, "Film time at the turn after buffering: " + (position - releasedAt));
    } else if (mode === "delayed") {
      assert.ok(turn - started >= 4400, "Time after first motion: " + (turn - started) + " ms");
    } else {
      assert.equal(started, undefined);
      const delay = turn - (mode === "stalled" ? left : arrival);
      assert.ok(delay >= (mode === "stalled" ? 14900 : 4400), mode + ": " + delay + " ms");
    }
  } finally {
    release();
    await page.close();
  }
}

async function checkPlaybackResume(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector("video")?.currentTime >= 2);
    const toggle = page.locator("#film-switch");
    await toggle.click();
    const film = page.locator(".roll-stage video");
    const pausedAt = await film.evaluate(video => video.currentTime);
    await page.waitForTimeout(4700);
    assert.equal(await film.evaluate(video => video.currentTime), pausedAt);
    assert.equal(await page.locator(".roll-stage").getAttribute("data-front"), selection.representatives.all);

    // Measure the start of the turn in the page, excluding input and polling latency.
    const delay = await toggle.evaluate(button => new Promise((resolve, reject) => {
      const ring = document.querySelector(".roll-stage");
      const timeout = setTimeout(() => reject(new Error("No turn after resuming playback")), 6000);
      const observer = new MutationObserver(() => {
        if (ring.dataset.moving !== "true") return;
        clearTimeout(timeout);
        observer.disconnect();
        resolve(performance.now() - start);
      });
      observer.observe(ring, { attributes: true, attributeFilter: ["data-moving"] });
      const start = performance.now();
      button.click();
    }));
    assert.ok(delay >= 4400, "Turn after resuming playback took " + delay + " ms");
  } finally {
    await page.close();
  }
}

async function checkFlick(browser, url) {
  const page = await browser.newPage({
    hasTouch: true, isMobile: true, reducedMotion: "reduce", viewport: { width: 390, height: 844 }
  });
  try {
    const input = await page.context().newCDPSession(page);
    const field = page.locator(".roll-stage");
    const front = () => field.getAttribute("data-front");
    // Observe the native move after the card or its frame has handled it.
    await page.addInitScript(() => {
      if (window === top) window.moves = [];
      window.addEventListener("touchmove", event => top.moves.push(event.defaultPrevented), { passive: true });
    });
    // The path gives offsets in CSS pixels and times from first contact.
    // CDP timestamps keep the pace independent of the speed of the runner.
    let clock = Date.now() / 1000;
    async function swipe(path, beforeLift) {
      const box = await field.locator('button[aria-pressed="true"]').boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.evaluate(() => { window.moves.length = 0; });
      const duration = path.at(-1)[2] + 10;
      const start = Math.max(clock, Date.now() / 1000);
      clock = start + (duration + 20) / 1000;
      const send = (type, ms, touchPoints) => input.send("Input.dispatchTouchEvent", {
        type, timestamp: start + ms / 1000, touchPoints
      });
      await send("touchStart", 0, [{ x, y }]);
      for (const [dx, dy, ms] of path) await send("touchMove", ms, [{ x: x + dx, y: y + dy }]);
      if (beforeLift) await beforeLift();
      await send("touchEnd", duration, []);
      return page.evaluate(() => new Promise(resolve => setTimeout(() => resolve(window.moves), 0)));
    }
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    const first = selection.representatives.all, second = selection.selections[0][0];
    assert.equal(await front(), first);
    const left = await swipe([[-80, 0, 110]]);
    assert.equal(await front(), second, "A left flick selects the next work");
    assert.equal(left[0], true, "The cover claims the first horizontal move");
    assert.equal(await page.locator("#film-switch").innerText(), "Paused");
    // Keep a real frame at the front with its input handlers still missing.
    const path = "**/if-it-is-hidden/sketch.js";
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const loading = page.waitForRequest(path);
    await page.route(path, async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    try {
      await page.locator("#film-switch").tap();
      await loading;
      await field.scrollIntoViewIfNeeded();
      await swipe([[-80, 0, 110]]);
      assert.equal(await front(), selection.selections[0][1], "A flick crosses a loading sketch");
    } finally {
      release();
    }
    await swipe([[80, 0, 110]]);
    assert.equal(await front(), second);
    await field.frameLocator("iframe").locator("canvas").waitFor();
    await page.waitForFunction(() => document.querySelector(".roll-stage iframe").style.opacity === "1");
    await field.scrollIntoViewIfNeeded();
    const drift = await swipe([[0, -16, 300], [0, -24, 450], [0, -30, 600]], async () => {
      const held = await field.locator("iframe").evaluate(async f => {
        // Give the browser a chance to dispatch pointercancel for a pan.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return f.contentWindow.__ARTWORK_STATE__.held;
      });
      assert.equal(held, true, "A vertical drift keeps time stopped in If It Is Hidden");
    });
    assert.equal(drift[0], false);
    const arc = await swipe([[24, -16, 40], [65, -24, 120], [106, -16, 190], [130, 0, 230]]);
    assert.equal(await front(), first, "A thumb arc over the running sketch selects the previous work");
    assert.equal(arc[0], true, "The frame claims the first horizontal move");
    await swipe([[-110, -110, 210]]);
    assert.equal(await front(), first, "Diagonal movement leaves the selection alone");
    await swipe([[-150, 0, 530]]);
    assert.equal(await front(), first, "A drag after a long press leaves the selection alone");
    await swipe([[-40, 0, 130], [-100, 0, 330], [-160, 0, 540]]);
    assert.equal(await front(), second, "A continuous 550 ms flick advances one work");
    await field.frameLocator("iframe").locator("canvas").waitFor();
    await page.waitForFunction(() => document.querySelector(".roll-stage iframe").style.opacity === "1");
    await swipe([[120, -84, 190]]);
    assert.equal(await front(), first, "A tilted right flick selects the previous work");
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    // Chromium can coalesce a one-pixel wobble. Also deliver that sample
    // explicitly during the real touch sequence, before the native pan.
    await page.evaluate(() => {
      window.addEventListener("touchstart", event => {
        const { identifier, target, clientX, clientY } = event.touches[0];
        const point = new Touch({ identifier, target, clientX: clientX + 1, clientY });
        target.dispatchEvent(new TouchEvent("touchmove", {
          bubbles: true, cancelable: true, touches: [point], changedTouches: [point]
        }));
      }, { once: true });
    });
    const vertical = await swipe([[1, 0, 10], [0, -110, 110]]);
    assert.ok(vertical.length >= 2 && vertical.every(prevented => !prevented), "A tremor leaves vertical scrolling free");
    await page.waitForFunction(() => scrollY > 0);
    assert.equal(await front(), first, "A vertical swipe scrolls the page");
  } finally {
    await page.close();
  }
}

async function checkTouch(browser, url) {
  const page = await browser.newPage({hasTouch: true, isMobile: true, viewport: {width: 390, height: 664}});
  try {
    await page.goto(url, {waitUntil: "domcontentloaded"});
    await page.waitForFunction(() => document.querySelector("video")?.currentTime > .05);
    await page.locator("#film-switch").tap();
    await page.waitForTimeout(4700);
    const field = page.locator(".roll-stage");
    assert.equal(await field.getAttribute("data-front"), selection.representatives.all);
    assert.equal(await field.getAttribute("data-moving"), "false");
    assert.ok(await page.locator("video").evaluate(v => v.paused));
    const still = "pulse-button";
    const card = field.locator('[data-work="' + still + '"]');
    await field.scrollIntoViewIfNeeded();
    const point = await exposedPoint(card);
    assert.ok(point);
    await page.touchscreen.tap(point.x, point.y);
    await page.waitForFunction(id => document.querySelector(".roll-stage").dataset.front === id
      && document.querySelector(".roll-stage").dataset.moving === "false", still);
    assert.equal(await page.locator("video").count(), 0);
    const live = page.frameLocator(".roll-stage iframe");
    const bell = live.locator("canvas");
    await bell.tap();
    const sketch = await (await page.locator(".roll-stage iframe").elementHandle()).contentFrame();
    await sketch.waitForFunction(() => window.__ARTWORK_STATE__?.bellGlow > 0);
    const toggle = page.locator("#film-switch");
    assert.equal(await toggle.innerText(), "Paused");
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    assert.equal(await page.locator(".work-roll[data-mouse]").count(), 0);
    assert.ok(await card.evaluate(el => [el, ...el.querySelectorAll("*")].every(n => getComputedStyle(n).outlineStyle === "none")));
    await page.waitForTimeout(4700);
    assert.equal(await field.getAttribute("data-front"), still);
    await toggle.tap();
    assert.equal(await toggle.innerText(), "Playing");
    // Each tap gives the bell a fresh dwell after the finger lifts.
    await field.scrollIntoViewIfNeeded();
    const box = await bell.boundingBox();
    for (let i = 0; i < 4; i++) {
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(3200);
    assert.equal(await field.getAttribute("data-front"), still);
    assert.equal(await field.getAttribute("data-moving"), "false");
    await page.waitForFunction(() => document.querySelector(".roll-stage").dataset.front === "homo-bulla"
      && document.querySelector(".roll-stage").dataset.moving === "false", undefined, {timeout: 4000});
    assert.equal(await field.getAttribute("data-front"), "homo-bulla");
    assert.equal(await field.getAttribute("data-moving"), "false");
    await page.waitForFunction(() => document.querySelector("video")?.currentTime > 0.05);
  } finally {
    await page.close();
  }
}

const server = await startStaticServer(SITE_DIRECTORY);
const browser = await chromium.launch();
try {
  await checkGalleryEntry(browser, server.baseUrl, 1440, 900);
  await checkGalleryEntry(browser, server.baseUrl, 390, 844);
  const url = server.baseUrl + "/" + selection.path + "/index.html";
  await Promise.all(["interrupted", "stepback"].map(mode => checkFirstTurn(browser, url, mode)));
  await Promise.all(["delayed", "failed", "denied", "stalled"].map(mode => checkFirstTurn(browser, url, mode)));
  await checkPreload(browser, server.baseUrl + "/" + selection.path + "/index.html");
  await checkCoverTimes(browser, server.baseUrl + "/" + selection.path + "/index.html");
  await checkPlaybackResume(browser, server.baseUrl + "/" + selection.path + "/index.html");
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const errors = [];
    const initialFilms = new Set();
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (request.url().endsWith(".mp4")) initialFilms.add(request.url());
      if (new URL(request.url()).origin !== server.baseUrl) errors.push(request.url());
    });
    await page.goto(server.baseUrl + "/" + selection.path + "/index.html");
    await page.waitForFunction(() => document.querySelector("video")?.currentTime > 0.05);
    const coverFilm = await page.locator("video").elementHandle();
    assert.equal(initialFilms.size, 1);
    assert.equal(await page.locator("#film-switch").getAttribute("aria-checked"), "true");
    await checkCover(page, width);
    await page.frameLocator(".roll-stage iframe").locator("canvas").waitFor();
    await checkInteractiveWorks(page);
    const films = await page.evaluate(() => JSON.parse(document.querySelector("#catalogue").textContent)
      .filter(work => work.clip).map(work => work.clip));
    for (const file of films) {
      const response = await page.request.get(new URL(file, page.url()).href);
      assert.equal(response.status(), 200, file);
      assert.equal((await response.body()).toString("ascii", 4, 8), "ftyp", file);
      await response.dispose();
    }
    await page.click("#try-star");
    assert.ok(await page.locator(".work-roll").isVisible());
    assert.equal(await page.locator("#work-title").textContent(), "Troubling of a Star");
    assert.equal(await page.locator("#film-switch").innerText(), "Paused");
    assert.equal(await coverFilm.evaluate(video => video.paused), true);
    const star = page.frameLocator(".live-star iframe");
    await star.locator("canvas").waitFor();
    assert.equal(await page.locator(".pull-cue").count(), 0, "Unexpected drag instruction banner");
    const guide = star.locator("#pull-guide");
    await guide.waitFor();
    assert.equal(await guide.textContent(), "Drag");
    const arrow = guide.locator("i");
    const canvas = await star.locator("canvas").boundingBox();
    const x = canvas.x + canvas.width / 2;
    const y = canvas.y + canvas.height * 230 / 680;
    const cursor = await star.locator("canvas").elementHandle();
    const child = await cursor.ownerFrame();
    await child.waitForFunction(() => document.querySelector("#pull-guide i")?.getAnimations().length === 1);
    assert.equal(await arrow.evaluate(e => e.getAnimations()[0].effect.getTiming().duration), 2000);
    const expectCursor = value => child.waitForFunction(
      expected => getComputedStyle(document.querySelector("canvas")).cursor === expected, value);
    const unit = canvas.width / 680;
    await page.mouse.move(x, y - 47 * unit);
    await expectCursor("auto");
    await page.mouse.move(x, y - 45 * unit);
    await expectCursor("grab");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + canvas.width * .12, y - canvas.height * .15, { steps: 10 });
    await guide.waitFor({state: "hidden"});
    await expectCursor("grabbing");
    await page.mouse.up();
    await page.locator("#hero-stage .star-reset").click();
    await guide.waitFor();
    const resetFrame = await (await page.locator(".live-star iframe").elementHandle()).contentFrame();
    await resetFrame.waitForFunction(() => document.querySelector("#pull-guide i")?.getAnimations().length === 1);
    await page.emulateMedia({reducedMotion: "reduce"});
    const stillGuide = page.locator(".live-star > #pull-guide");
    await stillGuide.waitFor();
    assert.equal(await stillGuide.locator("i").evaluate(e => e.getAnimations().length), 0);
    await page.emulateMedia({reducedMotion: "no-preference"});
    await page.click("#gallery-switch");
    await page.waitForSelector("#gallery-heading");
    const comparison = await page.evaluate(async () => {
      const rootUrl = new URL("../index.html", location.href);
      const root = new DOMParser().parseFromString(await (await fetch(rootUrl)).text(), "text/html");
      const gallery = [...root.querySelectorAll("li.card")].map(card => [
        card.querySelector("h2").textContent, card.querySelector(".card__quote-text").textContent,
        card.querySelector(".card__cite").textContent, new URL(card.querySelector(".card__link").getAttribute("href"), rootUrl).href,
        new URL(card.querySelector("img").getAttribute("src"), rootUrl).href
      ]);
      const page = [...document.querySelectorAll("#sheet-grid article")].map(card => [
        card.querySelector(".sheet-item-title").textContent, card.querySelector("blockquote").textContent,
        card.querySelector(".card-source").textContent, card.querySelector("a").href, card.querySelector("img").src
      ]);
      return { gallery, page };
    });
    assert.equal(comparison.page.length, 71);
    assert.deepEqual(comparison.page, comparison.gallery);
    await page.evaluate(plan => {
      const catalogue = JSON.parse(document.querySelector("#catalogue").textContent);
      const rowsAgree = container => {
        const rows = new Map();
        for (const card of container.querySelectorAll(":scope > [data-work]:not([hidden])")) {
          const photo = card.querySelector("img").getBoundingClientRect();
          const title = card.querySelector(".sheet-item-title, .thumb-caption, .grid-title").getBoundingClientRect();
          const values = [photo.height, title.y];
          const row = card.style.gridRow;
          if (rows.has(row) && rows.get(row).some((v,i) => v !== values[i])) throw Error("Unequal row " + row);
          rows.set(row, values);
        }
      };
      if (catalogue.length !== 71) throw Error("Catalogue size");
      const buttons = [...document.querySelectorAll("[data-filter]")];
      for (let index = 0; index < 2 ** buttons.length; index++) {
        const mask = index ^ (index >> 1);
        const selected = buttons.filter((_, i) => mask & 1 << i).map(b => b.dataset.filter);
        for (const b of buttons) {
          if ((b.getAttribute("aria-pressed") === "true") !== selected.includes(b.dataset.filter)) b.click();
        }
        const expected = catalogue.filter(work => selected.every(c => plan.categories[c].includes(work.id))).map(work => work.id);
        const cards = [...document.querySelectorAll("#sheet-grid > article:not([hidden])")].map(card => card.dataset.work);
        const rep = document.querySelector("#collection-feature");
        if (!rep.hidden) cards.push(rep.dataset.id);
        if (selected.length === 1 && rep.dataset.id !== plan.representatives[selected[0]]) throw Error("Incorrect representative");
        if (JSON.stringify(cards.sort()) !== JSON.stringify(expected.sort())) throw Error("Incorrect cards for mask " + mask);
        if (document.querySelector("#filter-count").textContent !== expected.length + " of 71 works") throw Error("Incorrect count");
        if (document.querySelector("#filter-empty").hidden !== Boolean(expected.length)) throw Error("Incorrect empty message");
        rowsAgree(document.querySelector("#sheet-grid"));
      }
    }, selection);
    await page.click("#filter-clear");
    await page.reload();
    await page.waitForSelector("#gallery-heading");
    assert.equal(await page.locator("#sheet-grid article:visible").count(), 71);
    await page.click("#gallery-switch");
    await page.waitForSelector("#hero-stage");
    await page.goBack();
    await page.waitForSelector("#gallery-heading");
    assert.equal(await page.locator("#gallery-switch").getAttribute("aria-checked"), "true");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(server.baseUrl + "/" + selection.path + "/index.html");
    await page.waitForFunction(() => document.querySelector("video")?.readyState >= 2);
    assert.deepEqual(await page.locator("video").evaluate(v => [v.paused, v.currentTime]), [true, 0]);
    assert.equal(await page.locator("#film-switch").getAttribute("aria-checked"), "false");
    await page.click("#film-switch");
    await page.waitForFunction(() => document.querySelector("video").currentTime > 0.05);
    assert.equal(await page.locator("#film-switch").getAttribute("aria-checked"), "true");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + " px: playback, drag, history, row alignment and 128 filter combinations passed.");
  }
  await checkTurnLegend(browser, server.baseUrl + "/" + selection.path + "/index.html");
  await checkTouch(browser, server.baseUrl + "/" + selection.path + "/index.html");
  await checkFlick(browser, url);
} finally {
  await browser.close();
  await server.close();
}
