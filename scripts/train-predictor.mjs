// Trains the best-method predictor and picks the smart codec's split
// threshold, from real measurements on real files.
//
//   node scripts/train-predictor.mjs --tune <dir> [--tune <dir>] --test <dir> [--test <dir>] [--write]
//
// Nothing here is typed in by hand. For every file in the given folders the
// engine itself measures, region by region, four cheap features and the
// compressed size each method really produces (`compression-engine
// blockstats`, `compression-engine segment`). This script only reads those
// measurements and:
//
// 1. Trains a small decision tree (at most three questions deep) that picks a
//    method from the four features. It is "cost-aware": it is built to lose as
//    few bytes as possible against the best method, not merely to be right
//    most often, so a wrong pick that costs 3 bytes counts for less than one
//    that costs 3 KB. Every file counts equally, however large it is.
//
// 2. Tests the tree honestly with grouped cross-validation: the files are
//    split into six groups, and each group is predicted by a tree trained on
//    the other five, so every number reported is for files the tree never saw.
//    The old hand-written rule (under 10% repeats means Huffman, otherwise
//    LZ77 + Huffman) and "always LZ77 + Huffman" are scored the same way.
//
// 3. Picks the smart codec's split threshold using only the --tune folders,
//    then reports what that threshold does on the --test folders, which played
//    no part in choosing it.
//
// With --write, the final tree (trained on every file) and the threshold are
// written to engine/include/predictor_model.hpp, and the report to
// docs/PREDICTOR_TRAINING.md. Rebuild the engine afterwards.

import { execFile } from 'node:child_process';
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureEngine } from './build-engine.mjs';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const METHODS = ['huffman', 'lzw', 'lz77', 'hybrid'];
const METHOD_NUMBER = { stored: 0, huffman: 1, lzw: 2, lz77: 3, hybrid: 4 };
const METHOD_NAME = { stored: 'Stored', huffman: 'Huffman', lzw: 'LZW', lz77: 'LZ77', hybrid: 'LZ77 + Huffman' };
const FEATURES = ['entropy', 'repeatRate', 'textShare', 'zeroShare'];
const FEATURE_NAME = ['entropy', 'repeat rate', 'text share', 'zero-byte share'];

const REGION_BYTES = 256 * 1024;
const MAX_DEPTH = 3;
const FOLDS = 6;
const SPLIT_GRID = [512, 1024, 2048, 4096];
const MIN_PART_GRID = [0, 32 * 1024, 64 * 1024, 128 * 1024];
const CUT_GRID = SPLIT_GRID.flatMap((split) => MIN_PART_GRID.map((minPart) => ({ split, minPart, key: `${split}/${minPart}` })));
const PART_FRAMING = 9;
const SMART_PROLOGUE = 12;
const NO_SPLIT = 4_000_000_000;

// ---------------------------------------------------------------- arguments

const args = process.argv.slice(2);
const tuneDirs = [];
const testDirs = [];
let write = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--tune') tuneDirs.push(args[++i]);
  else if (args[i] === '--test') testDirs.push(args[++i]);
  else if (args[i] === '--write') write = true;
  else {
    console.error(`unknown argument: ${args[i]}`);
    process.exit(2);
  }
}
if (tuneDirs.length === 0 || testDirs.length === 0) {
  console.error('usage: node scripts/train-predictor.mjs --tune <dir> --test <dir> [--write]');
  process.exit(2);
}

// ---------------------------------------------------------------- measuring

function filesIn(directory) {
  return readdirSync(directory)
    .map((name) => join(directory, name))
    .filter((path) => statSync(path).isFile())
    .sort();
}

const enginePath = ensureEngine();

function engineLines(...engineArgs) {
  return new Promise((resolve, reject) => {
    execFile(enginePath, engineArgs, { encoding: 'utf8', maxBuffer: 1 << 30 }, (failure, stdout, stderr) => {
      if (failure) {
        reject(new Error(`engine ${engineArgs.join(' ')} failed: ${stderr || failure.message}`));
        return;
      }
      resolve(stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line)));
    });
  });
}

const files = [
  ...tuneDirs.flatMap((dir) => filesIn(dir).map((path) => ({ path, set: 'tune' }))),
  ...testDirs.flatMap((dir) => filesIn(dir).map((path) => ({ path, set: 'test' }))),
];

console.error(`measuring ${files.length} files...`);
let measured = 0;
async function measure(file) {
  file.name = basename(file.path);
  file.regions = await engineLines('blockstats', file.path, String(REGION_BYTES));
  file.whole = (await engineLines('segment', file.path, String(NO_SPLIT), '0'))[0];
  file.parts = {};
  for (const cut of CUT_GRID) {
    file.parts[cut.key] = await engineLines('segment', file.path, String(cut.split), String(cut.minPart));
  }
  measured += 1;
  if (measured % 10 === 0) console.error(`  ${measured} of ${files.length}`);
}
// Largest files first, so one big file does not finish alone at the end.
const queue = [...files].sort((a, b) => statSync(b.path).size - statSync(a.path).size);
await Promise.all(
  Array.from({ length: Math.max(1, availableParallelism()) }, async () => {
    while (queue.length > 0) await measure(queue.shift());
  }),
);

// ---------------------------------------------------------------- the tree

const bestSize = (sizes) => Math.min(...METHODS.map((m) => sizes[m]));
const bestMethod = (sizes) => METHODS.reduce((best, m) => (sizes[m] < sizes[best] ? m : best), 'hybrid');

/** Training rows: one per region, weighted so that every file counts once. */
function rowsFor(trainingFiles) {
  return trainingFiles.flatMap((file) =>
    file.regions.map((region) => ({
      x: FEATURES.map((f) => region[f]),
      // Bytes lost by each method against the best one, as a share of the region.
      loss: METHODS.map((m) => (region.sizes[m] - bestSize(region.sizes)) / region.bytes),
      weight: 1 / file.regions.length,
    })),
  );
}

function leafFor(rows) {
  const cost = METHODS.map((_, m) => rows.reduce((sum, row) => sum + row.weight * row.loss[m], 0));
  // Ties go to LZ77 + Huffman, the method that wins most often.
  let method = METHODS.indexOf('hybrid');
  for (let m = 0; m < METHODS.length; m++) if (cost[m] < cost[method] - 1e-12) method = m;
  return { method, cost: cost[method], weight: rows.reduce((s, r) => s + r.weight, 0) };
}

function grow(rows, depth, minWeight) {
  const leaf = leafFor(rows);
  if (depth === MAX_DEPTH) return { leaf: leaf.method };
  let best = null;
  for (let f = 0; f < FEATURES.length; f++) {
    const values = [...new Set(rows.map((row) => row.x[f]))].sort((a, b) => a - b);
    const step = Math.max(1, Math.floor(values.length / 64));
    for (let i = step; i < values.length; i += step) {
      const threshold = Number(((values[i - 1] + values[i]) / 2).toPrecision(4));
      const left = rows.filter((row) => row.x[f] < threshold);
      const right = rows.filter((row) => row.x[f] >= threshold);
      if (left.length === 0 || right.length === 0) continue;
      const l = leafFor(left);
      const r = leafFor(right);
      if (l.weight < minWeight || r.weight < minWeight) continue;
      const cost = l.cost + r.cost;
      if (!best || cost < best.cost) best = { f, threshold, cost, left, right };
    }
  }
  // A question is only kept if it saves at least 0.01% of a file's worth of bytes.
  if (!best || leaf.cost - best.cost < 1e-4) return { leaf: leaf.method };
  return {
    feature: best.f,
    threshold: best.threshold,
    left: grow(best.left, depth + 1, minWeight),
    right: grow(best.right, depth + 1, minWeight),
  };
}

function train(trainingFiles) {
  // A leaf must stand for at least two files' worth of data.
  return grow(rowsFor(trainingFiles), 0, 2);
}

function predict(tree, features) {
  let node = tree;
  while (node.leaf === undefined) {
    node = features[FEATURES[node.feature]] < node.threshold ? node.left : node.right;
  }
  return METHODS[node.leaf];
}

const oldRule = (features) => (features.repeatRate < 0.1 ? 'huffman' : 'hybrid');
const alwaysHybrid = () => 'hybrid';

function describe(node, indent = '') {
  if (node.leaf !== undefined) return `${indent}-> ${METHOD_NAME[METHODS[node.leaf]]}\n`;
  const name = FEATURE_NAME[node.feature];
  return (
    `${indent}if ${name} < ${node.threshold}:\n${describe(node.left, indent + '    ')}` +
    `${indent}else:\n${describe(node.right, indent + '    ')}`
  );
}

// ---------------------------------------------------------------- scoring

function scoreFiles(testFiles, chooser) {
  const score = { regions: 0, regionsRight: 0, bytes: 0, best: 0, lost: 0, files: 0, filesRight: 0 };
  for (const file of testFiles) {
    for (const region of file.regions) {
      const pick = chooser(file, region);
      score.regions += 1;
      if (pick === bestMethod(region.sizes)) score.regionsRight += 1;
      score.best += bestSize(region.sizes);
      score.lost += region.sizes[pick] - bestSize(region.sizes);
    }
    score.files += 1;
    if (chooser(file, file.whole) === bestMethod(file.whole.sizes)) score.filesRight += 1;
  }
  return score;
}

// Grouped cross-validation: each file is predicted by a tree that never saw it.
const folds = Array.from({ length: FOLDS }, () => []);
files.forEach((file, index) => folds[index % FOLDS].push(file));
const treeForFile = new Map();
for (let k = 0; k < FOLDS; k++) {
  const tree = train(folds.filter((_, j) => j !== k).flat());
  for (const file of folds[k]) treeForFile.set(file, tree);
}

const scores = {
  'Trained tree': scoreFiles(files, (file, features) => predict(treeForFile.get(file), features)),
  'Old hand-written rule': scoreFiles(files, (_, features) => oldRule(features)),
  'Always LZ77 + Huffman': scoreFiles(files, () => alwaysHybrid()),
};

// ---------------------------------------------------------------- threshold

/** Size of a file under the smart codec with one pair of settings, with a given chooser. */
function smartSize(file, key, chooser) {
  return (
    SMART_PROLOGUE +
    file.parts[key].reduce((sum, part) => {
      const method = chooser(file, part);
      return sum + Math.min(part.sizes[method], part.sizes.stored) + PART_FRAMING;
    }, 0)
  );
}

const tuneFiles = files.filter((file) => file.set === 'tune');
const testFiles = files.filter((file) => file.set === 'test');
const cvChooser = (file, features) => predict(treeForFile.get(file), features);

const thresholdRows = CUT_GRID.map((cut) => {
  const total = (group) => group.reduce((sum, file) => sum + smartSize(file, cut.key, cvChooser), 0);
  const parts = (group) => group.reduce((sum, file) => sum + file.parts[cut.key].length, 0);
  // Files the cutting made larger than the best single method, by more than 1%.
  const worse = (group) =>
    group.filter((file) => smartSize(file, cut.key, cvChooser) > 1.01 * bestSize(file.whole.sizes)).length;
  return {
    ...cut,
    tune: total(tuneFiles),
    test: total(testFiles),
    tuneParts: parts(tuneFiles),
    testParts: parts(testFiles),
    tuneWorse: worse(tuneFiles),
    testWorse: worse(testFiles),
  };
});
const chosen = thresholdRows.reduce((best, row) => (row.tune < best.tune ? row : best));

const sumBestSingle = (group) => group.reduce((sum, file) => sum + bestSize(file.whole.sizes), 0);
const sumOriginal = (group) => group.reduce((sum, file) => sum + file.whole.sizes.stored, 0);

// ---------------------------------------------------------------- report

const percent = (value) => `${(value * 100).toFixed(1)}%`;
const signed = (value) => `${value > 0 ? '+' : ''}${(value * 100).toFixed(2)}%`;
const finalTree = train(files);
const regionCount = files.reduce((sum, file) => sum + file.regions.length, 0);

let report = '';
const say = (line = '') => {
  report += `${line}\n`;
};

say('# Predictor training report');
say();
say('Written by `scripts/train-predictor.mjs`. Every figure below was measured by the engine on the files listed; rerun the script to reproduce it.');
say();
say(`- Tuning files: ${tuneFiles.length} (${tuneDirs.map((d) => basename(d)).join(', ')}), ${(sumOriginal(tuneFiles) / 1e6).toFixed(1)} MB`);
say(`- Test files: ${testFiles.length} (${testDirs.map((d) => basename(d)).join(', ')}), ${(sumOriginal(testFiles) / 1e6).toFixed(1)} MB`);
say(`- Regions of ${REGION_BYTES / 1024} KB measured: ${regionCount}`);
say();
say('## Which method wins, predicted before running anything');
say();
say(`Grouped ${FOLDS}-fold cross-validation over all ${files.length} files: every prediction below was made by a tree that had not seen that file.`);
say();
say('| Rule | Regions right | Bytes lost vs best | Whole files right |');
say('|---|---|---|---|');
for (const [name, s] of Object.entries(scores)) {
  say(`| ${name} | ${s.regionsRight} of ${s.regions} (${percent(s.regionsRight / s.regions)}) | ${signed(s.lost / s.best)} | ${s.filesRight} of ${s.files} (${percent(s.filesRight / s.files)}) |`);
}
say();
say('## Where to cut: the smart codec\'s settings');
say();
say('Two settings: the estimated saving (in bytes) a window must offer before a new part starts, and the smallest part that may be cut off. They were chosen using the tuning files only, then checked on the test files.');
say();
say(`Sizes are totals relative to the best single method on each whole file (${sumBestSingle(tuneFiles)} bytes for tuning, ${sumBestSingle(testFiles)} for test): below 100% means smart is smaller. "Worse" counts files that came out more than 1% larger than their best single method.`);
say();
say('| Saving needed | Smallest part | Parts (tuning) | Tuning size | Worse (tuning) | Parts (test) | Test size | Worse (test) |');
say('|---|---|---|---|---|---|---|---|');
for (const row of thresholdRows) {
  const mark = row === chosen ? ' **chosen**' : '';
  say(`| ${row.split}${mark} | ${row.minPart / 1024} KB | ${row.tuneParts} | ${percent(row.tune / sumBestSingle(tuneFiles))} | ${row.tuneWorse} | ${row.testParts} | ${percent(row.test / sumBestSingle(testFiles))} | ${row.testWorse} |`);
}
say();
say('## The final tree');
say();
say(`Trained on all ${files.length} files. This is what the engine runs.`);
say();
say('```');
report += describe(finalTree);
say('```');
say();
say('## Files');
say();
for (const file of files) say(`- ${file.set}: ${file.name} (${file.whole.sizes.stored} bytes)`);

console.log(report);

// ---------------------------------------------------------------- writing

if (write) {
  const nodes = [];
  const flatten = (node) => {
    const index = nodes.length;
    nodes.push(null);
    if (node.leaf !== undefined) {
      nodes[index] = `    {-1, 0.0, -1, -1, ${METHOD_NUMBER[METHODS[node.leaf]]}},`;
    } else {
      const left = flatten(node.left);
      const right = flatten(node.right);
      nodes[index] = `    {${node.feature}, ${node.threshold}, ${left}, ${right}, 0},`;
    }
    return index;
  };
  flatten(finalTree);

  const trainedOn = `${files.length} files (${tuneFiles.length} Silesia corpus, ${testFiles.length} everyday), ${regionCount} regions`;
  const header = `// Generated by scripts/train-predictor.mjs. Do not edit by hand: rerun the
// script to retrain. docs/PREDICTOR_TRAINING.md has the report it wrote.
#pragma once

#include <cstddef>
#include <cstdint>

namespace clab {

// A node tests one feature (0 entropy, 1 repeat rate, 2 text share, 3 zero
// share): below the threshold goes left, otherwise right. A leaf has
// feature -1 and names a block method (1 Huffman ... 4 LZ77 + Huffman).
struct PredictorNode {
    int8_t feature;
    double threshold;
    int16_t left;
    int16_t right;
    uint8_t method;
};

inline constexpr PredictorNode kPredictorTree[] = {
${nodes.join('\n')}
};

// Where the smart codec starts a new part: when giving a 16 KB window its own
// byte statistics is estimated to save at least this many bytes, and the part
// so far is at least the minimum size. Chosen on the tuning files; see the report.
inline constexpr double kTrainedSplitSavingBytes = ${chosen.split}.0;
inline constexpr size_t kTrainedMinPartBytes = ${chosen.minPart};

inline constexpr const char* kPredictorTrainedOn = "${trainedOn}";

}  // namespace clab
`;
  writeFileSync(join(repositoryRoot, 'engine', 'include', 'predictor_model.hpp'), header);
  writeFileSync(join(repositoryRoot, 'docs', 'PREDICTOR_TRAINING.md'), report);
  console.error('wrote engine/include/predictor_model.hpp and docs/PREDICTOR_TRAINING.md; rebuild the engine');
}
