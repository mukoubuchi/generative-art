import { discardNext, isPlaying, playbackChanges, prepareNext, prepareTurn } from "./player.js";

const tilt = (48 * Math.PI) / 180;
const dwell = 4500,
  loadLimit = 15000,
  travel = 840;
export function makeRoll({ works, guest, stage, well, gallerySwitch, reduced, choose, stopFilm }) {
  const eye = 2;
  const rise = Math.sin(tilt);
  const home = well.parentElement;
  const pane = document.createElement("div");
  pane.className = "work-roll";
  pane.hidden = true;
  pane.innerHTML =
    '<div class="roll-stage" role="group" aria-label="Artwork carousel"><div class="roll-track"></div></div><nav class="roll-nav" aria-label="Carousel controls"><button class="roll-step" type="button" aria-label="Previous artwork">←</button><output aria-label="Selection"></output><button class="roll-step" type="button" aria-label="Next artwork">→</button></nav>';
  stage.prepend(pane);
  const field = pane.querySelector(".roll-stage"),
    track = pane.querySelector(".roll-track");
  const count = works.length,
    step = (Math.PI * 2) / count;
  const counter = pane.querySelector("output");
  let lastArtworkTouch;
  let touchInput = false;
  const cards = works.map((work, index) => {
    const item = document.createElement("div");
    item.className = "roll-card";
    const photo = new Image();
    photo.src = work.src;
    photo.alt = "";
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    item.dataset.work = work.id;
    button.setAttribute("aria-label", work.title);
    button.addEventListener("click", event => {
      if (touchInput && event.detail > 0) {
        if (!animation && index === selected) {
          lastArtworkTouch = { x: event.clientX, y: event.clientY };
          return;
        }
        // A repeated tap at the old front position should not select a passing card.
        if (animation && lastArtworkTouch
          && Math.hypot(event.clientX - lastArtworkTouch.x, event.clientY - lastArtworkTouch.y) <= 12) return;
      }
      turn(index);
    });
    item.append(photo, button);
    field.append(item);
    return { item, button, photo };
  });
  const mod = (x) => ((x % count) + count) % count;
  let active = false,
    guestSlot = -1,
    selected = 0,
    phase = 0,
    animation = null,
    pointerTarget = null,
    hover = false,
    usedFocus = null,
    focus = false,
    held = false,
    inView = true;
  const touches = new Set();
  let keyboardInput = true;
  let radius = 0,
    base = 0,
    centerY = 0;
  let frozen = false;
  let timer = 0,
    raf = 0,
    lastTime = null,
    waiting = true,
    waited = 0,
    film = null,
    position = 0,
    elapsed = 0,
    timerStart = null,
    width = 0;
  function prepareFollowingWork(event) {
    if (animation || blocked()) return;
    const film = event.target instanceof HTMLVideoElement;
    if (film) {
      // Reserve a full dwell for the film in front before sharing its connection.
      const video = event.target;
      if (video.paused || !video.currentTime) return;
      const ranges = video.buffered;
      const until = Math.min(video.duration, video.currentTime + dwell / 1000);
      let buffered = false;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= video.currentTime && ranges.end(i) >= until) buffered = true;
      }
      if (!buffered) return;
    }
    const next = mod(selected + 1);
    prepareNext(works[next], cards[next].item, !film);
  }
  for (const type of ["progress", "timeupdate"]) pane.addEventListener(type, prepareFollowingWork, true);
  pane.addEventListener("sketch-playing", prepareFollowingWork);
  // Count from the first moving frame only. A failed work keeps the time
  // already spent at the front, so it still leaves on the ordinary schedule.
  function beginDwell(event) {
    if (!waiting || animation || !active) return;
    stopClock();
    waiting = false;
    if (event.type === "film-playing") film = event.target;
    if (event.type !== "artwork-failed") elapsed = 0;
    schedule();
  }
  for (const type of ["film-playing", "sketch-playing", "artwork-failed"]) {
    pane.addEventListener(type, beginDwell);
  }
  function restoreSlot() {
    if (guestSlot < 0) return;
    cards[guestSlot].photo.src = works[guestSlot].src;
    guestSlot = -1;
  }
  function blocked() {
    return count < 2 || !active || !inView || frozen || document.hidden || reduced.matches || !isPlaying();
  }
  // A looping film seeks back to the start. Keep the origin on the
  // previous lap even after the playhead has advanced on the new one.
  pane.addEventListener("seeking", event => {
    if (event.target === film && film.currentTime < position) position -= film.duration;
  }, true);
  function filmProgress(span) {
    if (film.error) return span;
    // The playhead can slip back slightly when the buffer runs dry.
    return Math.min(span, 1000 * Math.max(0, film.currentTime - position));
  }
  function checkFilm() {
    const span = performance.now() - timerStart;
    const played = filmProgress(span);
    if (elapsed + played >= dwell || waited + span - played >= loadLimit) {
      if (!blocked()) turn(selected + 1);
    } else {
      raf = requestAnimationFrame(checkFilm);
    }
  }
  function stopClock() {
    if (timerStart !== null) {
      const span = performance.now() - timerStart;
      const played = film ? filmProgress(span) : span;
      elapsed += played;
      waited += waiting ? span : span - played;
    }
    timerStart = null;
    clearTimeout(timer);
    timer = 0;
    cancelAnimationFrame(raf);
    raf = 0;
    lastTime = null;
  }
  function resetDwell() {
    elapsed = 0;
    waited = 0;
  }
  function schedule() {
    stopClock();
    // Interactions restart the full dwell. Hidden pages keep the time left.
    const interacting = hover || focus || held || touches.size > 0;
    if (interacting) resetDwell();
    if (!active || frozen || document.hidden || !inView) return;
    if (animation) {
      raf = requestAnimationFrame(tick);
    } else if (!interacting && !blocked()) {
      timerStart = performance.now();
      if (film) {
        position = film.currentTime;
        raf = requestAnimationFrame(checkFilm);
        return;
      }
      timer = setTimeout(() => {
        timerStart = null;
        if (!blocked()) turn(selected + 1);
      }, Math.max(0, waiting ? loadLimit - waited : dwell - elapsed));
    }
  }
  function draw() {
    if (!width) return;
    const geometry = works.map((work, i) => {
      const angle = (i - phase) * step,
        depth = Math.cos(angle),
        scale = eye / (eye - depth * Math.cos(tilt));
      return {
        depth,
        scale,
        x: width * 0.5 + radius * Math.sin(angle) * scale,
        y: centerY + radius * depth * rise * scale,
      };
    });
    const front = mod(Math.round(phase)),
      nearest = geometry[front].depth;
    geometry.forEach(({ depth, scale, x, y }, i) => {
      const { item, button } = cards[i],
        h = i === guestSlot ? base : (base * works[i].height) / works[i].width;
      const loss = Math.pow(Math.max(0, (nearest - depth) / 2), 0.55);
      const panelScale = scale * (0.54 + 0.46 * Math.max(0, depth) ** 10);
      item.style.width = base + "px";
      item.style.height = h + "px";
      const left = x - base / 2;
      const top = y - h / 2;
      const yaw = Math.sin((i - phase) * step) * 40;
      item.style.transform = `translate(${left}px, ${top}px) scale(${panelScale}) rotateY(${yaw}deg)`;
      item.style.zIndex = String(2 + Math.round((1 + depth) * 10000) + (i === front ? 1 : 0));
      item.style.setProperty("--depth-brightness", String(1 - 0.8 * loss));
      button.setAttribute("aria-pressed", String(i === front));
    });
    counter.textContent = String(front + 1).padStart(2, "0") + " / " + count;
    field.dataset.front = front === guestSlot && !animation ? guest.id : works[front].id;
    field.dataset.phase = phase.toFixed(5);
    if (front !== selected) {
      selected = front;
      choose(works[front]);
    }
  }
  function arrange() {
    if (pane.hidden) return;
    width = field.getBoundingClientRect().width;
    const k = Math.cos(tilt) / eye;
    // Include the header and controls in the first-screen height budget.
    const top =
      stage.getBoundingClientRect().top + scrollY + parseFloat(getComputedStyle(stage).paddingTop);
    const controls = pane.querySelector(".roll-nav").getBoundingClientRect().height;
    const artworkHeightFactor = ((1 - k) * (rise / 1.4425 + 0.54 / 2)) / (1 + k) + rise / 1.4425 + 0.5;
    const heightLimit = (innerHeight - top - controls - 16 - 5) / artworkHeightFactor;
    const front = Math.max(
      1,
      Math.min(422, 160.247 + 0.204494 * innerWidth, (width - 2) / 1.527, heightLimit),
    );
    base = front * (1 - k);
    field.style.setProperty("--front-scale", String(1 / (1 - k)));
    field.style.setProperty("--front-inverse", String(1 - k));
    radius = base / 1.4425;
    centerY = 8 + (radius * rise + (base * 0.54) / 2) / (1 + k);
    field.style.height = Math.ceil(centerY + (radius * rise + base / 2) / (1 - k) + 8) + "px";
    const r = radius;
    const semiX = r / Math.sqrt(1 - k * k),
      semiY = (r * rise) / (1 - k * k);
    Object.assign(track.style, {
      left: width * 0.5 - semiX + "px",
      top: centerY + semiY * k - semiY + "px",
      width: 2 * semiX + "px",
      height: 2 * semiY + "px",
    });
    draw();
  }
  function reserveText() {
    if (!active) return;
    for (const [id, property] of [
      ["work-title", "title"],
      ["hero-quote", "quote"],
      ["attribution", "source"],
    ]) {
      const el = document.getElementById(id);
      const probe = el.cloneNode(false);
      probe.removeAttribute("tabindex");
      probe.setAttribute("aria-hidden", "true");
      Object.assign(probe.style, {
        position: "absolute",
        visibility: "hidden",
        pointerEvents: "none",
        width: el.getBoundingClientRect().width + "px",
        minHeight: "0",
        height: "auto",
        margin: "0",
      });
      el.after(probe);
      let h = 0;
      for (const w of [...works, guest]) {
        probe.textContent = w[property];
        h = Math.max(h, probe.getBoundingClientRect().height);
      }
      probe.remove();
      el.style.minHeight = h + "px";
    }
  }
  function tick(now) {
    if (!animation) return;
    if (lastTime !== null) animation.elapsed += now - lastTime;
    lastTime = now;
    const t = Math.min(1, animation.elapsed / animation.duration);
    phase = animation.from + (animation.to - animation.from) * (t * t * (3 - 2 * t));
    draw();
    if (t < 1) {
      raf = requestAnimationFrame(tick);
      return;
    }
    lastArtworkTouch = null;
    restoreSlot();
    phase = mod(animation.to);
    animation = null;
    field.dataset.moving = "false";
    selected = mod(Math.round(phase));
    draw();
    choose(works[selected]);
  }
  function turn(index) {
    if (!active || (animation && mod(index) === mod(animation.to))) return;
    stopClock();
    const target = mod(index),
      dist = mod(target - phase + count / 2) - count / 2;
    if (Math.abs(dist) < 0.00001 && !animation) {
      schedule();
      return;
    }
    if (reduced.matches) {
      restoreSlot();
      animation = null;
      phase = selected = target;
      field.dataset.moving = "false";
      choose(works[target]);
      draw();
      schedule();
      return;
    }
    stopFilm();
    prepareTurn(works[target]);
    animation = {
      from: phase,
      to: phase + dist,
      elapsed: 0,
      duration: travel * Math.min(1.7, Math.sqrt(Math.max(1, Math.abs(dist)))),
    };
    field.dataset.moving = "true";
    schedule();
  }
  const buttons = [...pane.querySelectorAll(".roll-step")];
  function stepBy(direction) {
    // A used arrow holds again only after a new pointer entry or focus.
    usedFocus = buttons.includes(document.activeElement) ? document.activeElement : null;
    focus = false;
    if (pointerTarget === buttons[direction < 0 ? 0 : 1] || pointerTarget === usedFocus) hover = false;
    turn(Math.round(animation?.to ?? phase) + direction);
  }
  buttons[0].onclick = () => stepBy(-1);
  buttons[1].onclick = () => stepBy(1);
  let flick = null;
  let suppressTap = false;
  // A frame receives its own touch sequence. Measure both paths in cover
  // CSS pixels, even when the canvas is scaled down inside a card.
  function watchFlick(surface, frame) {
    surface.addEventListener("touchstart", event => {
      flick = null;
      if (event.touches.length !== 1 || event.target.closest(".live-star")) return;
      const finger = event.touches[0];
      const rect = frame?.getBoundingClientRect();
      const scale = frame ? rect.width / frame.contentWindow.innerWidth : 1;
      const x = (rect?.left ?? 0) + finger.clientX * scale;
      if (x < 24 || innerWidth - x < 24) return;
      flick = {
        id: finger.identifier, x: finger.clientX, y: finger.clientY,
        scale, time: event.timeStamp, moving: false
      };
    }, { passive: true });
    function track(event) {
      const end = event.type === "touchend";
      if (!flick) return;
      const finger = event.changedTouches[0];
      if (event.touches.length !== (end ? 0 : 1) || finger.identifier !== flick.id) {
        flick = null;
        return;
      }
      const dx = (finger.clientX - flick.x) * flick.scale;
      const dy = (finger.clientY - flick.y) * flick.scale;
      const ms = event.timeStamp - flick.time;
      const distance = Math.abs(dx);
      // Scaled touch coordinates can differ by a fraction of a pixel at 45°.
      const horizontal = distance > Math.abs(dy) + 0.5;
      // Limit the initial rest, not the duration of a moving thumb.
      if (!flick.moving && ms > 240) {
        flick = null;
        return;
      }
      if (!end) {
        // Leave the first tremor free so the page can still scroll vertically.
        const movement = Math.hypot(dx, dy);
        if (movement >= 2 && horizontal && event.cancelable) event.preventDefault();
        if (movement >= 12) {
          if (horizontal) flick.moving = true;
          else flick = null;
        }
        return;
      }
      flick = null;
      if (!horizontal || distance < 32 || distance < 0.25 * ms) return;
      suppressTap = true;
      // Finish dispatching the touch before removing the artwork frame.
      setTimeout(() => stepBy(dx < 0 ? 1 : -1), 0);
    }
    surface.addEventListener("touchmove", track, { passive: false });
    surface.addEventListener("touchend", track, { passive: true });
    surface.addEventListener("touchcancel", () => { flick = null; }, { passive: true });
  }
  watchFlick(field);
  field.addEventListener("artwork-frame", ({ target }) => watchFlick(target.contentDocument, target));
  field.addEventListener("click", event => {
    if (suppressTap && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  pane.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    if (field.contains(document.activeElement))
      buttons[event.key === "ArrowLeft" ? 0 : 1].focus({ preventScroll: true });
    stepBy(event.key === "ArrowLeft" ? -1 : 1);
  });
  // Events inside an artwork frame do not bubble into the cover.
  pane.addEventListener("artwork-pointer", event => {
    inputMode(false);
    if (event.detail.x !== undefined) lastArtworkTouch = event.detail;
    pointerType(event.target, event.detail.pointerType);
  });
  pane.addEventListener("artwork-hold", event => {
    held = event.detail;
    schedule();
  });
  // Touch has no persistent hover, including on the film and navigation.
  pane.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch") return;
    touches.add(event.pointerId);
    schedule();
  });
  for (const type of ["pointerup", "pointercancel"]) {
    document.addEventListener(type, event => {
      if (touches.delete(event.pointerId)) schedule();
    }, true);
  }
  function pointerType(target, type) {
    touchInput = type === "touch";
    pane.toggleAttribute("data-mouse", !touchInput);
    setTarget(touchInput ? null : target.closest(".roll-card, .roll-step"));
  }
  function setTarget(target) {
    if (pointerTarget === target) return;
    pointerTarget = target;
    hover = target !== null;
    if (!animation) schedule();
  }
  for (const type of ["pointerover", "pointerdown", "pointermove"]) {
    pane.addEventListener(type, event => pointerType(event.target, event.pointerType));
  }
  pane.addEventListener("pointerleave", () => {
    pane.removeAttribute("data-mouse");
    setTarget(null);
  });
  function inputMode(keyboard) {
    keyboardInput = keyboard;
    holdFocus(document.activeElement);
  }
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) inputMode(true);
    },
    true,
  );
  document.addEventListener("pointerdown", event => {
    suppressTap = false;
    if (!event.isPrimary) flick = null;
    inputMode(false);
  }, true);
  document.addEventListener(
    "pointermove",
    (e) => {
      if (keyboardInput && (e.movementX || e.movementY)) inputMode(false);
    },
    true,
  );
  function holdFocus(target) {
    const held = keyboardInput && buttons.includes(target) && target !== usedFocus;
    if (focus !== held) {
      focus = held;
      schedule();
    }
  }
  pane.addEventListener("focusin", event => holdFocus(event.target));
  pane.addEventListener("focusout", event => {
    usedFocus = null;
    holdFocus(event.relatedTarget);
  });
  playbackChanges.addEventListener("change", () => {
    if (isPlaying()) resetDwell();
    schedule();
  });
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("freeze", () => {
    frozen = true;
    schedule();
  });
  document.addEventListener("resume", () => {
    frozen = false;
    schedule();
  });
  window.addEventListener("pagehide", () => {
    frozen = true;
    schedule();
  });
  window.addEventListener("pageshow", () => {
    frozen = false;
    schedule();
  });
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    schedule();
  });
  observer.observe(field);
  function fitViewport() {
    if (active) {
      arrange();
      reserveText();
    }
  }
  const resize = new ResizeObserver(fitViewport);
  resize.observe(field);
  window.addEventListener("resize", fitViewport);
  document.fonts.ready.then(fitViewport);
  reduced.addEventListener("change", () => {
    if (reduced.matches) discardNext();
    if (reduced.matches && animation) {
      const i = mod(Math.round(phase));
      restoreSlot();
      animation = null;
      phase = selected = i;
      field.dataset.moving = "false";
      choose(works[i]);
      draw();
    }
    schedule();
  });
  function leave() {
    discardNext();
    active = false;
    lastArtworkTouch = null;
    pointerTarget = null;
    hover = false;
    usedFocus = null;
    focus = false;
    held = false;
    touches.clear();
    flick = null;
    pane.removeAttribute("data-mouse");
    well.querySelector("a").removeAttribute("tabindex");
    animation = null;
    stopClock();
    field.dataset.moving = "false";
    pane.hidden = true;
    stage.classList.remove("rolling-cover");
    restoreSlot();
    if (well.parentElement !== home) home.prepend(well);
    for (const id of ["work-title", "hero-quote", "attribution"])
      document.getElementById(id).style.removeProperty("min-height");
  }
  return {
    get moving() {
      return Boolean(animation);
    },
    leave,
    place(work) {
      const cover = gallerySwitch.getAttribute("aria-checked") === "false";
      const visiting = cover && work.id === guest.id;
      const index = visiting ? selected : works.findIndex(w => w.id === work.id);
      if (!cover || index < 0) {
        leave();
        return;
      }
      const entering = !active;
      active = true;
      stage.classList.add("rolling-cover");
      pane.hidden = false;
      if (visiting) {
        lastArtworkTouch = null;
        guestSlot = selected;
        cards[guestSlot].photo.src = guest.src;
        animation = null;
        field.dataset.moving = "false";
        phase = selected;
        draw();
      }
      if (!animation) {
        stopClock();
        waiting = true;
        film = null;
        resetDwell();
        if (!visiting) restoreSlot();
        selected = index;
        phase = index;
      }
      well.querySelector("a").tabIndex = -1;
      const card = cards[index];
      if (well.parentElement !== card.item) {
        const focused = document.activeElement;
        if (card.item.moveBefore) card.item.moveBefore(well, card.button);
        else {
          card.item.insertBefore(well, card.button);
          if (well.contains(focused)) focused.focus({ preventScroll: true });
        }
      }
      if (entering) {
        field.dataset.moving = "false";
        arrange();
        reserveText();
      }
      if (!animation) schedule();
    },
  };
}
