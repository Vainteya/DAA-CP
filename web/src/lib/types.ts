// The API contract, as the dashboard sees it. Mirrors server/src/lib/types.ts
// (see the note at the end of this file); docs/API.md describes every field.

export type AlgorithmId = 'huffman' | 'lzw' | 'lz77' | 'hybrid' | 'adaptive' | 'smart';

/** What the adaptive codec chose for one 64 KB block. */
export interface AdaptiveBlock {
  method: 'stored' | 'huffman' | 'lzw' | 'lz77' | 'hybrid';
  originalBytes: number;
  /** The block's payload plus its 5 bytes of framing. */
  compressedBytes: number;
}

/**
 * One part of the file as the smart codec cut it, with an after-the-fact
 * check: the part was also compressed with every method (outside the timed
 * work) to see whether the predicted method really was the best.
 */
export interface SmartPart {
  start: number;
  originalBytes: number;
  /** The part's payload plus its 9 bytes of framing. */
  compressedBytes: number;
  /** What the trained tree picked. */
  predicted: AdaptiveBlock['method'];
  /** What was written: the prediction, or "stored" when that was smaller. */
  method: AdaptiveBlock['method'];
  /** The smallest of storing and the four methods, found by trying all of them. */
  bestMethod: AdaptiveBlock['method'];
  /** That smallest size, with the same 9 bytes of framing. */
  bestBytes: number;
  entropy: number;
  repeatRate: number;
  textShare: number;
  zeroShare: number;
  /** The tree's reasoning, in a sentence. */
  reason: string;
}

/** What one codec did with one file. Every number here is measured, not estimated. */
export interface AlgorithmResult {
  id: AlgorithmId;
  name: string;
  originalBytes: number;
  compressedBytes: number;
  /** originalBytes / compressedBytes. Above 1 means the file got smaller. */
  compressionRatio: number;
  /** 100 * (1 - compressed / original). Negative when the codec expanded the file. */
  spaceSavingPercent: number;
  compressMs: number;
  decompressMs: number;
  compressThroughputMBps: number;
  decompressThroughputMBps: number;
  /** True only if decompressing the output reproduced the input byte for byte. */
  lossless: boolean;
  /** Timed repetitions averaged to produce compressMs / decompressMs. */
  compressRuns: number;
  decompressRuns: number;
  /** Codec-specific counters, e.g. LZ77 match counts. Shape varies by codec. */
  details: Record<string, number>;
  /** Adaptive only: the method chosen for each block, in file order. */
  blocks?: AdaptiveBlock[];
  /** Smart only: the parts it cut the file into, in file order. */
  parts?: SmartPart[];
  /** Present only when the codec failed; the other numbers are then meaningless. */
  error?: string;
}

/** Properties of the uploaded bytes themselves, independent of any codec. */
export interface FileProfile {
  bytes: number;
  distinctByteValues: number;
  shannonEntropyBitsPerByte: number;
  /** Smallest size an order-0 entropy coder could reach for this byte distribution. */
  entropyFloorBytes: number;
  /**
   * Size under an adaptive context model predicting each byte from the one or
   * two bytes before it: a size a real arithmetic coder could reach. Absent on
   * runs from engines before 1.2.0.
   */
  order1ModelBytes?: number;
  order2ModelBytes?: number;
  /** Occurrences of each byte value, indexed 0-255. */
  histogram: number[];
}

/**
 * What the engine predicted from the bytes alone, before measuring anything,
 * checked against the measured winner.
 */
export interface PredictionCheck {
  predicted: AlgorithmId;
  /** The reasoning behind the prediction, as a sentence. */
  rule: string;
  /** Share of bytes covered by repeats found within a 32 KB window, 0-1. */
  repeatRate: number;
  entropyBitsPerByte: number;
  /** Share of bytes that are printable text, 0-1. Absent before engine 1.3.0. */
  textShare?: number;
  /** Share of bytes equal to zero, 0-1. Absent before engine 1.3.0. */
  zeroShare?: number;
  blocks: number;
  blockEntropyMin: number;
  blockEntropyMax: number;
  adaptiveExpectedToHelp: boolean;
  adaptiveRule: string;
  predictMs: number;
  /** The single-method codec that produced the smallest output. */
  actualBest: AlgorithmId;
  correct: boolean;
  /** Whether the adaptive codec came out smaller than the best single method. */
  adaptiveHelped: boolean;
  adaptiveCorrect: boolean;
  /** Best single method's size minus the adaptive size: positive when adaptive won. */
  adaptiveSavingBytes: number;
  /** Whether the smart codec came out smaller than the best single method. Absent before engine 1.3.0. */
  smartHelped?: boolean;
  /** Best single method's size minus the smart size: positive when smart won. */
  smartSavingBytes?: number;
}

export interface AlgorithmScore {
  id: AlgorithmId;
  /** This algorithm's ratio as a fraction of the best ratio: 1 means it won. */
  ratioScore: number;
  /** This algorithm's speed as a fraction of the fastest: 1 means it won. */
  speedScore: number;
  /** weights.ratio * ratioScore + weights.speed * speedScore. */
  overallScore: number;
}

/** Which algorithm won for this particular file, and why. */
export interface Verdict {
  bestByRatio: AlgorithmId;
  bestBySpeed: AlgorithmId;
  recommended: AlgorithmId;
  scores: AlgorithmScore[];
  weights: { ratio: number; speed: number };
  /** One sentence explaining the recommendation, shown under the results table. */
  summary: string;
}

export interface CompressionRun {
  id: string;
  createdAt: string;
  fileName: string;
  fileType: string;
  engineVersion: string;
  file: FileProfile;
  algorithms: AlgorithmResult[];
  verdict: Verdict;
  /** Absent on runs saved before samples existed, which were all uploads. */
  source?: RunSource;
  /** Absent on runs from engines before 1.2.0, or where a codec failed. */
  prediction?: PredictionCheck;
}

/**
 * Where a run's bytes came from. An upload's original is kept on the server
 * with the run (`kept`; absent on runs from before uploads were kept); a
 * sample can be regenerated byte for byte from its id and seed.
 */
export type RunSource =
  | { kind: 'upload'; kept?: boolean }
  | { kind: 'sample'; sampleId: SampleId; seed: number };

// ---------------------------------------------------------------------------
// Sample files

export type SampleId = 'text' | 'repetitive' | 'random' | 'compressed' | 'mixed';

export interface SampleDescription {
  id: SampleId;
  name: string;
  fileName: string;
  description: string;
  /** What the sample is expected to show, stated before anything is measured. */
  expectation: string;
  approximateBytes: number;
  /** True for the random sample, which is regenerated with a new seed every time. */
  freshEachTime: boolean;
}

// ---------------------------------------------------------------------------
// Downloadable archives

/** What the engine reports about a .clab file it restored. */
export interface ArchiveInfo {
  method: AlgorithmId;
  originalName: string;
  originalBytes: number;
  archiveBytes: number;
  crc32: string;
  verified: boolean;
}

// ---------------------------------------------------------------------------
// Step-by-step traces. Each is recorded by the engine while it runs the real
// algorithm, and carries proof of that: `engineMatch` says the compressed
// stream rebuilt from these steps equals the encoder's own output byte for
// byte, and `roundTrip` that decoding it gave the input back.

export type TraceAlgorithm = 'huffman' | 'lzw' | 'lz77';

interface TraceVerification {
  input: number[];
  compressedBytes: number;
  rebuiltBytes: number;
  engineMatch: boolean;
  roundTrip: boolean;
}

export interface HuffmanTrace extends TraceVerification {
  algorithm: 'huffman';
  frequencies: Array<{ symbol: number; count: number }>;
  /** One per merge: the queue before it (lowest weight first) and the two nodes taken. */
  merges: Array<{ queue: number[]; first: number; second: number; parent: number }>;
  nodes: Array<
    | { id: number; weight: number; leaf: true; symbol: number }
    | { id: number; weight: number; leaf: false; left: number; right: number }
  >;
  root: number;
  codes: Array<{ symbol: number; code: string }>;
  treeBits: number;
  payloadBits: number;
}

export interface LzwStep {
  position: number;
  byte?: number;
  action: 'start' | 'extend' | 'emit' | 'finish';
  candidate?: number[];
  current?: number[];
  currentCode?: number;
  emittedCode?: number;
  emitted?: number[];
  width?: number;
  addedCode?: number;
  added?: number[];
  reset?: boolean;
  clearWidth?: number;
}

export interface LzwTrace extends TraceVerification {
  algorithm: 'lzw';
  steps: LzwStep[];
  payloadBits: number;
}

export type Lz77TraceToken =
  | { position: number; longestAvailable: number; longestAvailableDistance: number; kind: 'literal'; byte: number; bits: number }
  | {
      position: number;
      longestAvailable: number;
      longestAvailableDistance: number;
      kind: 'match';
      distance: number;
      length: number;
      bits: number;
    };

export interface Lz77Trace extends TraceVerification {
  algorithm: 'lz77';
  windowBytes: number;
  minMatch: number;
  maxMatch: number;
  tokens: Lz77TraceToken[];
  payloadBits: number;
}

export type Trace = HuffmanTrace | LzwTrace | Lz77Trace;

/** Raw shape the C++ binary prints; converted into a CompressionRun by the API. */
export interface EngineReport {
  engineVersion: string;
  file: FileProfile;
  algorithms: AlgorithmResult[];
}

// ---------------------------------------------------------------------------
// This file mirrors server/src/lib/types.ts, which is the source of truth for
// the API contract. The two are kept in step by hand; docs/API.md describes
// every field. A shared workspace package would remove the duplication, but it
// would also add a build step to a project whose point is to be easy to run.
