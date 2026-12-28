import { ACT, FPS, FRAMES, N, PARTS, SIZE, history } from "./score.js";
import { paint } from "./loom.js";

const params = new URLSearchParams(location.search);
const CAPTURE_MODE = params.get("capture") === "1";
const scale = CAPTURE_MODE ? Math.max(1, Number.parseInt(params.get("renderScale") ?? "1", 10)) : 1;
const side = SIZE * scale;
const acts = [history(PARTS)];
if (CAPTURE_MODE) {
  acts.push(history([N]));
} else {
  const worker = new Worker(new URL("./whole.js", import.meta.url), { type: "module" });
  worker.onmessage = event => { acts[1] = event.data; };
}

new window.p5(p => {
  let started;
  function publishState(frameIndex) {
    const act = Math.floor(frameIndex / ACT);
    const ctx = p.drawingContext;
    ctx.save();
    ctx.scale(scale, scale);
    paint(ctx, acts[act], frameIndex % ACT);
    ctx.restore();
    const state = {
      kind: "video", frameIndex, totalFrames: FRAMES, durationSeconds: FRAMES / FPS,
      logicalSize: { width: SIZE, height: SIZE }, outputSize: { width: side, height: side }
    };
    window.__ARTWORK_STATE__ = state;
    window.__ARTWORK_READY__ = true;
    return state;
  }
  p.setup = () => {
    p.createCanvas(side, side).parent("artwork");
    if (CAPTURE_MODE) {
      p.pixelDensity(1);
    }
    p.frameRate(FPS);
    if (CAPTURE_MODE) {
      p.noLoop();
      window.__renderFrame = (frameIndex) => Promise.resolve(publishState(frameIndex));
    }
    publishState(0);
    started = performance.now();
  };
  p.draw = () => {
    if (CAPTURE_MODE) return;
    const frame = Math.floor((performance.now() - started) * FPS / 1000) % FRAMES;
    // If the background job never arrived, draw the same history locally.
    if (frame >= ACT && !acts[1]) acts[1] = history([N]);
    publishState(frame);
  };
});
