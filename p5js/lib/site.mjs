import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { P5JS_DIRECTORY, REPOSITORY_ROOT } from "./catalog.mjs";
import {
  VENDOR_THREE,
  artworkHref,
  buildStamp,
  canvasSizeProperties,
  SHARE_DIRECTORY,
  escapeHtml,
  renderArtworkHead,
  renderArtworkNav,
  renderIndexPage,
  renderSitemap,
  shareImageHref
} from "./gallery.mjs";
import { buildLanding } from "./landing.mjs";
import { filmDirectory, verifyReviewedFilms } from "./reviewed-films.mjs";
import selection from "../landing/selection.json" with { type: "json" };
import { renderThumbnails } from "./render.mjs";

export const SITE_DIRECTORY = resolve(REPOSITORY_ROOT, "site");
export const THUMBNAIL_WIDTH = 640;

/**
 * Files copied verbatim into the site, as [source, destination] relative to the repository
 * root and the site root. The artwork tree keeps its repository path, which is what makes a
 * page's URL on the deployed site the same as its manifest entry.
 */
const COPIES = [
  ["p5js/artworks", "p5js/artworks"],
  ["p5js/gallery/gallery.css", "assets/gallery.css"],
  ["p5js/gallery/gallery.js", "assets/gallery.js"],
  ["p5js/gallery/character.js", "assets/character.js"],
  ["p5js/gallery/character-3d.js", "assets/character-3d.js"],
  ["p5js/gallery/character", "assets/character"],
  ["LICENSE", "LICENSE"]
];

/** The library is not in the repository, so it is taken from the pinned npm copy. */
const VENDOR_SOURCE = resolve(P5JS_DIRECTORY, "node_modules/p5/lib/p5.min.js");
const VENDOR_DESTINATION = "p5js/vendor/p5.min.js";

/**
 * three.js, likewise from the pinned npm copy, and likewise served from this site rather
 * than a content network.
 *
 * Five files, not one. The minified build imports its own core by relative path, and the
 * glTF loader — which is distributed as source, not as a build — imports two helpers the
 * same way. So the layout under `examples/jsm` has to survive the copy: flattening it
 * breaks the loader's own imports.
 */
export const VENDOR_THREE_FILES = [
  ["build/three.module.min.js", "three.module.min.js"],
  ["build/three.core.min.js", "three.core.min.js"],
  ["examples/jsm/loaders/GLTFLoader.js", "loaders/GLTFLoader.js"],
  ["examples/jsm/utils/BufferGeometryUtils.js", "utils/BufferGeometryUtils.js"],
  ["examples/jsm/utils/SkeletonUtils.js", "utils/SkeletonUtils.js"]
];

/** The element every artwork page hands its canvas to, and the anchor both additions use. */
const ARTWORK_MAIN = '<main id="artwork">';

/**
 * Where the build's marker goes. The first line of every page's head, which is the one piece
 * of markup all thirty-eight share and the one no artwork has a reason to move.
 */
const HEAD_ANCHOR = '<meta charset="utf-8">';

/**
 * Gives each copied artwork page its way back to the gallery and on to its source, and
 * tells its stylesheet the size the artwork was drawn at.
 *
 * Done here, on the copy, rather than in the artwork pages themselves: both are derived
 * from the manifest, so they cannot drift from the gallery's links or from the size the
 * canvas is actually created at, and the pages stay what they are in the repository — a
 * canvas and the sketch that fills it. Nothing else is added to the page's body: it shows
 * the artwork alone, and the quotation's attribution lives on the gallery card and in the
 * post. The head is the one other place it goes, for search engines and link previews, and
 * the page's title, which a browser shows on its tab, gains the site's name (see
 * `renderArtworkHead`).
 *
 * The markup is written into the file rather than added by a script on load, because it has
 * to survive a reader with scripting turned off, who is exactly the reader most likely to
 * be looking at a page that never drew anything — and because a canvas that is fitted to
 * the screen only once a script has run is a canvas that is cut off until it does.
 *
 * A page that does not carry the element stops the build rather than being passed over. A
 * page silently missing its size is a page a phone shows the corner of. The same is now
 * true of the head: a page without the build's marker is a page that cannot be told apart
 * from a copy of itself left over in a cache, and a check that cannot tell those apart is a
 * check that measures whichever of them it is handed. And of the title: a page whose title
 * is not the manifest's name for it would be described to search engines as one work while
 * showing another.
 */
async function prepareArtworkPages(directory, manifest, quoteCatalog, build) {
  for (const artwork of manifest.artworks) {
    const page = resolve(directory, artworkHref(artwork), "index.html");
    const html = await readFile(page, "utf8");
    const title = `<title>${escapeHtml(artwork.title)}</title>`;
    if (!html.includes("</body>")) {
      throw new Error(`${artwork.id} has no body to add its navigation to.`);
    }
    if (!html.includes(ARTWORK_MAIN)) {
      throw new Error(`${artwork.id} has no ${ARTWORK_MAIN} to hand its canvas size to.`);
    }
    if (!html.includes(HEAD_ANCHOR)) {
      throw new Error(`${artwork.id} has no ${HEAD_ANCHOR} to stamp the build onto.`);
    }
    if (!html.includes(title)) {
      throw new Error(`${artwork.id} has no ${title} matching its manifest title.`);
    }
    const stamped = html
      .replace(HEAD_ANCHOR, `${HEAD_ANCHOR}\n    ${buildStamp(build)}`)
      .replace(title, renderArtworkHead(manifest, quoteCatalog, artwork));
    const sized = stamped.replace(
      ARTWORK_MAIN,
      `<main id="artwork" style="${canvasSizeProperties(artwork)}">`
    );
    await writeFile(page, sized.replace("</body>", `${renderArtworkNav(manifest, artwork)}\n  </body>`), "utf8");
  }
}

async function removeSiteDirectory(directory) {
  // Only ever the build output, never a path that happens to be passed in.
  if (directory !== SITE_DIRECTORY || basename(directory) !== "site") {
    throw new Error(`Refusing to clean a directory that is not the site build: ${directory}`);
  }
  await rm(directory, { recursive: true, force: true });
}

async function buildLandingClips(root, manifest) {
  const landing = resolve(root, selection.path);
  const destination = resolve(landing, "clips");
  const names = await verifyReviewedFilms(manifest);
  const staging = await mkdtemp(resolve(landing, ".clips-"));
  try {
    for (const name of names) await cp(resolve(filmDirectory, name), resolve(staging, name));
    await mkdir(destination, { recursive: true });
    for (const name of names) await rename(resolve(staging, name), resolve(destination, name));
    for (const name of await readdir(destination)) {
      if (name.endsWith(".mp4") && !names.includes(name)) await rm(resolve(destination, name));
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function buildSite(manifest, quoteCatalog, options = {}) {
  const directory = options.directory ?? SITE_DIRECTORY;
  if (options.clean) {
    await removeSiteDirectory(directory);
  }
  await mkdir(directory, { recursive: true });

  await writeFile(
    resolve(directory, "index.html"),
    renderIndexPage(manifest, quoteCatalog, options.build),
    "utf8"
  );

  for (const [source, destination] of COPIES) {
    const target = resolve(directory, destination);
    await mkdir(dirname(target), { recursive: true });
    await cp(resolve(REPOSITORY_ROOT, source), target, { recursive: true });
  }

  await prepareArtworkPages(directory, manifest, quoteCatalog, options.build);
  await buildLanding(directory, manifest, quoteCatalog, options.build, options.thumbnailWidth ?? THUMBNAIL_WIDTH);
  await writeFile(resolve(directory, "sitemap.xml"), renderSitemap(manifest), "utf8");

  const vendorTarget = resolve(directory, VENDOR_DESTINATION);
  await mkdir(dirname(vendorTarget), { recursive: true });
  await cp(VENDOR_SOURCE, vendorTarget);

  for (const [source, destination] of VENDOR_THREE_FILES) {
    const target = resolve(directory, VENDOR_THREE, destination);
    await mkdir(dirname(target), { recursive: true });
    await cp(resolve(P5JS_DIRECTORY, "node_modules/three", source), target);
  }

  const thumbnails = options.thumbnails === false
    ? []
    : await renderThumbnails(
      manifest,
      manifest.artworks,
      resolve(directory, "thumbnails"),
      options.thumbnailWidth ?? THUMBNAIL_WIDTH,
      resolve(directory, SHARE_DIRECTORY)
    );

  // Each artwork page's share card names its picture by `shareImageHref`, and the renderer
  // names the file it writes by itself. The two are held to one path here, so that a page
  // cannot go out pointing its share card at a picture the build did not write.
  for (const result of thumbnails) {
    const artwork = manifest.artworks.find((candidate) => candidate.id === result.id);
    if (result.share?.path !== resolve(directory, shareImageHref(artwork))) {
      throw new Error(`${result.id}: its share card names a picture the build did not write.`);
    }
  }

  if (options.clips ?? (options.thumbnails !== false)) {
    await buildLandingClips(directory, manifest);
  }
  return { directory, thumbnails: thumbnails.length, shareImages: thumbnails.length };
}
