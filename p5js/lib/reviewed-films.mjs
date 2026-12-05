import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { P5JS_DIRECTORY, repositoryPath } from "./catalog.mjs";
import { landingClips } from "./landing-clips.mjs";

export const filmDirectory = resolve(P5JS_DIRECTORY, "films");
const indexName = "checksums.json";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

async function filesUnder(relative) {
  const entries = await readdir(repositoryPath(relative), { withFileTypes: true });
  const paths = [];
  for (const entry of entries) {
    const path = join(relative, entry.name);
    if (entry.isDirectory()) paths.push(...await filesUnder(path));
    else if (entry.isFile() && !entry.name.endsWith(".md")) paths.push(path);
  }
  return paths.sort();
}

async function hashFiles(paths) {
  const pairs = [];
  for (const path of paths) pairs.push([path, digest(await readFile(repositoryPath(path)))]);
  return digest(JSON.stringify(pairs));
}

// Keep shared rendering code, fonts and the pinned JS dependencies in the same
// fingerprint for every film. Each artwork contributes its own assets and settings.
async function sharedInputs() {
  return hashFiles([
    "p5js/package-lock.json", "p5js/lib/render.mjs", "p5js/lib/catalog.mjs",
    "p5js/lib/mp4.mjs", "p5js/artworks/shared.css", ...await filesUnder("p5js/artworks/shared")
  ]);
}

async function inputDigest(work, defaults, shared) {
  const artwork = await hashFiles(await filesUnder(dirname(work.entry)));
  return digest(JSON.stringify([shared, artwork, work.id, work.entry, work.canvas,
    work.render, defaults.fps, defaults.maxVideoSeconds]));
}

// Refresh only after the standard renderer has completed its entire selection.
export async function recordRenderedFilms(manifest, results) {
  await mkdir(filmDirectory, { recursive: true });
  const shared = await sharedInputs();
  const records = {};
  const works = landingClips(manifest);
  for (const [index, work] of works.entries()) {
    const path = repositoryPath(work.render.artifact);
    if (results[index]?.artifactPath !== path) throw new Error("Missing standard render for " + work.id);
    const bytes = await readFile(path);
    records[work.id] = { inputs: await inputDigest(work, manifest.defaults, shared), sha256: digest(bytes) };
    await writeFile(join(filmDirectory, basename(path)), bytes);
  }
  const names = new Set(works.map(work => basename(work.render.artifact)));
  for (const name of await readdir(filmDirectory)) {
    if (name.endsWith(".mp4") && !names.has(name)) await rm(join(filmDirectory, name));
  }
  const index = join(filmDirectory, indexName);
  await writeFile(index + ".tmp", JSON.stringify(records, null, 2) + "\n");
  await rename(index + ".tmp", index);
}

export async function verifyReviewedFilms(manifest, directory = filmDirectory) {
  const records = JSON.parse(await readFile(join(directory, indexName), "utf8"));
  const shared = await sharedInputs();
  const works = landingClips(manifest);
  const names = works.map(work => basename(work.render.artifact));
  const actual = (await readdir(directory)).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...names, indexName].sort()) ||
      Object.keys(records).length !== works.length) throw new Error("Incomplete reviewed film collection");
  for (const [i, work] of works.entries()) {
    const record = records[work.id];
    if (record?.inputs !== await inputDigest(work, manifest.defaults, shared))
      throw new Error("Stale film inputs for " + work.id + ". Run npm run render -- --landing.");
    if (record.sha256 !== digest(await readFile(join(directory, names[i]))))
      throw new Error("Film checksum mismatch for " + work.id);
  }
  return names;
}
