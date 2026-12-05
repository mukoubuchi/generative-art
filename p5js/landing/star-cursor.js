import { createNetwork as createOriginal, GRAB_RADIUS } from "../p5js/artworks/troubling-of-a-star/network.js";
export * from "../p5js/artworks/troubling-of-a-star/network.js";

// Only the embedded sketch imports this adapter. The sketch and cursor follow
// the same moving bobs, including the offset between a held bob and the finger.
export function createNetwork(options) {
  const network = createOriginal(options);
  window.readGuideBob = () => ({x: network.bobs[0].x, y: network.bobs[0].y});
  let canvas;
  let pointer;
  let tracking = 0;

  function update() {
    const size = window.__ARTWORK_STATE__?.logicalSize;
    if (size) {
      const box = canvas.getBoundingClientRect();
      const x = (pointer.clientX - box.left) * size.width / box.width;
      const y = (pointer.clientY - box.top) * size.height / box.height;
      const near = network.bobs.some(bob => Math.hypot(bob.x - x, bob.y - y) < GRAB_RADIUS);
      canvas.style.cursor = network.bobs.some(bob => bob.dragging) ? "grabbing" : near ? "grab" : "auto";
    }
    tracking = requestAnimationFrame(update);
  }

  function stop() {
    cancelAnimationFrame(tracking);
    tracking = 0;
    if (canvas) canvas.style.cursor = "auto";
    pointer = undefined;
  }

  document.addEventListener("pointermove", event => {
    if (event.pointerType === "touch" || event.target.tagName !== "CANVAS") {
      stop();
      return;
    }
    canvas = event.target;
    pointer = event;
    if (!tracking) update();
  });
  document.addEventListener("pointerleave", stop);
  window.addEventListener("blur", stop);
  return network;
}
