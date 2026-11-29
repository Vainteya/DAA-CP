// Built-in sample files, one per kind of data that behaves differently under
// compression.
//
// Nothing here is a stored result. Each sample is produced as bytes when it is
// asked for and then goes through exactly the same engine call as an uploaded
// file. All but one are deterministic, so the same sample always has the
// same bytes; the random one gets a new seed each time, so its bytes (and its
// slightly different numbers) show that every run really is computed.

import { randomInt, randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { generateData } from './engine.js';
import type { SampleDescription, SampleId } from './types.js';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Seeds for the deterministic samples. Changing one changes that sample's bytes. */
const REPETITIVE_SEED = 7;
const COMPRESSED_SOURCE_SEED = 11;

const MIXED_SEED = 13;

const REPETITIVE_BYTES = 256 * 1024;
const RANDOM_BYTES = 128 * 1024;
const COMPRESSED_SOURCE_BYTES = 400 * 1024;
/** Each of the mixed sample's four parts; two 64 KB blocks apiece. */
const MIXED_PART_BYTES = 128 * 1024;

/** The project's own documentation: real English prose, written by a person, with Markdown. */
const TEXT_SOURCES = ['README.md', join('docs', 'ALGORITHMS.md'), join('docs', 'API.md')];

export const SAMPLES: SampleDescription[] = [
  {
    id: 'text',
    name: 'Ordinary text',
    fileName: 'sample-text.md',
    description:
      'This project’s own documentation (README, algorithm notes and API reference) joined into one file: real English prose with some Markdown.',
    expectation:
      'Uneven letter frequencies and repeated words, so every algorithm should shrink it, by somewhere between a third and a half.',
    approximateBytes: 21 * 1024,
    freshEachTime: false,
  },
  {
    id: 'repetitive',
    name: 'Highly repetitive data',
    fileName: 'sample-server.log',
    description:
      'A 256 KB web server log built from a handful of line templates, with timestamps, request ids and durations that change on every line.',
    expectation:
      'Long repeated phrases on every line, which is what the dictionary coders are built for; expect much higher ratios than on text.',
    approximateBytes: REPETITIVE_BYTES,
    freshEachTime: false,
  },
  {
    id: 'random',
    name: 'Random data',
    fileName: 'sample-random.bin',
    description:
      '128 KB of uniformly random bytes, regenerated from a new seed every time you choose it.',
    expectation:
      'Nothing to exploit: every algorithm should come out slightly larger than the input, which is the counting argument in action.',
    approximateBytes: RANDOM_BYTES,
    freshEachTime: true,
  },
  {
    id: 'compressed',
    name: 'Already-compressed data',
    fileName: 'sample-text.gz',
    description:
      'A gzip file: 400 KB of generated English-like text compressed by Node’s built-in zlib at its highest level, i.e. real DEFLATE output.',
    expectation:
      'Its redundancy has already been removed, so it behaves almost like random data and nothing gains more than a percent or two.',
    approximateBytes: 150 * 1024,
    freshEachTime: false,
  },
  {
    id: 'mixed',
    name: 'Mixed file',
    fileName: 'sample-mixed.bin',
    description:
      'Four kinds of data back to back, 128 KB of each: English-like text, a server log, random bytes, and a slice of gzip output. Like a document with a log pasted in and a photo attached.',
    expectation:
      'No single method suits every part, which is the case the adaptive and smart codecs are for: both should beat the best single method here. On the other samples Adaptive should roughly tie or lose slightly, while Smart keeps the file in one part and should tie.',
    approximateBytes: 4 * MIXED_PART_BYTES,
    freshEachTime: false,
  },
];

export function isSampleId(value: string): value is SampleId {
  return SAMPLES.some((sample) => sample.id === value);
}

export function getSample(id: SampleId): SampleDescription {
  return SAMPLES.find((sample) => sample.id === id)!;
}

/** A seed for the random sample. The others ignore it. */
export function newSampleSeed(): number {
  return randomInt(1, 2 ** 31);
}

async function generateToBuffer(kind: 'text' | 'repetitive' | 'random', bytes: number, seed: number) {
  const path = join(tmpdir(), `compression-lab-sample-${randomUUID()}`);
  try {
    await generateData(kind, bytes, seed, path);
    return await readFile(path);
  } finally {
    await rm(path, { force: true }).catch(() => undefined);
  }
}

/** Produces the bytes of a sample. The same id and seed always give the same bytes. */
export async function materialiseSample(id: SampleId, seed: number): Promise<Buffer> {
  switch (id) {
    case 'text': {
      const parts = await Promise.all(TEXT_SOURCES.map((file) => readFile(join(repositoryRoot, file))));
      return Buffer.concat(parts.flatMap((part) => [part, Buffer.from('\n\n')]));
    }
    case 'repetitive':
      return generateToBuffer('repetitive', REPETITIVE_BYTES, REPETITIVE_SEED);
    case 'random':
      return generateToBuffer('random', RANDOM_BYTES, seed);
    case 'compressed': {
      const source = await generateToBuffer('text', COMPRESSED_SOURCE_BYTES, COMPRESSED_SOURCE_SEED);
      // Node writes a zero timestamp into the gzip header, so the bytes are
      // the same on every call.
      return gzipSync(source, { level: 9 });
    }
    case 'mixed': {
      const [text, log, noise, textForGzip] = await Promise.all([
        generateToBuffer('text', MIXED_PART_BYTES, MIXED_SEED),
        generateToBuffer('repetitive', MIXED_PART_BYTES, MIXED_SEED),
        // A fixed seed, unlike the random sample, so this file is the same every time.
        generateToBuffer('random', MIXED_PART_BYTES, MIXED_SEED),
        generateToBuffer('text', 3 * MIXED_PART_BYTES, MIXED_SEED + 1),
      ]);
      const compressed = gzipSync(textForGzip, { level: 9 }).subarray(0, MIXED_PART_BYTES);
      return Buffer.concat([text, log, noise, compressed]);
    }
  }
}
