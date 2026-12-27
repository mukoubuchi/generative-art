const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let stopCurrent;
let starPulled = false;

// The cover clock and its current film follow the same user preference.
export const playbackChanges = new EventTarget();
let playing = !reduced.matches;
export function isPlaying() {
  return playing;
}
function setPlaying(value) {
  if (playing === value) return;
  playing = value;
  playbackChanges.dispatchEvent(new Event("change"));
}
reduced.addEventListener("change", () => setPlaying(!reduced.matches));

export function clearPlayer() {
  stopCurrent?.();
  stopCurrent = undefined;
}

export function mountPlayer(work, host, panel, isStar, onCover = false) {
  clearPlayer();
  panel.hidden = true;
  const live = isStar || (onCover && ["pulse-button", "turn-it-and-turn-it", "if-it-is-hidden"].includes(work.id));
  if (isStar && !onCover) stopCurrent = mountSketch(work, host, true);
  else if (work.clip || onCover) {
    const events = new AbortController();
    const options = { signal: events.signal };
    const toggle = panel.querySelector(".film-switch");
    const state = panel.querySelector(".film-state");
    function showState(on) {
      toggle.setAttribute("aria-checked", String(on));
      state.textContent = on ? "Playing" : "Paused";
    }
    function updateSwitch() {
      showState(playing);
    }
    toggle.addEventListener("click", () => setPlaying(!playing), options);
    if (onCover) playbackChanges.addEventListener("change", updateSwitch, options);
    toggle.disabled = false;
    updateSwitch();
    panel.hidden = false;
    panel.toggleAttribute("data-no-film", !live && !work.clip);
    const stopMedia = live ? mountSketch(work, host, isStar, panel) : work.clip && mountFilm(work, host, panel, onCover, (video, loaded) => {
      if (onCover) return;
      toggle.disabled = !loaded || Boolean(video.error);
      showState(!video.paused);
    });
    stopCurrent = () => {
      events.abort();
      if (stopMedia) stopMedia();
      panel.hidden = true;
    };
  }
}

function mountSketch(work, host, isStar, panel) {
  const onCover = Boolean(panel);
  const buttonWork = onCover && (work.id === "pulse-button" || work.id === "turn-it-and-turn-it");
  let used = onCover ? false : starPulled;
  function markUsed(value) {
    used = value;
    if (!onCover) starPulled = value;
  }
  const surface = document.createElement("div");
  surface.className = isStar ? "art-surface live-star" : "art-surface";
  const poster = new Image();
  poster.src = work.src;
  poster.alt = work.title;
  surface.append(poster);
  host.append(surface);
  const events = new AbortController();
  const options = { signal: events.signal };
  let frame;
  let sample;
  let activate;
  let pendingPress = false;
  let desired = !reduced.matches || (onCover && playing);
  let visible = false;
  let manualMotion = false;
  const canDraw = () => visible && !document.hidden && (!onCover || playing || manualMotion);
  const progress = onCover && playbackProgress(panel);
  const holds = new Set();
  let loaded = false;
  let elapsed = 0;
  let started = null;

  // A press holds the carousel. Only If It Is Hidden also stops its own time.
  function syncClock() {
    if (!onCover) return;
    const now = performance.now();
    if (started !== null) elapsed += (now - started) / 1000;
    const stopped = work.id === "if-it-is-hidden" && holds.size > 0;
    started = loaded && playing && canDraw() && !stopped ? now : null;
    progress.position(elapsed % work.durationSeconds, work.durationSeconds);
  }
  function changeHold(key, down) {
    const held = holds.size > 0;
    if (down) holds.add(key);
    else holds.delete(key);
    if (held === Boolean(holds.size)) return;
    syncClock();
    surface.dispatchEvent(new CustomEvent("artwork-hold", { bubbles: true, detail: !held }));
  }
  function releaseAll() {
    for (const key of holds) changeHold(key, false);
  }
  function watchHolds(child) {
    const doc = child.document;
    doc.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.target.setPointerCapture(event.pointerId);
      changeHold(event.pointerId, true);
    }, options);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      doc.addEventListener(type, event => changeHold(event.pointerId, false), options);
    }
    if (work.id === "if-it-is-hidden") {
      for (const type of ["keydown", "keyup"]) {
        child.addEventListener(type, event => {
          if (event.code === "Space") changeHold(event.code, type === "keydown");
        }, options);
      }
    }
    child.addEventListener("blur", releaseAll, options);
  }

  const guide = document.createElement("span");
  guide.id = "pull-guide";
  guide.setAttribute("aria-hidden", "true");
  guide.innerHTML = "<i></i><span>Drag</span>";
  guide.hidden = true;

  function updateGuide() {
    surface.dataset.used = String(used);
    guide.hidden = !isStar || used;
    if (buttonWork && reduced.matches) {
      if (!activate) {
        activate = document.createElement("button");
        activate.type = "button";
        activate.className = "art-activate";
        activate.setAttribute("aria-label", "Activate " + work.title);
        activate.addEventListener("click", () => {
          manualMotion = true;
          pendingPress = true;
          start();
        }, options);
        poster.after(activate);
      }
    } else {
      activate?.remove();
      activate = undefined;
    }
    if (!frame && !desired && !buttonWork) {
      surface.setAttribute("role", "button");
      surface.setAttribute("aria-label", "Activate " + work.title);
      surface.tabIndex = 0;
    } else {
      surface.removeAttribute("role");
      surface.removeAttribute("aria-label");
      surface.removeAttribute("tabindex");
    }
  }
  function deliverPress() {
    const child = frame?.contentWindow;
    if (pendingPress && child?.pressSketchButton && canDraw()) {
      pendingPress = false;
      child.pressSketchButton();
    }
  }
  function unload() {
    releaseAll();
    loaded = false;
    elapsed = 0;
    started = null;
    pendingPress = false;
    cancelAnimationFrame(sample);
    frame?.remove();
    frame = undefined;
    if (isStar) surface.append(guide);
    guide.style.removeProperty("left");
    guide.style.removeProperty("top");
  }
  function sync() {
    if (document.hidden) releaseAll();
    if (!desired) {
      unload();
      updateGuide();
      // The reduced-motion poster is ready for interaction without a frame.
      if (onCover) progress.status(true);
      syncClock();
      return;
    }
    syncClock();
    if (onCover) progress.status(loaded);
    const running = visible && !document.hidden;
    if (frame) {
      frame.contentWindow?.setSketchVisible?.(canDraw(), onCover && playing);
      deliverPress();
      return;
    }
    if (!running) return;
    frame = document.createElement("iframe");
    frame.title = work.title;
    const url = new URL("./star.html", import.meta.url);
    if (onCover) url.searchParams.set("hintScale", document.body.dataset.coverHintScale);
    if (!isStar) url.searchParams.set("work", work.id);
    if (work.id === "turn-it-and-turn-it") {
      url.searchParams.set("capture", "1");
      url.searchParams.set("hint", "1");
      url.searchParams.set("renderScale", String(Math.min(2, Math.ceil(devicePixelRatio))));
    }
    frame.src = url.href;
    frame.style.opacity = "0";
    surface.append(frame);
    function read() {
      const child = frame.contentWindow;
      const state = child?.__ARTWORK_STATE__;
      if (child?.__ARTWORK_READY__ && state) {
        if (!loaded) {
          loaded = true;
          updateGuide();
          frame.style.opacity = "1";
          child.setSketchVisible?.(canDraw(), onCover && playing);
          deliverPress();
          child.document.addEventListener("pointerdown", notifyPointer, options);
          child.document.addEventListener("pointermove", notifyPointer, options);
          if (onCover) {
            watchHolds(child);
            progress.status(true);
            syncClock();
          }
          if (isStar) {
            const guideStyle = child.document.createElement("link");
            guideStyle.rel = "stylesheet";
            guideStyle.href = new URL("./guide.css", import.meta.url).href;
            child.document.head.append(guideStyle);
            const art = child.document.querySelector("#artwork");
            art.style.position = "relative";
            art.append(guide);
          }
        }
        if (started !== null) syncClock();
        if (isStar && !used) {
          const bob = child.readGuideBob();
          guide.style.left = (bob.x / state.logicalSize.width * 100) + "%";
          guide.style.top = (bob.y / state.logicalSize.height * 100) + "%";
        }
        if (state.dragging && !used) { markUsed(true); updateGuide(); }
      }
      sample = requestAnimationFrame(read);
    }
    read();
  }
  function notifyPointer(event) {
    const detail = { pointerType: event.pointerType };
    if (event.type === "pointerdown" || event.buttons) {
      if (onCover && !playing && work.id !== "if-it-is-hidden") {
        manualMotion = true;
        sync();
      }
      if (event.pointerType === "touch") {
        const rect = frame.getBoundingClientRect();
        detail.x = rect.left + event.clientX * rect.width / frame.contentWindow.innerWidth;
        detail.y = rect.top + event.clientY * rect.height / frame.contentWindow.innerHeight;
      }
    }
    surface.dispatchEvent(new CustomEvent("artwork-pointer", { bubbles: true, detail }));
  }
  function start() {
    desired = true;
    sync();
  }
  surface.addEventListener("keydown", event => {
    if (!frame && !buttonWork && [" ", "Enter"].includes(event.key)) { event.preventDefault(); start(); }
  }, options);
  surface.addEventListener("click", () => { if (!frame && !buttonWork) start(); }, options);
  if (isStar) host.closest("section").querySelector(".star-reset").addEventListener("click", () => {
    markUsed(false);
    unload();
    updateGuide();
    start();
  }, options);
  if (isStar) surface.append(guide);
  updateGuide();
  if (onCover) {
    progress.status(!desired);
    syncClock();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(surface);
  document.addEventListener("visibilitychange", sync, options);
  playbackChanges.addEventListener("change", () => {
    manualMotion = false;
    if (playing) desired = true;
    sync();
  }, options);
  reduced.addEventListener("change", () => { desired = !reduced.matches; updateGuide(); sync(); }, options);
  return () => {
    events.abort();
    observer.disconnect();
    unload();
    surface.remove();
  };
}

function timeLabel(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function playbackProgress(panel) {
  const ready = panel.querySelector(".film-ready");
  const clock = panel.querySelector(".film-time");
  const ring = panel.querySelector(".time-ring");
  return {
    position(seconds, duration) {
      const timed = Number.isFinite(duration) && duration > 0;
      const text = timeLabel(seconds) + (timed ? " / " + timeLabel(duration) : "");
      if (clock.textContent !== text) clock.textContent = text;
      ring.style.setProperty("--played", (timed ? 100 * seconds / duration : 0) + "%");
    },
    status(loaded, error) {
      ready.dataset.ready = String(loaded);
      ready.textContent = error ? "Preview unavailable" : loaded ? "Ready" : "Loading preview";
    }
  };
}

function mountFilm(work, host, panel, onCover, syncSwitch) {
  const video = document.createElement("video");
  video.muted = video.defaultMuted = true;
  video.playsInline = true;
  video.loop = true;
  video.preload = "auto";
  video.poster = work.src;
  video.setAttribute("aria-label", work.title);
  const events = new AbortController();
  const options = { signal: events.signal };
  const progress = playbackProgress(panel);
  let visible = false;
  let animation = 0;
  function tick() {
    progress.position(video.currentTime, onCover ? work.durationSeconds : video.duration);
    if (!video.paused && !video.ended) animation = requestAnimationFrame(tick);
  }
  function sync() {
    const loaded = video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    syncSwitch(video, loaded);
    progress.status(loaded, video.error);
    cancelAnimationFrame(animation);
    tick();
  }
  function playIfVisible() {
    if (playing && visible && !document.hidden) video.play().catch(sync);
    else video.pause();
    sync();
  }
  for (const name of ["loadedmetadata", "canplay", "playing", "play", "pause", "timeupdate", "seeked", "ended", "error", "waiting"]) {
    video.addEventListener(name, sync, options);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    playIfVisible();
  });
  playbackChanges.addEventListener("change", playIfVisible, options);
  document.addEventListener("visibilitychange", playIfVisible, options);
  host.append(video);
  observer.observe(video);
  video.src = work.clip;
  sync();
  return () => {
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(animation);
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  };
}
