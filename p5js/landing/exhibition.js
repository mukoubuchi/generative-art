import { makeRoll } from "./roll.js";
import { clearPlayer, mountPlayer } from "./player.js";
const plan = JSON.parse(document.querySelector("#curation").textContent);
const catalogue = JSON.parse(document.querySelector('#catalogue').textContent);
const byId = new Map(catalogue.map(work => [work.id, work]));
const stage = document.querySelector('#hero-stage');
const image = document.querySelector('#hero-img');
const galleryView = document.querySelector('#gallery-view');
const modeSwitch = document.querySelector('#gallery-switch');
let landingWork = plan.representatives.all;
const explore = document.querySelector('#explore-btn');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let roll;
let current = '';
function selectWork(work, scroll) {
  current = work.id;
  document.querySelector('#try-star').hidden = work.id !== plan.representatives.all || work.id === playableStar;
  well.style.setProperty('--ratio', work.width / work.height);
  roll?.place(work);
  showMedia(work);
  if (stage.classList.contains("rolling-cover")) {
    const tryStar = document.querySelector("#try-star");
    tryStar.hidden = false;
    tryStar.disabled = roll.moving;
  }
  image.src = work.src;
  image.alt = work.title;
  document.querySelector('#hero-image-link').href = work.url;
  document.querySelector('#live-link').href = work.url;
  document.querySelector('#work-title').textContent = work.title;
  document.querySelector('#hero-quote').textContent = work.quote;
  document.querySelector('#attribution').textContent = work.source;
  document.querySelectorAll('button[data-work]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.work === current));
  });
  if (scroll) {
    document.querySelector('#work-title').focus({preventScroll:true});
    stage.scrollIntoView({behavior:'instant',block:'start'});
  }
}
function addChoice(container, work, buttonClass, wellClass, titleClass) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = buttonClass;
  button.dataset.work = work.id;
  const well = document.createElement('span');
  well.className = wellClass;
  const thumbnail = new Image();
  // Leave the cover's first download free of the hidden collection grid.
  thumbnail.loading = "lazy";
  well.style.aspectRatio = work.width + " / " + work.height;
  thumbnail.width = work.width;
  thumbnail.height = work.height;
  thumbnail.alt = '';
  well.classList.add('await-image');
  const reveal = () => well.classList.remove('await-image');
  thumbnail.addEventListener('load', reveal, {once:true});
  thumbnail.addEventListener('error', reveal, {once:true});
  thumbnail.src = work.src;
  if (thumbnail.complete) reveal();
  well.append(thumbnail);
  const label = document.createElement('span');
  label.className = titleClass;
  label.textContent = work.title;
  button.append(well, label);
  if (work === catalogue.at(-1)) {
    const badge = document.createElement('span');
    badge.className = 'latest-badge';
    badge.textContent = 'Latest addition';
    button.append(badge);
  }
  const card = document.createElement('article');
  card.className = 'gallery-card';
  card.dataset.work = work.id;
  const quote = document.createElement('blockquote');
  quote.textContent = work.quote;
  const source = document.createElement('p');
  source.className = 'card-source';
  source.textContent = work.source;
  const link = document.createElement('a');
  link.href = work.url;
  link.textContent = 'Open artwork ↗';
  link.setAttribute('aria-label', 'Open ' + work.title + ' on the live site');
  button.setAttribute('aria-label', 'View ' + work.title);
  card.append(button, quote, source, link);
  container.append(card);
  button.addEventListener('click', () => openGalleryWork(work.id));
}
catalogue.forEach(work => addChoice(document.querySelector('#sheet-grid'),work,'sheet-item','sheet-item-well','sheet-item-title'));
// Partition consecutive thumbnails into rows. The cost penalizes rows that
// would be much taller or shorter than the target, including the last row.
function fitArtworkRows(container) {
  const style = getComputedStyle(container);
  const width = container.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (width <= 0) return;
  const cards = [...container.children].filter(card => !card.hidden);
  if (!cards.length) return;
  const gap = parseFloat(style.getPropertyValue('--art-gap'));
  const target = width > 600 ? 245 : width <= 480 ? width / 2.6 : 145;
  const ratios = cards.map(card => {
    const work = byId.get(card.dataset.work);
    return work.width / work.height;
  });
  const costs = new Array(cards.length + 1).fill(Infinity);
  const nextRow = [];
  costs[cards.length] = 0;
  for (let start = cards.length - 1; start >= 0; start--) {
    let ratioSum = 0;
    let smallestRatio = Infinity;
    for (let end = start; end < cards.length; end++) {
      ratioSum += ratios[end];
      smallestRatio = Math.min(smallestRatio, ratios[end]);
      const height = (width - gap * (end - start)) / ratioSum;
      // Leave room for unbroken artwork titles, including “Misunderstanding”.
      if (end > start && height * smallestRatio < 136) break;
      const singletonCost = end === start && cards.length > 1 ? 0.35 : 0;
      const cost = Math.log(height / target) ** 2 + singletonCost + costs[end + 1];
      if (cost < costs[start]) {
        costs[start] = cost;
        nextRow[start] = end + 1;
      }
    }
  }
  let row = 1;
  for (let start = 0; start < cards.length; start = nextRow[start]) {
    const end = nextRow[start];
    const height = (width - gap * (end - start - 1)) / ratios.slice(start, end).reduce((sum, ratio) => sum + ratio, 0);
    let left = 0;
    for (let index = start; index < end; index++) {
      const card = cards[index];
      const cardWidth = height * ratios[index];
      card.style.gridRow = String(row);
      card.style.width = cardWidth + 'px';
      card.style.marginInlineStart = left + 'px';
      card.style.setProperty('--art-height', height + 'px');
      left += cardWidth + gap;
    }
    row++;
  }
}
const previousRowWidths = new WeakMap();
const rowObserver = new ResizeObserver(entries => {
  for (const {target, contentRect} of entries) {
    if (previousRowWidths.get(target) !== contentRect.width) {
      previousRowWidths.set(target, contentRect.width);
      fitArtworkRows(target);
    }
  }
});
const belongs = (id, category) => plan.categories[category].includes(id);
const grid = document.querySelector('#sheet-grid');
rowObserver.observe(grid);
const filters = document.querySelector('.filter-options');
const filterCount = document.querySelector('#filter-count');
const emptyResult = document.querySelector('#filter-empty');
const activeCategories = new Set();
let filterAnimation;

const results = document.querySelector('#collection-results');
const feature = document.querySelector('#collection-feature');
const featureMedia = document.querySelector('#feature-media');

function currentRepresentative() {
  if (!activeCategories.size) return null;
  for (const [category, id] of Object.entries(plan.representatives)) {
    if (activeCategories.has(category) && [...activeCategories].every(value => belongs(id, value))) {
      return {id, label: category + ' · Featured work'};
    }
  }
  return null;
}

const playableStar = plan.liveArtwork;
document.querySelector('#try-star').addEventListener('click', () => {
  if (modeSwitch.getAttribute('aria-checked') === 'true') openGalleryWork(playableStar);
  else if (!roll.moving) {
    selectWork(byId.get(playableStar), false);
    document.querySelector(".roll-stage").scrollIntoView({block: "nearest", behavior: "instant"});
  }
});
function clearFeature() {
  clearPlayer();
  featureMedia.replaceChildren();
  delete feature.dataset.id;
  feature.hidden = true;
}

function updateFeature() {
  const selection = currentRepresentative();
  if (!selection) {
    clearFeature();
    return;
  }
  const work = byId.get(selection.id);
  document.querySelector('#feature-label').textContent = selection.label;
  if (feature.dataset.id === work.id) return;
  clearFeature();
  feature.dataset.id = work.id;
  feature.hidden = false;
  document.querySelector('#feature-title').textContent = work.title;
  document.querySelector('#feature-quote').textContent = work.quote;
  document.querySelector('#feature-source').textContent = work.source;
  if (!work.clip && work.id !== playableStar) {
    const poster = new Image();
    poster.src = work.src;
    poster.alt = work.title;
    featureMedia.append(poster);
  }
  mountPlayer(work, featureMedia, document.querySelector('#category-film-controls'),
    work.id === playableStar);
}
document.querySelector('#feature-open').addEventListener('click', () => openGalleryWork(feature.dataset.id));

function applyFilters() {
  filterAnimation?.cancel();
  const selected = Array.from(activeCategories);
  const featuredId = currentRepresentative()?.id;
  let count = 0;
  for (const button of grid.children) {
    const matches = selected.every(category => belongs(button.dataset.work, category));
    button.hidden = !matches || button.dataset.work === featuredId;
    if (matches) count++;
  }
  for (const button of filters.children) {
    button.setAttribute('aria-pressed', String(activeCategories.has(button.dataset.filter)));
  }
  filterCount.textContent = count + ' of ' + catalogue.length + ' works';
  emptyResult.hidden = count > 0;
  results.scrollTop = 0;
  updateFeature();
  document.querySelector('#overall-work').hidden = activeCategories.size > 0;
  fitArtworkRows(grid);
  if (count && !reduced.matches) {
    filterAnimation = grid.animate([{opacity: 0.65}, {opacity: 1}], {duration: 180, easing: 'ease-out'});
  }
}
filters.addEventListener('click', event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  const category = button.dataset.filter;
  if (activeCategories.has(category)) activeCategories.delete(category);
  else activeCategories.add(category);
  applyFilters();
  rememberView();
});
document.querySelector('#filter-clear').addEventListener('click', () => {
  activeCategories.clear();
  applyFilters();
  rememberView();
});
const well = document.querySelector('.hero-work-well');
const controls = document.querySelector('#film-controls');
function showMedia(work) {
  document.querySelector('#hero-image-link').hidden = work.id === playableStar;
  const onCover = stage.classList.contains("rolling-cover");
  if (roll?.moving && onCover) showTurningControls();
  else mountPlayer(work, well, controls, work.id === playableStar, onCover);
}
function showTurningControls() {
  document.querySelector("#try-star").disabled = true;
  mountPlayer({}, well, controls, false, true);
}
let noticeTimer;
document.querySelector('#copy-link').addEventListener('click', async () => {
  const url = new URL(byId.get(current).url, location.href).href;
  const notice = document.querySelector('#copy-result');
  let copied = false;
  try {await navigator.clipboard.writeText(url); copied = true;} catch {
    const field = document.createElement('textarea');
    field.value = url;
    field.style.cssText = 'position:fixed;left:0;top:0;opacity:0';
    document.body.append(field); field.select();
    try { copied = document.execCommand('copy'); } finally { field.remove(); document.querySelector('#copy-link').focus(); }
  }
  notice.textContent = copied ? 'Artwork link copied' : 'Use Open artwork to copy the link';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.textContent=''; },2500);
});
const overallLink = document.querySelector('#overall-work');
overallLink.textContent = 'Featured work · ' + byId.get(plan.representatives.all).title;

let focusTarget = null;
history.scrollRestoration = 'manual';

function openGalleryWork(id) {
  navigate('#gallery/work/' + id, '#work-title');
}

function rememberView() {
  const state = {filters: [...activeCategories], landingWork, scroll: scrollY};
  history.replaceState(state, '');
}

function navigate(hash, focus) {
  rememberView();
  focusTarget = focus;
  if (hash !== location.hash) location.hash = hash;
}

function renderView() {
  const state = history.state;
  if (byId.has(state?.landingWork)) landingWork = state.landingWork;
  const detail = location.hash.match(/^#gallery\/work\/([\w-]+)$/);
  const work = detail && byId.get(detail[1]);
  const gallery = location.hash === '#gallery' || Boolean(work);
  const list = gallery && !work;
  modeSwitch.setAttribute('aria-checked', String(gallery));
  modeSwitch.querySelector('.mode-state').textContent = gallery ? 'On' : 'Off';
  explore.hidden = list;
  explore.textContent = work ? 'Back to works' : 'Browse & filter';
  if (state?.filters) {
    activeCategories.clear();
    for (const category of state.filters) {
      if (Object.hasOwn(plan.representatives, category)) activeCategories.add(category);
    }
  }
  galleryView.hidden = !list;
  stage.hidden = list;
  if (list) {
    roll.leave();
    clearPlayer();
    delete feature.dataset.id;
    applyFilters();
  } else {
    clearFeature();
    selectWork(byId.get(work?.id || landingWork), false);
  }
  const focus = focusTarget;
  focusTarget = null;
  if (focus) document.querySelector(focus)?.focus({preventScroll:true});
  window.scrollTo({top: state?.scroll || 0, behavior:'instant'});
}
overallLink.addEventListener('click', () => openGalleryWork(plan.representatives.all));
modeSwitch.addEventListener('click', () => {
  if (modeSwitch.getAttribute('aria-checked') === 'true') navigate('#landing', '#gallery-switch');
  else {
    rememberView();
    activeCategories.clear();
    focusTarget = '#gallery-switch';
    location.hash = '#gallery';
  }
});
explore.addEventListener('click', () => {
  if (!location.hash.startsWith('#gallery/work/')) activeCategories.clear();
  navigate('#gallery', '#gallery-heading');
});
roll = makeRoll({
  works: plan.cover.map(id => byId.get(id)), guest: byId.get(playableStar),
  stage, well, gallerySwitch: modeSwitch, reduced,
  choose(work) { landingWork = work.id; selectWork(work, false); },
  stopFilm: showTurningControls
});
window.addEventListener('hashchange', renderView);
renderView();

const scroller = window;
const SCROLL_RING_GAP = 780;
const RIPPLES_AT_MOST = 12;
function rippleOnContact() {
  const layer = document.createElement("div");
  layer.className = "ripples";
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);

  // Where the page is being touched or pointed at: the point a scroll's rings rise from.
  let contact = null;
  // Nothing rings before the reader has done something, so a browser restoring its
  // scroll position on arrival draws no ring.
  let engaged = false;
  // A finger has been lifted and nothing has been done since. A scroll that goes on now is
  // the page coasting, and a ring from where the finger was would answer a touch that is
  // no longer there — the fault this flag was written for.
  let lifted = false;
  let lastRingAt = -Infinity;

  function ring(x, y, now) {
    if (reduced.matches) return;
    const mark = document.createElement("span");
    mark.className = "ripple";
    mark.style.left = `${x}px`;
    mark.style.top = `${y}px`;
    mark.addEventListener("animationend", (event) => {
      if (event.animationName === "ripple" && event.pseudoElement === "::after") {
        mark.remove();
      }
    });
    while (layer.childElementCount >= RIPPLES_AT_MOST) {
      layer.firstElementChild.remove();
    }
    layer.append(mark);
    lastRingAt = now;
  }

  const engage = () => {
    engaged = true;
    lifted = false;
  };
  const remember = (x, y) => {
    engage();
    contact = { x, y };
  };

  // A finger is followed through the touch events, not the pointer events: once the
  // browser takes a touch for a scroll it sends pointercancel and no more pointermove, so
  // the pointer's idea of the contact would stay where the finger first landed. The touch
  // events keep coming for as long as the finger is on the glass, and stop when it lifts.
  // The finger this event is about: with two fingers down, touches[0] is still the first,
  // and the second would land and move on the first's point.
  const touched = (event) => event.changedTouches[0];
  window.addEventListener("touchstart", (event) => {
    const finger = touched(event);
    remember(finger.clientX, finger.clientY);
    ring(finger.clientX, finger.clientY, performance.now());
  }, { passive: true });
  window.addEventListener("touchmove", (event) => {
    const finger = touched(event);
    remember(finger.clientX, finger.clientY);
  }, { passive: true });
  const lift = (event) => {
    if (event.touches.length === 0) {
      contact = null;
      lifted = true;
    }
  };
  window.addEventListener("touchend", lift, { passive: true });
  window.addEventListener("touchcancel", lift, { passive: true });

  // A mouse or a pen. A touch reaches here too, on browsers that send both, and is
  // ignored: the touch events above have already answered it, and one press is one pair.
  const pointed = (event) => event.pointerType !== "touch";
  window.addEventListener("pointermove", (event) => {
    if (pointed(event)) {
      remember(event.clientX, event.clientY);
    }
  }, { passive: true });
  window.addEventListener("pointerdown", (event) => {
    if (pointed(event)) {
      remember(event.clientX, event.clientY);
      ring(event.clientX, event.clientY, performance.now());
    }
  }, { passive: true });

  window.addEventListener("keydown", engage, { passive: true });
  window.addEventListener("wheel", engage, { passive: true });
  // The centre stands in only when nothing has ever been touched or pointed at — a page
  // scrolled from the keyboard alone — never for a finger that has been lifted.
  scroller.addEventListener("scroll", () => {
    const now = performance.now();
    if (!engaged || lifted || now - lastRingAt < SCROLL_RING_GAP) {
      return;
    }
    const x = contact ? contact.x : window.innerWidth / 2;
    const y = contact ? contact.y : window.innerHeight / 2;
    ring(x, y, now);
  }, { passive: true });
}


rippleOnContact();
