// End-to-end tests for the sample files, the downloadable .clab format and the
// step-by-step traces. Like api.test.mjs, these go through the real HTTP API
// and the real C++ engine; nothing is stubbed.
//
// The central property is the round trip: whatever goes in must come back out
// byte for byte, for every method, every sample and every awkward input.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

const temporaryDataDirectory = await mkdtemp(join(tmpdir(), 'compression-lab-features-'));
process.env.DATA_DIR = temporaryDataDirectory;

const { createApp } = await import('../dist/app.js');

const METHODS = ['huffman', 'lzw', 'lz77', 'hybrid', 'adaptive', 'smart'];
const SINGLE_METHODS = ['huffman', 'lzw', 'lz77', 'hybrid'];
const SAMPLES = ['text', 'repetitive', 'random', 'compressed', 'mixed'];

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

async function json(path, init) {
  const response = await fetch(`${baseUrl}${path}`, init);
  return { response, body: await response.json().catch(() => null) };
}

async function bytes(response) {
  return Buffer.from(await response.arrayBuffer());
}

/** Compresses `contents` with `method` into a .clab file through the API. */
async function archive(contents, method, fileName = 'input.bin') {
  const form = new FormData();
  form.set('method', method);
  form.set('file', new Blob([contents]), fileName);
  const response = await fetch(`${baseUrl}/api/archive`, { method: 'POST', body: form });
  assert.equal(response.status, 200, `archiving with ${method} failed: ${response.status}`);
  return bytes(response);
}

async function restore(archiveBytes) {
  const form = new FormData();
  form.set('file', new Blob([archiveBytes]), 'input.clab');
  return fetch(`${baseUrl}/api/restore`, { method: 'POST', body: form });
}

async function assertRoundTrip(contents, method, label) {
  const packed = await archive(contents, method);
  assert.equal(packed.subarray(0, 4).toString('latin1'), 'CLAB', `${label}: not a .clab file`);
  const response = await restore(packed);
  assert.equal(response.status, 200, `${label}: restore was refused`);
  assert.equal(response.headers.get('x-clab-method'), method, `${label}: wrong method recorded`);
  assert.equal(response.headers.get('x-clab-verified'), 'true');
  const restored = await bytes(response);
  assert.ok(restored.equals(Buffer.from(contents)), `${label}: restored bytes differ from the original`);
  return packed;
}

function farRepeat() {
  const chunk = randomBytes(1000);
  return Buffer.concat([chunk, randomBytes(31_000), chunk, randomBytes(5000)]);
}

describe('round trips through the downloadable .clab format', () => {
  const allByteValues = Buffer.from(Array.from({ length: 256 * 4 }, (_, index) => index % 256));
  const cases = [
    ['empty input', Buffer.alloc(0)],
    ['a single character', Buffer.from('A')],
    ['one byte repeated', Buffer.alloc(5000, 0x41)],
    ['two alternating bytes', Buffer.from('AB'.repeat(3000))],
    ['every byte value', allByteValues],
    ['random binary data', randomBytes(40_000)],
    ['zero bytes', Buffer.alloc(70_000)],
    ['UTF-8 text', Buffer.from('Grüße, 世界! Ünïcödé text repeats. '.repeat(200))],
    ['English text', Buffer.from('the quick brown fox jumps over the lazy dog. '.repeat(500))],
    // A repeat 32,000 bytes back, near the far end of LZ77's 32 KB window.
    ['a repeat at the edge of the LZ77 window', farRepeat()],
  ];

  for (const [label, contents] of cases) {
    for (const method of METHODS) {
      test(`${method}: ${label}`, async () => {
        await assertRoundTrip(contents, method, `${method} on ${label}`);
      });
    }
  }

  test('the archive records the original name and size', async () => {
    const contents = Buffer.from('named file contents '.repeat(50));
    const packed = await archive(contents, 'hybrid', 'report.txt');
    const response = await restore(packed);
    assert.equal(decodeURIComponent(response.headers.get('x-clab-original-name')), 'report.txt');
    assert.equal(Number(response.headers.get('x-clab-original-bytes')), contents.length);
    assert.equal(Number(response.headers.get('x-clab-archive-bytes')), packed.length);
  });

  test('a corrupted archive is refused rather than restored wrongly', async () => {
    const contents = Buffer.from('corrupt me please, I am the original. '.repeat(80));
    for (const method of METHODS) {
      const packed = await archive(contents, method);
      // Flip a byte in the middle of the codec's payload.
      const damaged = Buffer.from(packed);
      damaged[damaged.length - 20] ^= 0xff;
      const response = await restore(damaged);
      assert.equal(response.status, 422, `${method}: a damaged archive must be refused`);
      assert.match((await response.json()).error, /could not be restored/);
    }
  });

  test('a truncated archive is refused', async () => {
    const packed = await archive(Buffer.from('truncate me '.repeat(100)), 'lzw');
    const response = await restore(packed.subarray(0, packed.length - 5));
    assert.equal(response.status, 422);
  });

  test('a file that is not a .clab archive is refused with a reason', async () => {
    const response = await restore(Buffer.from('this is just a text file, not an archive'));
    assert.equal(response.status, 422);
    assert.ok((await response.json()).error.length > 20);
  });

  test('a tampered size field cannot make the server allocate a huge output', async () => {
    const packed = await archive(Buffer.alloc(1000, 0x41), 'huffman');
    const tampered = Buffer.from(packed);
    // The payload starts after the .clab header; its own header is
    // 4 bytes of magic and then the original size as a little-endian u64.
    const nameLength = tampered.readUInt16LE(6 + tampered[5]);
    const payloadStart = 8 + tampered[5] + nameLength + 4 + 8;
    tampered.writeBigUInt64LE(1n << 40n, payloadStart + 4);
    const response = await restore(tampered);
    assert.equal(response.status, 422);
  });

  test('an unknown method is rejected', async () => {
    const form = new FormData();
    form.set('method', 'zip');
    form.set('file', new Blob(['abc']), 'a.txt');
    const response = await fetch(`${baseUrl}/api/archive`, { method: 'POST', body: form });
    assert.equal(response.status, 400);
  });
});

describe('built-in samples', () => {
  test('lists the four sample categories', async () => {
    const { body } = await json('/api/samples');
    assert.deepEqual(
      body.samples.map((sample) => sample.id),
      SAMPLES,
    );
  });

  for (const id of SAMPLES) {
    test(`${id}: runs through the engine and every method round-trips, live and via download`, async () => {
      const { response, body: run } = await json(`/api/samples/${id}/compress`, { method: 'POST' });
      assert.equal(response.status, 201);
      assert.equal(run.source.kind, 'sample');
      assert.equal(run.source.sampleId, id);
      assert.equal(run.algorithms.length, METHODS.length);
      for (const result of run.algorithms) {
        assert.equal(result.lossless, true, `${result.id} must round-trip ${id}`);
        assert.equal(result.originalBytes, run.file.bytes);
      }

      // The exact bytes that were measured can be fetched again from the seed.
      const original = await bytes(await fetch(`${baseUrl}/api/samples/${id}/file?seed=${run.source.seed}`));
      assert.equal(original.length, run.file.bytes);

      for (const method of METHODS) {
        const download = await fetch(`${baseUrl}/api/runs/${run.id}/archive?method=${method}`, { method: 'POST' });
        assert.equal(download.status, 200);
        const packed = await bytes(download);
        const restored = await restore(packed);
        assert.equal(restored.status, 200);
        assert.ok((await bytes(restored)).equals(original), `${method} download of ${id} did not restore exactly`);
        // The archive holds the codec output measured in the run, plus its header.
        const measured = run.algorithms.find((result) => result.id === method);
        assert.ok(packed.length > measured.compressedBytes && packed.length < measured.compressedBytes + 1100);
      }
    });
  }

  test('the random sample is regenerated every time, so its numbers are measured, not stored', async () => {
    const first = (await json('/api/samples/random/compress', { method: 'POST' })).body;
    const second = (await json('/api/samples/random/compress', { method: 'POST' })).body;
    assert.notEqual(first.source.seed, second.source.seed);
    const firstBytes = await bytes(await fetch(`${baseUrl}/api/samples/random/file?seed=${first.source.seed}`));
    const secondBytes = await bytes(await fetch(`${baseUrl}/api/samples/random/file?seed=${second.source.seed}`));
    assert.ok(!firstBytes.equals(secondBytes));
  });

  test('samples behave as their categories predict', async () => {
    const ratio = (run, id) => run.algorithms.find((result) => result.id === id).compressionRatio;
    const text = (await json('/api/samples/text/compress', { method: 'POST' })).body;
    const repetitive = (await json('/api/samples/repetitive/compress', { method: 'POST' })).body;
    const compressed = (await json('/api/samples/compressed/compress', { method: 'POST' })).body;

    for (const id of METHODS) assert.ok(ratio(text, id) > 1, `${id} should shrink text`);
    assert.ok(ratio(repetitive, 'lz77') > ratio(text, 'lz77'), 'repetitive data should compress better than text');
    for (const id of METHODS) assert.ok(ratio(compressed, id) < 1.02, `${id} should gain almost nothing on gzip output`);
  });

});

describe('research features', () => {
  const sizeOf = (run, id) => run.algorithms.find((result) => result.id === id).compressedBytes;
  const bestSingle = (run) =>
    SINGLE_METHODS.reduce((best, id) => (sizeOf(run, id) < sizeOf(run, best) ? id : best));

  test('the adaptive codec beats every single method on the mixed sample, by choosing per block', async () => {
    const run = (await json('/api/samples/mixed/compress', { method: 'POST' })).body;
    const adaptive = run.algorithms.find((result) => result.id === 'adaptive');
    assert.ok(adaptive.lossless);
    assert.ok(
      adaptive.compressedBytes < sizeOf(run, bestSingle(run)),
      `adaptive (${adaptive.compressedBytes}) should beat ${bestSingle(run)} (${sizeOf(run, bestSingle(run))})`,
    );

    // The block map accounts for every byte in and out: blocks plus the
    // 16-byte prologue (12-byte header, 4-byte block size).
    const blocks = adaptive.blocks;
    assert.equal(blocks.length, adaptive.details.blocks);
    assert.equal(blocks.reduce((sum, block) => sum + block.originalBytes, 0), run.file.bytes);
    assert.equal(blocks.reduce((sum, block) => sum + block.compressedBytes, 0) + 16, adaptive.compressedBytes);
    // Text, log, noise and gzip output should not all want the same method.
    assert.ok(new Set(blocks.map((block) => block.method)).size >= 2);
    assert.ok(blocks.some((block) => block.method === 'stored'), 'the random part should be stored');
  });

  test('every run carries a prediction made before measuring, scored against the measured winner', async () => {
    const run = (await json('/api/samples/text/compress', { method: 'POST' })).body;
    const prediction = run.prediction;
    assert.ok(prediction, 'a run should carry its prediction');
    assert.ok(SINGLE_METHODS.includes(prediction.predicted));
    assert.ok(prediction.rule.length > 20);
    assert.ok(prediction.predictMs > 0);
    assert.ok(prediction.repeatRate >= 0 && prediction.repeatRate <= 1);
    assert.equal(prediction.actualBest, bestSingle(run));
    assert.equal(prediction.correct, prediction.predicted === bestSingle(run));
    assert.equal(prediction.adaptiveSavingBytes, sizeOf(run, bestSingle(run)) - sizeOf(run, 'adaptive'));
    assert.equal(prediction.adaptiveHelped, prediction.adaptiveSavingBytes > 0);
    assert.equal(prediction.smartSavingBytes, sizeOf(run, bestSingle(run)) - sizeOf(run, 'smart'));
    assert.equal(prediction.smartHelped, prediction.smartSavingBytes > 0);
    assert.ok(prediction.textShare > 0.9, 'the text sample is mostly printable text');
  });

  test('the facts behind a prediction describe the bytes: random has no repeats, the mixed file varies', async () => {
    const random = (await json('/api/samples/random/compress', { method: 'POST' })).body;
    assert.ok(random.prediction.repeatRate < 0.01);
    assert.ok(random.prediction.entropyBitsPerByte > 7.99);
    const mixed = (await json('/api/samples/mixed/compress', { method: 'POST' })).body;
    assert.equal(mixed.prediction.adaptiveExpectedToHelp, true);
  });

  test('smart cuts the mixed sample where its kind of data changes, and beats every single method', async () => {
    const run = (await json('/api/samples/mixed/compress', { method: 'POST' })).body;
    const smart = run.algorithms.find((result) => result.id === 'smart');
    assert.ok(smart.lossless);
    assert.ok(
      smart.compressedBytes < sizeOf(run, bestSingle(run)),
      `smart (${smart.compressedBytes}) should beat ${bestSingle(run)} (${sizeOf(run, bestSingle(run))})`,
    );

    // The parts account for every byte in and out: parts plus the 12-byte header.
    const parts = smart.parts;
    assert.equal(parts.length, smart.details.parts);
    assert.ok(parts.length >= 2, 'four kinds of data should not stay in one part');
    assert.equal(parts.reduce((sum, part) => sum + part.originalBytes, 0), run.file.bytes);
    assert.equal(parts.reduce((sum, part) => sum + part.compressedBytes, 0) + 12, smart.compressedBytes);
    // Each part follows the one before it.
    parts.forEach((part, index) => {
      if (index > 0) assert.equal(part.start, parts[index - 1].start + parts[index - 1].originalBytes);
    });
    assert.ok(parts.some((part) => part.method === 'stored'), 'the random part should be stored');

    // One compression per part, and every pick is checked against all four afterwards.
    assert.equal(smart.details.compressionsRun, parts.length);
    for (const part of parts) {
      assert.ok(part.bestBytes <= part.compressedBytes, 'the best of all methods cannot be larger than the pick');
      assert.ok(part.reason.length > 20);
    }
  });

  test('smart keeps a file that is one kind of data in one part, so it does not lose like fixed blocks', async () => {
    for (const sample of ['text', 'repetitive']) {
      const run = (await json(`/api/samples/${sample}/compress`, { method: 'POST' })).body;
      const smart = run.algorithms.find((result) => result.id === 'smart');
      assert.equal(smart.details.parts, 1, `${sample} should stay one part`);
      // One part with the best method, plus 21 bytes of framing at most.
      assert.ok(
        smart.compressedBytes <= sizeOf(run, bestSingle(run)) + 21,
        `${sample}: smart ${smart.compressedBytes} against ${bestSingle(run)} ${sizeOf(run, bestSingle(run))}`,
      );
    }
  });

  test('smart runs fewer compressions than adaptive, and is faster on the mixed sample', async () => {
    const run = (await json('/api/samples/mixed/compress', { method: 'POST' })).body;
    const smart = run.algorithms.find((result) => result.id === 'smart');
    const adaptive = run.algorithms.find((result) => result.id === 'adaptive');
    assert.ok(smart.details.compressionsRun < 4 * adaptive.details.blocks);
    assert.ok(smart.compressMs < adaptive.compressMs, `smart ${smart.compressMs} ms, adaptive ${adaptive.compressMs} ms`);
  });

  test('context-model sizes are reachable sizes, not figures below what random data allows', async () => {
    const random = (await json('/api/samples/random/compress', { method: 'POST' })).body;
    // Random bytes cannot be predicted from context, so no model can shrink them.
    assert.ok(random.file.order1ModelBytes >= random.file.bytes);
    assert.ok(random.file.order2ModelBytes >= random.file.bytes);
    const log = (await json('/api/samples/repetitive/compress', { method: 'POST' })).body;
    // A log line is very predictable from the bytes before it.
    assert.ok(log.file.order1ModelBytes < log.file.entropyFloorBytes);
    assert.ok(log.file.order2ModelBytes < log.file.order1ModelBytes);
  });
});

describe('downloading an upload later', () => {
  async function uploadRun(contents, fileName) {
    const form = new FormData();
    form.set('file', new Blob([contents]), fileName);
    const response = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form });
    assert.equal(response.status, 201);
    return response.json();
  }

  const downloadArchive = (run, method) =>
    fetch(`${baseUrl}/api/runs/${run.id}/archive?method=${method}`, { method: 'POST' });

  test('every method downloads from the run alone, without sending the file again, and restores exactly', async () => {
    const contents = Buffer.from('uploaded once, downloaded later. '.repeat(300));
    const run = await uploadRun(contents, 'later.txt');
    assert.deepEqual(run.source, { kind: 'upload', kept: true });

    for (const method of METHODS) {
      const download = await downloadArchive(run, method);
      assert.equal(download.status, 200, `${method}: the upload should download from its run`);
      assert.ok(download.headers.get('content-disposition').includes(`later.txt.${method}.clab`));
      const packed = await bytes(download);
      const restored = await restore(packed);
      assert.equal(restored.status, 200);
      assert.equal(decodeURIComponent(restored.headers.get('x-clab-original-name')), 'later.txt');
      assert.ok((await bytes(restored)).equals(contents), `${method} download of an upload did not restore exactly`);
    }
  });

  test('the kept file goes when its run is deleted', async () => {
    const run = await uploadRun('delete me with my run '.repeat(40), 'gone.txt');
    await stat(join(temporaryDataDirectory, 'uploads', run.id));
    assert.equal((await fetch(`${baseUrl}/api/runs/${run.id}`, { method: 'DELETE' })).status, 204);
    await assert.rejects(stat(join(temporaryDataDirectory, 'uploads', run.id)));
    assert.equal((await downloadArchive(run, 'huffman')).status, 404);
  });

  test('a run whose file is not on the server asks for the file again', async () => {
    const run = await uploadRun('measured before uploads were kept '.repeat(40), 'old.txt');
    // What a run saved before uploads were kept looks like from the server's side.
    await rm(join(temporaryDataDirectory, 'uploads', run.id));
    const response = await downloadArchive(run, 'lz77');
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Choose the same file again/);
  });
});

describe('step-by-step traces', () => {
  const inputs = ['ABRACADABRA', 'A', 'AB', 'AAAAAAAAAAAAAAAA', 'TOBEORNOTTOBEORTOBEORNOT', 'mississippi', 'Grüße'];
  for (const algorithm of ['huffman', 'lzw', 'lz77']) {
    for (const text of inputs) {
      test(`${algorithm} on "${text}" is checked against the engine`, async () => {
        const { response, body } = await json('/api/trace', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ algorithm, text }),
        });
        assert.equal(response.status, 200);
        assert.equal(body.engineMatch, true, 'the recorded steps must rebuild the encoder output');
        assert.equal(body.roundTrip, true);
        assert.deepEqual(body.input, [...Buffer.from(text, 'utf8')]);
      });
    }
  }

  test('Huffman on ABRACADABRA gives the textbook counts and a 1-bit code for A', async () => {
    const { body } = await json('/api/trace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ algorithm: 'huffman', text: 'ABRACADABRA' }),
    });
    const count = (char) => body.frequencies.find((entry) => entry.symbol === char.charCodeAt(0)).count;
    assert.deepEqual(['A', 'B', 'R', 'C', 'D'].map(count), [5, 2, 2, 1, 1]);
    assert.equal(body.merges.length, 4);
    assert.equal(body.codes.find((entry) => entry.symbol === 65).code.length, 1);
    // 5*1 + 2*3 + 2*3 + 1*3 + 1*3 = 23 bits.
    assert.equal(body.payloadBits, 23);
  });

  test('an over-long input is refused with a reason', async () => {
    const { response, body } = await json('/api/trace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ algorithm: 'lzw', text: 'x'.repeat(500) }),
    });
    assert.equal(response.status, 400);
    assert.match(body.error, /200/);
  });
});
