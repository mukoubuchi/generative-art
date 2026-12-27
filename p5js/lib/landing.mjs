import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { P5JS_DIRECTORY, REPOSITORY_ROOT } from "./catalog.mjs";
import { publicSource } from "./citation.mjs";
import { artworkHref, buildStamp, EPIGRAPH, escapeHtml, quoteFor, thumbnailHref } from "./gallery.mjs";
import selection from "../landing/selection.json" with { type: "json" };

import { THUMBNAIL_HINT_SCALE } from "./render.mjs";
import { landingClips } from "./landing-clips.mjs";

function credit(quote) {
  return "—\u00a0" + quote.author + ", " + publicSource(quote);
}

function scriptData(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

export async function buildLanding(root, manifest, quotes, stamp, thumbnailWidth) {
  const source = resolve(P5JS_DIRECTORY, "landing");
  const directory = resolve(root, selection.path);
  await mkdir(directory, { recursive: true });
  for (const file of ["fonts", "guide.css", "exhibition.css", "exhibition.js", "roll.css", "roll.js", "player.js", "star.html", "turn-legend.js", "star-cursor.js", "sketch-frame.js", "button-score.js"]) {
    await cp(resolve(source, file), resolve(directory, file), { recursive: true });
  }
  // Keep the original gallery's notices in place and ship the two additional
  // font licenses beside the files they cover. Both come from the repository notice.
  const notices = await readFile(resolve(REPOSITORY_ROOT, "THIRD_PARTY_LICENSES"), "utf8");
  const section = /\n--- Landing page fonts ---\n([\s\S]+?)--- End of landing page fonts ---\n/u;
  const match = section.exec(notices);
  if (!match) throw new Error("Missing landing page font licenses");
  await writeFile(resolve(root, "THIRD_PARTY_LICENSES"), notices.replace(section, ""));
  await writeFile(resolve(directory, "THIRD_PARTY_LICENSES"), match[1]);
  const clips = new Map(landingClips(manifest).map(work => [work.id, "clips/" + basename(work.render.artifact)]));
  const catalogue = manifest.artworks.map(art => {
    const quote = quoteFor(art, quotes);
    const width = Math.min(thumbnailWidth, art.canvas.width);
    const height = Math.round(art.canvas.height * (width / art.canvas.width));
    return { id: art.id, title: art.title, quote: quote.text, source: credit(quote),
      width, height, clip: clips.get(art.id), durationSeconds: art.render.durationSeconds,
      src: "../" + thumbnailHref(art), url: "../" + artworkHref(art) };
  });
  const ids = new Set(catalogue.map(work => work.id));
  const categories = Object.fromEntries(Object.entries(selection.categories)
    .map(([name, members]) => [name, members.filter(id => ids.has(id))]));
  const first = catalogue.find(work => work.id === selection.representatives.all) ?? catalogue[0];
  const representatives = { all: first.id };
  for (const [name, members] of Object.entries(categories)) {
    if (members.length) representatives[name] = members.includes(selection.representatives[name])
      ? selection.representatives[name] : members[0];
  }
  const cover = [...new Set([first.id, ...selection.selections.flat().filter(id => ids.has(id))])];
  const filters = Object.keys(selection.categories).map(name =>
    `<button type="button" class="filter-option" data-filter="${name}" aria-pressed="false" aria-controls="sheet-grid"><span class="filter-mark" aria-hidden="true"></span>${name}</button>`);
  const fields = {
    count: catalogue.length, title: escapeHtml(first.title), quote: escapeHtml(first.quote), image: first.src,
    epigraph: escapeHtml(EPIGRAPH.text), epigraphSource: escapeHtml(credit(EPIGRAPH)),
    canonical: escapeHtml(manifest.defaults.siteBaseUrl + selection.path + "/"),
    hintScale: THUMBNAIL_HINT_SCALE, build: buildStamp(stamp), filters: filters.join("\n"),
    catalogue: scriptData(catalogue), curation: scriptData({ categories, representatives, cover, liveArtwork: selection.liveArtwork })
  };
  const template = await readFile(resolve(source, "page.html"), "utf8");
  await writeFile(resolve(directory, "index.html"), template.replace(/\{\{(\w+)\}\}/gu, (_, key) => fields[key]));
}
