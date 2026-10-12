// Tests for the curve fitting behind the benchmark's reading of the results.
//
// The fits are checked on synthetic timings with a known shape, so a wrong
// formula shows up as a wrong verdict rather than as a plausible-looking chart.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  analyseGrowth,
  chooseFitStart,
  classifyGrowth,
  fitModel,
  linearRegression,
} from '../dist/lib/complexity.js';

const SIZES = Array.from({ length: 14 }, (_, index) => 1024 * 2 ** index).slice(0, 13).concat(10 * 1024 * 1024);

/** Benchmark points whose compression time follows `timeOf(n)` microseconds. */
function points(timeOf, algorithm = 'huffman') {
  return SIZES.map((bytes) => {
    const timing = { medianUs: timeOf(bytes), minUs: timeOf(bytes), maxUs: timeOf(bytes), trials: 3, passesPerTrial: 1 };
    return { algorithm, bytes, compressedBytes: bytes / 2, lossless: true, compress: timing, decompress: timing };
  });
}

test('linear regression recovers a known line', () => {
  const fit = linearRegression([1, 2, 3, 4], [3, 5, 7, 9]);
  assert.ok(Math.abs(fit.slope - 2) < 1e-12);
  assert.ok(Math.abs(fit.intercept - 1) < 1e-12);
  assert.ok(Math.abs(fit.rSquared - 1) < 1e-12);
});

test('each model fits its own curve exactly', () => {
  const ns = [65536, 131072, 262144, 524288, 1048576];
  const shapes = {
    n: (n) => 0.02 * n + 40,
    'n log n': (n) => 0.001 * n * Math.log2(n) + 10,
    'n^2': (n) => 1e-9 * n * n + 5,
  };
  for (const [model, shape] of Object.entries(shapes)) {
    const fit = fitModel(model, ns, ns.map(shape));
    assert.ok(fit.relativeError < 1e-9, `${model} should fit itself, error ${fit.relativeError}`);
    assert.ok(fit.rSquared > 0.999999);
  }
});

test('a negative intercept is refitted through the origin', () => {
  const ns = [10, 20, 40, 80];
  const fit = fitModel('n', ns, [5, 15, 35, 75]);
  assert.equal(fit.intercept, 0);
  assert.ok(fit.slope > 0);
});

test('linear timings are read as linear, with an exponent of 1', () => {
  const analysis = analyseGrowth('lz77', 'compress', points((n) => 0.03 * n + 50, 'lz77'));
  assert.ok(Math.abs(analysis.exponent - 1) < 0.02, `exponent ${analysis.exponent}`);
  assert.equal(analysis.classification, 'linear');
  assert.equal(analysis.bestModel, 'n');
  assert.equal(analysis.fitFromBytes, 64 * 1024);
  assert.match(analysis.interpretation, /matches the theory/);
});

test('n log n timings are not mistaken for linear', () => {
  const analysis = analyseGrowth('lzw', 'compress', points((n) => 0.002 * n * Math.log2(n), 'lzw'));
  assert.equal(analysis.bestModel, 'n log n');
  assert.notEqual(analysis.classification, 'linear');
  // Time per byte rises by exactly what n log n predicts.
  assert.ok(Math.abs(analysis.perByteGrowth - analysis.nLogNPerByteGrowth) < 1e-9);
});

test('quadratic timings are flagged as clearly above linear', () => {
  const analysis = analyseGrowth('huffman', 'decompress', points((n) => 1e-7 * n * n + 10));
  assert.equal(analysis.bestModel, 'n^2');
  assert.equal(analysis.classification, 'superlinear');
  assert.ok(analysis.exponent > 1.8);
});

test('classification thresholds', () => {
  assert.equal(classifyGrowth(0.8, 0.5, 1.4), 'sublinear');
  assert.equal(classifyGrowth(1.01, 1.05, 1.45), 'linear');
  assert.equal(classifyGrowth(1.08, 1.5, 1.45), 'slightly-superlinear');
  assert.equal(classifyGrowth(1.6, 4, 1.45), 'superlinear');
});

test('the fit range starts at 64 KB when there are enough points above it', () => {
  assert.equal(chooseFitStart(SIZES), 64 * 1024);
  // A short run falls back to its upper half.
  assert.equal(chooseFitStart([1024, 2048, 4096, 8192, 16384]), 4096);
});
