// Tests for the best-performer logic.
//
// These run against the compiled output in dist/, which is why `npm test`
// builds the server first.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rankAlgorithms, RANKING_WEIGHTS } from '../dist/lib/ranking.js';

/** Builds a result with only the fields the ranking actually reads. */
function result(id, { ratio, throughput, lossless = true, compressedBytes, originalBytes = 1000 }) {
  return {
    id,
    name: id.toUpperCase(),
    originalBytes,
    compressedBytes: compressedBytes ?? Math.round(originalBytes / ratio),
    compressionRatio: ratio,
    spaceSavingPercent: 100 * (1 - 1 / ratio),
    compressMs: 1,
    decompressMs: 1,
    compressThroughputMBps: throughput,
    decompressThroughputMBps: throughput,
    lossless,
    compressRuns: 1,
    decompressRuns: 1,
    details: {},
  };
}

test('names the algorithm with the highest ratio and the fastest one separately', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 1.8, throughput: 120 }),
    result('lzw', { ratio: 2.4, throughput: 40 }),
    result('lz77', { ratio: 3.1, throughput: 25 }),
  ]);

  assert.equal(verdict.bestByRatio, 'lz77');
  assert.equal(verdict.bestBySpeed, 'huffman');
});

test('weights ratio above speed when recommending', () => {
  // lz77 has the best ratio, huffman the best speed. With ratio weighted at
  // 0.7 the ratio winner also takes the recommendation.
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 1.8, throughput: 120 }),
    result('lzw', { ratio: 2.4, throughput: 40 }),
    result('lz77', { ratio: 3.1, throughput: 25 }),
  ]);

  assert.equal(verdict.recommended, 'lz77');
  assert.deepEqual(verdict.weights, { ratio: RANKING_WEIGHTS.ratio, speed: RANKING_WEIGHTS.speed });
});

test('a small ratio lead does not outweigh a large speed lead', () => {
  // huffman trails on ratio by a hair but is far faster, so once both are
  // normalised the weighted score goes to huffman.
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 2.0, throughput: 200 }),
    result('lzw', { ratio: 2.02, throughput: 10 }),
    result('lz77', { ratio: 2.01, throughput: 12 }),
  ]);

  assert.equal(verdict.bestByRatio, 'lzw');
  assert.equal(verdict.bestBySpeed, 'huffman');
  assert.equal(verdict.recommended, 'huffman');
});

test('scores are each algorithm as a fraction of the best', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 1.0, throughput: 10 }),
    result('lzw', { ratio: 2.0, throughput: 20 }),
    result('lz77', { ratio: 3.0, throughput: 30 }),
  ]);

  const byId = Object.fromEntries(verdict.scores.map((score) => [score.id, score]));
  const close = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: got ${actual}, expected ${expected}`);

  close(byId.lz77.ratioScore, 1, 'lz77 ratio');
  close(byId.lz77.speedScore, 1, 'lz77 speed');
  close(byId.lz77.overallScore, 1, 'lz77 overall');
  close(byId.lzw.ratioScore, 2 / 3, 'lzw ratio');
  close(byId.huffman.ratioScore, 1 / 3, 'huffman ratio');
});

test('never recommends an algorithm that failed its round-trip check', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 1.5, throughput: 100 }),
    result('lzw', { ratio: 1.6, throughput: 90 }),
    result('lz77', { ratio: 9.9, throughput: 500, lossless: false }),
  ]);

  assert.notEqual(verdict.recommended, 'lz77');
  assert.notEqual(verdict.bestByRatio, 'lz77');
  assert.match(verdict.summary, /round-trip/);
});

test('still returns a verdict when every algorithm scores identically', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 2, throughput: 50 }),
    result('lzw', { ratio: 2, throughput: 50 }),
    result('lz77', { ratio: 2, throughput: 50 }),
  ]);

  assert.ok(['huffman', 'lzw', 'lz77'].includes(verdict.recommended));
  for (const score of verdict.scores) {
    assert.equal(score.overallScore, 1);
  }
});

test('says so when the algorithms made the file bigger', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 0.99, throughput: 100, originalBytes: 1000, compressedBytes: 1010 }),
    result('lzw', { ratio: 0.8, throughput: 90, originalBytes: 1000, compressedBytes: 1250 }),
    result('lz77', { ratio: 0.9, throughput: 80, originalBytes: 1000, compressedBytes: 1111 }),
  ]);

  assert.match(verdict.summary, /larger/);
});

test('does not call a file "smaller" when every algorithm enlarged it', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 0.998, throughput: 18, originalBytes: 150000, compressedBytes: 150300 }),
    result('lzw', { ratio: 0.717, throughput: 9, originalBytes: 150000, compressedBytes: 209205 }),
    result('lz77', { ratio: 0.889, throughput: 12, originalBytes: 150000, compressedBytes: 168729 }),
  ]);

  assert.doesNotMatch(verdict.summary, /smaller/);
  assert.match(verdict.summary, /No algorithm could compress this file/);
  assert.match(verdict.summary, /0\.2% larger/);
});

test('still reports a win when only some algorithms enlarged the file', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 1.6, throughput: 30, originalBytes: 1000, compressedBytes: 625 }),
    result('lzw', { ratio: 0.9, throughput: 20, originalBytes: 1000, compressedBytes: 1111 }),
    result('lz77', { ratio: 1.2, throughput: 10, originalBytes: 1000, compressedBytes: 833 }),
  ]);

  assert.equal(verdict.recommended, 'huffman');
  assert.match(verdict.summary, /1\.60x smaller/);
  assert.match(verdict.summary, /LZW made the file larger/);
});

test('the summary counts however many methods ran, rather than assuming three', () => {
  const verdict = rankAlgorithms([
    result('huffman', { ratio: 0.99, throughput: 100, compressedBytes: 1010 }),
    result('lzw', { ratio: 0.8, throughput: 50, compressedBytes: 1250 }),
    result('lz77', { ratio: 0.9, throughput: 60, compressedBytes: 1111 }),
    result('hybrid', { ratio: 0.98, throughput: 70, compressedBytes: 1020 }),
  ]);
  assert.match(verdict.summary, /every one of the four/);
});
