// The API contract. `web/src/lib/types.ts` mirrors this file; docs/API.md
// describes every field in prose.

export type AlgorithmId = 'huffman' | 'lzw' | 'lz77' | 'hybrid' | 'adaptive' | 'smart';

/** Every codec the engine implements, in the order the dashboard shows them. */
export const ALGORITHM_IDS: AlgorithmId[] = ['huffman', 'lzw', 'lz77', 'hybrid', 'adaptive', 'smart'];

/**
 * The methods that apply one algorithm to the whole file. The predictor picks
 * among these, and the adaptive and smart codecs are judged against the best
 * of them.
 */
export const SINGLE_METHOD_IDS: AlgorithmId[] = ['huffman', 'lzw', 'lz77', 'hybrid'];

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

/** What the engine predicted from the bytes alone, before measuring anything. */
export interface EnginePrediction {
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
}

/** The prediction, checked against what the measurements actually showed. */
export interface PredictionCheck extends EnginePrediction {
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

/**
 * Where a run's bytes came from, which is what lets a run offer its compressed
 * file for download later. An upload's original is kept on the server with
 * the run (`kept`; absent on runs from before uploads were kept, whose files
 * are gone). A sample is regenerated byte for byte from its id and seed.
 */
export type RunSource =
  | { kind: 'upload'; kept?: boolean }
  | { kind: 'sample'; sampleId: SampleId; seed: number };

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
  /** Approximate size; the exact size is measured when it is compressed. */
  approximateBytes: number;
  /** True for the random sample, which is regenerated with a new seed every time. */
  freshEachTime: boolean;
}

// ---------------------------------------------------------------------------
// Downloadable archives

/** What the engine reports about a .clab file it wrote or restored. */
export interface ArchiveInfo {
  method: AlgorithmId;
  originalName: string;
  originalBytes: number;
  payloadBytes: number;
  archiveBytes: number;
  crc32: number;
  verified: boolean;
}

/** The kinds of data the engine's generator writes, for the built-in samples. */
export type GeneratedDataKind = 'text' | 'repetitive' | 'random';

/** Raw shape the C++ binary prints; converted into a CompressionRun by the API. */
export interface EngineReport {
  engineVersion: string;
  file: FileProfile;
  prediction?: EnginePrediction;
  algorithms: AlgorithmResult[];
}
