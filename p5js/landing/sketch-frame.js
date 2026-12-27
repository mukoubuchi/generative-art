// An embedded artwork keeps its own drawing loop and input handlers. Time spent
// outside the viewport must not advance a sketch that reads an elapsed clock.
const work = new URLSearchParams(location.search).get("work") || "troubling-of-a-star";
const sketches = new Set(["troubling-of-a-star", "pulse-button", "turn-it-and-turn-it", "if-it-is-hidden"]);
if (!sketches.has(work)) throw new Error("Unknown embedded artwork");

const now = performance.now.bind(performance);
let suspendedAt = null;
let hiddenTime = 0;
let instance;
let wasLooping = false;
performance.now = () => (suspendedAt ?? now()) - hiddenTime;
let installScore;
let setAutomatic;
p5.registerAddon((_p5, _prototype, lifecycle) => {
  lifecycle.postsetup = function () {
    instance = this;
    if (installScore) {
      const score = installScore(instance);
      window.pressSketchButton = score.press;
      setAutomatic = score.setAutomatic;
    }
    const waiting = window.frameElement?.parentElement?.hidden;
    if (installScore || waiting) {
      // A frame already queued by the drawing loop can arrive after noLoop().
      const draw = instance.draw.bind(instance);
      instance.draw = () => { if (suspendedAt === null) draw(); };
    }
    if (waiting) window.setSketchVisible(false, false);
  };
});
window.setSketchVisible = (visible, automatic) => {
  if (!instance) return;
  setAutomatic?.(automatic);
  if (visible === (suspendedAt === null)) {
    if (visible && automatic && work === "turn-it-and-turn-it" && !instance.isLooping()) instance.loop();
    return;
  }
  if (visible) {
    hiddenTime += now() - suspendedAt;
    suspendedAt = null;
    if (wasLooping || (automatic && work === "turn-it-and-turn-it")) instance.loop();
  } else {
    suspendedAt = now();
    wasLooping = instance.isLooping();
    instance.noLoop();
  }
};
document.body.style.touchAction = "none";
const source = "../p5js/artworks/" + work + "/sketch.js";
const frame = window.frameElement;
try {
  if (work === "pulse-button" || work === "turn-it-and-turn-it") {
    const score = await import("./button-score.js");
    installScore = work === "pulse-button"
      ? () => ({ press: score.strikeBell, setAutomatic: score.setBellAutomatic })
      : score.turnScore;
  }
  if (frame?.hasAttribute("data-waiting")) {
    // Two sketches share the main thread. Leave setup until the first has gone.
    const link = document.createElement("link");
    link.rel = "modulepreload";
    link.href = source;
    link.onload = () => { frame.dataset.fetched = ""; };
    document.head.append(link);
    await new Promise(resolve => frame.addEventListener("draw-at-front", resolve, { once: true }));
  }
  await import(source);
} catch (error) {
  // A failed speculative fetch gets a fresh document at the front.
  if (!(error instanceof TypeError && frame)) throw error;
  if (!frame.parentElement?.hidden) frame.dispatchEvent(new Event("artwork-failed", { bubbles: true }));
}
