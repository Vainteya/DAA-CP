// The API contract. `web/src/lib/types.ts` mirrors this file; docs/API.md
// describes every field in prose.

export type AlgorithmId = 'huffman' | 'lzw' | 'lz77';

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
  /** Occurrences of each byte value, indexed 0-255. */
  histogram: number[];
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
}

/** Raw shape the C++ binary prints; converted into a CompressionRun by the API. */
export interface EngineReport {
  engineVersion: string;
  file: FileProfile;
  algorithms: AlgorithmResult[];
}
