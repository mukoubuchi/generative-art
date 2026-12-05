// Only the embedded bell adds scheduled strikes to the reader's own strikes.
import * as bell from "../p5js/artworks/pulse-button/bell.js";
export * from "../p5js/artworks/pulse-button/bell.js";

let automaticBell = false;
let previousStep = 0;
let remaining = bell.FIRST_STRIKE_STEP;
let echoes = [];

export function setBellAutomatic(enabled) {
  automaticBell = enabled;
}

export function strikeBell() {
  echoes.push(previousStep);
}

export function ringsFromStrikes(step, strikes) {
  if (automaticBell) {
    remaining -= step - previousStep;
    if (remaining <= 0) {
      echoes.push(step);
      remaining += bell.STRIKE_PERIOD_STEPS;
    }
  }
  previousStep = step;
  echoes = echoes.filter(strike => step - strike <= bell.HORIZON_STEPS);
  return bell.ringsFromStrikes(step, [...strikes, ...echoes]);
}

export function bellGlow(step, strikes) {
  return bell.bellGlow(step, [...strikes, ...echoes]);
}

// Use the original frame renderer for an entire turn. A reader's press takes
// over the score and starts a fresh turn which plays through before repeating.
export function turnScore(instance) {
  const fps = instance.getTargetFrameRate();
  const length = window.__ARTWORK_STATE__.totalFrames;
  let started = null;
  let manual = false;
  let automatic = false;
  let lastFrame = -1;
  function startTurn() {
    // The recorded press follows twelve resting frames. A real press skips that lead-in.
    started = performance.now() - 12 * 1000 / fps;
    lastFrame = -1;
    manual = true;
    instance.loop();
  }
  instance.canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    startTurn();
  });
  instance.draw = () => {
    if (!automatic && !manual) { instance.noLoop(); return; }
    const now = performance.now();
    started ??= now;
    let frame = Math.floor((now - started) * fps / 1000);
    if (frame >= length) {
      manual = false;
      if (automatic) {
        started += Math.floor(frame / length) * length * 1000 / fps;
        frame %= length;
      } else {
        frame = length - 1;
        started = null;
        instance.noLoop();
      }
    }
    if (frame !== lastFrame) window.__renderFrame(frame);
    lastFrame = frame;
  };
  return { press: startTurn, setAutomatic: enabled => { automatic = enabled; } };
}
