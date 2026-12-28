import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { filmDirectory, verifyReviewedFilms } from "../lib/reviewed-films.mjs";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { landingClips } from "../lib/landing-clips.mjs";
import { escapeHtml } from "../lib/gallery.mjs";
import { buildSite } from "../lib/site.mjs";
import { loadCatalog, P5JS_DIRECTORY } from "../lib/catalog.mjs";
import selection from "../landing/selection.json" with { type: "json" };
import regression from "./fixtures/landing-classification/interactive.json" with { type: "json" };

const { manifest, quoteCatalog } = await loadCatalog();
const works = manifest.artworks;
const ids = works.map(art => art.id);
const groups = selection.categories;

test("category membership is complete, unique, and refers to present works", () => {
  const counts = {Static:4, Interactive:11, Motion:67, "2D":60, "3D":11, Illusion:8, Recursive:8};
  assert.deepEqual(Object.keys(groups), Object.keys(counts));
  for (const [group, members] of Object.entries(groups)) {
    assert.equal(members.length, counts[group], group);
    assert.equal(new Set(members).size, members.length);
    assert.ok(members.every(id => ids.includes(id)));
  }
  for (const id of ids) assert.notEqual(groups["2D"].includes(id), groups["3D"].includes(id), id);
  for (const [category, kind] of [["Static","image"],["Motion","video"]]) {
    assert.deepEqual(groups[category], works.filter(art => art.render.kind === kind).map(art => art.id));
  }
});

test("interactive selections match legend calls, not the existence of a work URL", async () => {
  const marked = [];
  for (const id of ids) {
    const script = await readFile(join(P5JS_DIRECTORY,"artworks",id,"sketch.js"),"utf8");
    if (/\bdrawKeyHint\s*\(/u.test(script)) marked.push(id);
  }
  const mismatch = list => ids.filter(id => list.includes(id) !== marked.includes(id));
  assert.equal(marked.length, 11);
  assert.deepEqual(mismatch(groups.Interactive), []);
  assert.ok(ids.includes(regression.missing) && ids.includes(regression.misclassified));
  const swapped = groups.Interactive.map(id => id === regression.missing ? regression.misclassified : id);
  assert.equal(swapped.length, 11);
  assert.deepEqual(mismatch(swapped).sort(), Object.values(regression).sort());
});

test("every category representative belongs to its category and cover slots are distinct", () => {
  const representatives = selection.representatives;
  assert.deepEqual(representatives, {
    all: "kanizsa-square", Static: "nautilus", Interactive: "troubling-of-a-star",
    Motion: "if-it-is-hidden", "2D": "voronoi-bloom", "3D": "moebius-band",
    Illusion: "kanizsa-square", Recursive: "recursive-pentagram"
  });
  assert.deepEqual(selection.selections, [
    ["if-it-is-hidden", "through-both", "not-in-the-field", "one-yin-one-yang", "pulse-button", "homo-bulla"],
    ["koch-curves", "recursive-pentagram", "truchet-tides", "harriss-spiral", "lorenz-ribbon", "turn-it-and-turn-it"]
  ]);
  for (const [group, members] of Object.entries(groups)) assert.ok(members.includes(representatives[group]), group);
  assert.ok(ids.includes(representatives.all));
  assert.deepEqual(selection.selections.map(row => row.length), [6,6]);
  const featured = selection.selections.flat();
  assert.equal(new Set([representatives.all,...featured]).size, 13);
  assert.ok(featured.every(id => ids.includes(id)));
});

test("the gallery and the exhibition link to each other in the built HTML", async () => {
  const root = await mkdtemp(join(tmpdir(), "gallery-entry-"));
  try {
    await buildSite(manifest, quoteCatalog, { directory: root, thumbnails: false });
    const gallery = await readFile(join(root, "index.html"), "utf8");
    const links = [...gallery.matchAll(/<a\b[^>]* href="([^"]+)"[^>]*>.*?<\/a>/gsu)];
    const entries = links.filter(([, href]) => href === `${selection.path}/`);
    assert.equal(entries.length, 1, "one link to the exhibition");
    const [[entry, href]] = entries;
    assert.equal(entry.replace(/<[^>]+>/gu, "").trim(), "Enter the exhibition");
    assert.doesNotMatch(entry, /\btarget=/u);
    const heading = gallery.indexOf("<h1");
    const quote = gallery.indexOf("</blockquote>");
    const firstCard = gallery.indexOf('<li class="card"');
    assert.ok(heading >= 0 && heading < quote && quote < entries[0].index && entries[0].index < firstCard);

    const exhibition = await readFile(join(root, href, "index.html"), "utf8");
    const back = exhibition.match(/<a href="([^"]+)">Visit the live gallery/u);
    assert.equal(back?.[1], "../");
    assert.equal(await readFile(join(root, href, back[1], "index.html"), "utf8"), gallery);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the built exhibition and gallery carry identical ordered titles, quotations, sources, links and photographs", async () => {
  const root = await mkdtemp(join(tmpdir(),"art-landing-"));
  try {
    await buildSite(manifest,quoteCatalog,{directory:root,thumbnails:false});
    // Exact bytes of the existing site's notice, including blank lines and its final newline.
    const notice = await readFile(join(root, "THIRD_PARTY_LICENSES"));
    assert.equal(createHash("sha256").update(notice).digest("hex"),
      "dc0bd02a1a9ccae43292f85476b4ca2061005362a1a347e044b9b7a02ed16675");
    const old = await readFile(join(root,"index.html"),"utf8");
    const page = await readFile(join(root,selection.path,"index.html"),"utf8");
    const flat = value => value.replace(/<[^>]+>/gu,"").trim();
    const gallery = [...old.matchAll(/<li class="card"[\s\S]*?<\/li>/gu)].map(([card])=>[
      card.match(/class="card__link" href="([^"]+)"/u)[1],card.match(/src="(thumbnails\/[^"]+)"/u)[1],
      flat(card.match(/<h2[^>]*>(.*?)<\/h2>/su)[1]),flat(card.match(/class="card__quote-text">(.*?)<\/p>/su)[1]),
      flat(card.match(/class="card__cite">(.*?)<\/cite>/su)[1])]);
    const data = JSON.parse(page.match(/<script type="application\/json" id="catalogue">(.*?)<\/script>/su)[1]);
    const plan = JSON.parse(page.match(/<script type="application\/json" id="curation">(.*?)<\/script>/su)[1]);
    assert.deepEqual(plan.cover, [selection.representatives.all, ...selection.selections.flat()]);
    assert.equal(new Set(plan.cover).size, 13);
    assert.ok(plan.cover.every(id => data.some(work => work.id === id)));
    const exhibition = data.map(work => [
      work.url.slice(3), work.src.slice(3), escapeHtml(work.title), escapeHtml(work.quote),
      escapeHtml(work.source).replace("\u00a0", "&nbsp;")
    ]);
    assert.equal(gallery.length,71);
    assert.deepEqual(exhibition,gallery);
    assert.match(page, /name="build"/u);
    assert.match(page, /name="description"/u);
  } finally { await rm(root,{recursive:true,force:true}); }
});


test("the collection ships the selected films and every moving representative except the live star", () => {
  const clips = landingClips(manifest).map(work => work.id);
  assert.equal(clips.length, 14);
  assert.deepEqual(clips.toSorted(), selection.playback.toSorted());
  for (const id of Object.values(selection.representatives)) {
    assert.equal(clips.includes(id), groups.Motion.includes(id) && id !== selection.liveArtwork);
  }
  const cover = [selection.representatives.all, ...selection.selections.flat()];
  assert.deepEqual(cover.filter(id => !clips.includes(id)), ["pulse-button", "turn-it-and-turn-it"]);
  const changed = { ...selection, representatives: { ...selection.representatives, all: "hilbert-curve" } };
  assert.ok(landingClips(manifest, changed).some(work => work.id === "hilbert-curve"));
});

test("the reviewed films match their selected artworks and capture settings", async () => {
  assert.equal((await verifyReviewedFilms(manifest)).length, 14);
  const changed = structuredClone(manifest);
  changed.artworks.find(work => work.id === "kanizsa-square").render.durationSeconds += 1;
  await assert.rejects(verifyReviewedFilms(changed), /Stale film inputs for kanizsa-square/);
});

test("a missing or damaged reviewed film prevents packaging", async () => {
  const directory = await mkdtemp(join(tmpdir(), "art-films-"));
  try {
    const missing = "KanizsaSquare.mp4";
    for (const name of await readdir(filmDirectory)) {
      if (name === missing) continue;
      await copyFile(join(filmDirectory, name), join(directory, name));
    }
    await assert.rejects(verifyReviewedFilms(manifest, directory), /Incomplete reviewed film collection/);
    await writeFile(join(directory, missing), "damaged film");
    await assert.rejects(verifyReviewedFilms(manifest, directory), /Film checksum mismatch for kanizsa-square/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
