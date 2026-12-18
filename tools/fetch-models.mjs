// Downloads realistic CC0 models (Poly Haven) and makes them light enough for
// a game: fewer triangles, smaller textures, one .glb each, in models/.
//
//   node tools/fetch-models.mjs            (everything in MODELS below)
//   node tools/fetch-models.mjs fir_tree_01 rock_09   (just these)
//
// Each entry: the Poly Haven name, the file to write, how many triangles to
// keep, and the largest texture size. Foliage keeps its leaf cards whole (the
// simplifier only reduces branches and trunks, and drops a share of cards).

import fs from 'node:fs/promises';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, flatten, join, center } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

/** [polyhaven name, output name, triangle budget, texture size] */
export const MODELS = [
  // Rocks and boulders
  ['rock_moss_set_01', 'rock_moss_a', 4000, 1024],
  ['rock_moss_set_02', 'rock_moss_b', 4000, 1024],
  ['rock_09', 'rock_a', 2500, 1024],
  ['namaqualand_boulder_02', 'boulder_red_a', 3500, 1024],
  ['namaqualand_boulder_04', 'boulder_red_b', 3500, 1024],
  ['coast_rocks_05', 'rock_coast_a', 4000, 1024],
  // Trees
  ['dead_tree_trunk_02', 'dead_trunk', 4000, 1024],
  ['tree_stump_01', 'stump', 2500, 1024],
  // Undergrowth
  ['shrub_01', 'shrub_a', 4000, 1024],
  ['shrub_02', 'shrub_b', 4000, 1024],
  ['shrub_04', 'shrub_c', 4000, 1024],
  ['fern_02', 'fern', 900, 512],
  ['rock_09', 'pebble', 300, 256],
  ['grass_medium_01', 'grass_clump', 1800, 512],
  ['grass_medium_02', 'grass_clump_b', 1800, 512],
  ['celandine_01', 'flowers_yellow', 1500, 512],
  ['dandelion_01', 'dandelion', 1200, 512],
  ['dry_branches_medium_01', 'dry_branches', 2000, 512],
  ['moss_01', 'moss', 1500, 512],
  // Camp
  ['stone_fire_pit', 'fire_pit', 3900, 1024],
  ['wooden_lantern_01', 'lantern', 4000, 1024],
];

const OUT = path.resolve('models');
const CACHE = path.resolve('node_modules/.cache/polyhaven');

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
async function download(url, file) {
  try {
    await fs.access(file);
    return; // (already downloaded)
  } catch {}
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
}

function triangles(doc) {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      n += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
    }
  return Math.round(n);
}

async function processOne([name, outName, budget, texSize], io) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${name}`);
  const entry = files.gltf['1k'].gltf;
  const dir = path.join(CACHE, name);
  const main = path.join(dir, path.basename(entry.url));
  await download(entry.url, main);
  await Promise.all(Object.entries(entry.include).map(([rel, f]) => download(f.url, path.join(dir, rel))));

  const doc = await io.read(main);
  const before = triangles(doc);
  await doc.transform(flatten(), join(), weld(), dedup());
  const after0 = triangles(doc);
  if (after0 > budget) {
    // Keep the outline: the simplifier collapses edges by least visible error first.
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: budget / after0, error: 0.02, lockBorder: true }));
    // A second, looser pass if foliage cards held it above budget.
    for (const error of [0.08, 0.3, 1]) {
      if (triangles(doc) <= budget * 1.3) break;
      await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: budget / triangles(doc), error }));
    }
  }
  await doc.transform(
    center({ pivot: 'below' }), // (origin at its foot, on the ground)
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texSize, texSize], quality: 82 }),
    prune(),
    dedup(),
  );
  const out = path.join(OUT, `${outName}.glb`);
  await io.write(out, doc);
  const size = (await fs.stat(out)).size;
  console.log(`${outName.padEnd(16)} ${String(before).padStart(9)} → ${String(triangles(doc)).padStart(6)} triangles, ${(size / 1024).toFixed(0).padStart(5)} KB`);
}

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;
const io = new NodeIO(fetch).registerExtensions(ALL_EXTENSIONS);
await fs.mkdir(OUT, { recursive: true });
const only = process.argv.slice(2);
for (const m of MODELS.filter((m) => !only.length || only.includes(m[0]) || only.includes(m[1]))) {
  try {
    await processOne(m, io);
  } catch (error) {
    console.warn(`${m[1]}: failed — ${error.message}`);
  }
}
