// End-to-end tests for the API: a real upload, through the real C++ engine,
// into the history and back out again. Nothing is stubbed.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

// The history is a file on disk, so point it at a scratch directory before
// anything imports the store.
const temporaryDataDirectory = await mkdtemp(join(tmpdir(), 'compression-lab-test-'));
process.env.DATA_DIR = temporaryDataDirectory;

const { createApp } = await import('../dist/app.js');

let server;
let baseUrl;

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(temporaryDataDirectory, { recursive: true, force: true });
});

async function uploadFile(contents, fileName = 'sample.txt') {
  const form = new FormData();
  form.set('file', new Blob([contents]), fileName);
  const response = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form });
  return { response, body: await response.json().catch(() => null) };
}

test('health reports a built engine and its limits', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);

  const health = await response.json();
  assert.equal(health.engineBuilt, true, 'the engine must be built before the tests run');
  assert.equal(health.status, 'ok');
  assert.deepEqual(health.algorithms, ['huffman', 'lzw', 'lz77', 'hybrid', 'adaptive', 'smart']);
  assert.ok(health.maxUploadBytes > 0);
});

test('compressing a real file returns measured results for every method', async () => {
  const repetitiveText = 'the lazy dog sleeps while the quick fox runs. '.repeat(400);
  const { response, body: run } = await uploadFile(repetitiveText, 'prose.txt');

  assert.equal(response.status, 201);
  assert.equal(run.fileName, 'prose.txt');
  assert.equal(run.file.bytes, repetitiveText.length);
  assert.equal(run.file.histogram.length, 256);
  assert.ok(run.file.shannonEntropyBitsPerByte > 0);

  assert.equal(run.algorithms.length, 6);
  for (const algorithm of run.algorithms) {
    assert.equal(algorithm.lossless, true, `${algorithm.id} must round-trip exactly`);
    assert.equal(algorithm.error, undefined);
    assert.equal(algorithm.originalBytes, repetitiveText.length);
    assert.ok(algorithm.compressedBytes > 0);
    assert.ok(algorithm.compressMs > 0, `${algorithm.id} should report a real timing`);
    assert.ok(algorithm.compressRuns >= 1);
    // This text repeats heavily, so every algorithm should shrink it.
    assert.ok(
      algorithm.compressionRatio > 1,
      `${algorithm.id} should compress repetitive text, got ${algorithm.compressionRatio}`,
    );
  }

  assert.ok(['huffman', 'lzw', 'lz77', 'hybrid', 'adaptive', 'smart'].includes(run.verdict.recommended));
  assert.ok(run.verdict.summary.length > 0);
  // A dictionary coder should beat a per-byte entropy coder on text this
  // repetitive. If this ever fails, something is wrong with the codecs.
  assert.notEqual(run.verdict.bestByRatio, 'huffman');
});

test('the ratio reported matches the sizes reported', async () => {
  const { body: run } = await uploadFile('abcabcabcabc'.repeat(200), 'ratios.txt');
  for (const algorithm of run.algorithms) {
    const expected = algorithm.originalBytes / algorithm.compressedBytes;
    assert.ok(
      Math.abs(algorithm.compressionRatio - expected) < 0.001,
      `${algorithm.id}: ratio ${algorithm.compressionRatio} does not match sizes`,
    );
  }
});

test('incompressible data is reported honestly rather than flattered', async () => {
  // Random bytes have no structure for any of these algorithms to exploit, so
  // the output should be at least as large as the input.
  const random = Buffer.alloc(120_000);
  for (let index = 0; index < random.length; index += 1) {
    random[index] = (index * 1103515245 + 12345) >>> 16 & 0xff;
  }
  const { body: run } = await uploadFile(random, 'noise.bin');

  const huffman = run.algorithms.find((algorithm) => algorithm.id === 'huffman');
  assert.ok(huffman.lossless);
  assert.ok(
    huffman.compressionRatio < 1.2,
    `Huffman should not claim a large win on noise, got ${huffman.compressionRatio}`,
  );
});

test('an empty file is rejected with an explanation', async () => {
  const { response, body } = await uploadFile('', 'empty.txt');
  assert.equal(response.status, 400);
  assert.match(body.error, /empty/i);
});

test('a request with no file at all is rejected', async () => {
  const response = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: new FormData() });
  assert.equal(response.status, 400);
});

test('runs are saved to the history and can be fetched, then deleted', async () => {
  const { body: created } = await uploadFile('history test '.repeat(100), 'history.txt');

  const listResponse = await fetch(`${baseUrl}/api/runs`);
  const { runs } = await listResponse.json();
  assert.ok(runs.some((run) => run.id === created.id), 'the new run should be in the history');
  // Newest first.
  assert.equal(runs[0].id, created.id);

  const single = await fetch(`${baseUrl}/api/runs/${created.id}`);
  assert.equal(single.status, 200);
  assert.equal((await single.json()).fileName, 'history.txt');

  const deleted = await fetch(`${baseUrl}/api/runs/${created.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 204);

  const afterDelete = await fetch(`${baseUrl}/api/runs/${created.id}`);
  assert.equal(afterDelete.status, 404);
});

test('an unknown run id is a 404, not a crash', async () => {
  const response = await fetch(`${baseUrl}/api/runs/not-a-real-id`);
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /history/i);
});

test('an unknown API path is a 404 in JSON', async () => {
  const response = await fetch(`${baseUrl}/api/nothing-here`);
  assert.equal(response.status, 404);
  assert.ok((await response.json()).error);
});

test('concurrent uploads all end up in the history', async () => {
  await fetch(`${baseUrl}/api/runs`, { method: 'DELETE' });

  const uploads = await Promise.all(
    [1, 2, 3, 4].map((index) => uploadFile(`concurrent ${index} `.repeat(300), `file-${index}.txt`)),
  );
  for (const { response } of uploads) {
    assert.equal(response.status, 201);
  }

  const { runs } = await (await fetch(`${baseUrl}/api/runs`)).json();
  assert.equal(runs.length, 4, 'no run should be lost when uploads overlap');
});
