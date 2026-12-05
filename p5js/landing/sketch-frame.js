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
if (work === "pulse-button" || work === "turn-it-and-turn-it") {
  const score = await import("./button-score.js");
  installScore = work === "pulse-button"
    ? () => ({ press: score.strikeBell, setAutomatic: score.setBellAutomatic })
    : score.turnScore;
}
p5.registerAddon((_p5, _prototype, lifecycle) => {
  lifecycle.postsetup = function () {
    instance = this;
    if (installScore) {
      const score = installScore(instance);
      window.pressSketchButton = score.press;
      setAutomatic = score.setAutomatic;
      // A frame already queued by the drawing loop can arrive after noLoop().
      const draw = instance.draw.bind(instance);
      instance.draw = () => { if (suspendedAt === null) draw(); };
    }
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
await import("../p5js/artworks/" + work + "/sketch.js");
