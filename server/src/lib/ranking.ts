// Picks the best algorithm for one specific file.
//
// "Best" depends on what you are optimising for, so the API reports three
// answers rather than pretending there is one: the best compression ratio,
// the fastest, and a recommendation that weighs the two. The weights and the
// per-algorithm scores are returned alongside the verdict so the dashboard
// can show exactly how the recommendation was reached instead of asking the
// reader to trust it.

import type { AlgorithmId, AlgorithmResult, AlgorithmScore, Verdict } from './types.js';

/**
 * Ratio is weighted more heavily than speed because compression ratio is the
 * reason to compress at all, while all of these codecs are fast enough
 * that the difference between them rarely decides anything. Changing these two
 * numbers is the single place to adjust what "recommended" means.
 */
export const RANKING_WEIGHTS = { ratio: 0.7, speed: 0.3 } as const;

/**
 * Scores each value as a fraction of the best one, so the leader scores 1 and
 * everything else scores in proportion: 0.9 means "reached 90% of the best".
 *
 * The obvious alternative, stretching the range between worst and best onto
 * 0-1, is wrong here. It would turn a spread of three nearly identical ratios
 * into scores of 0, 0.5 and 1, letting a half-percent difference in ratio
 * outvote an algorithm that was twenty times faster. Measuring against the
 * best keeps a small difference small.
 */
function relativeToBest(values: number[]): number[] {
  const highest = Math.max(...values);
  if (!(highest > 0)) return values.map(() => 1);
  return values.map((value) => value / highest);
}

function formatRatio(value: number): string {
  return `${value.toFixed(2)}x`;
}

function formatThroughput(value: number): string {
  return `${value.toFixed(1)} MB/s`;
}

/**
 * Describes what an algorithm did in words that stay true when it failed.
 * "1.00x smaller" is nonsense for a file that came out 0.2% bigger, which is
 * exactly what happens on already-compressed input.
 */
function describeOutcome(result: AlgorithmResult): string {
  if (result.compressedBytes >= result.originalBytes) {
    return `${Math.abs(result.spaceSavingPercent).toFixed(1)}% larger`;
  }
  return `${formatRatio(result.compressionRatio)} smaller`;
}

/** "the three", "the four": keeps the summary true however many codecs ran. */
function countPhrase(count: number): string {
  const words = ['none', 'one', 'two', 'three', 'four', 'five', 'six'];
  return `the ${words[count] ?? String(count)}`;
}

function buildSummary(
  results: AlgorithmResult[],
  recommended: AlgorithmResult,
  bestByRatio: AlgorithmResult,
  bestBySpeed: AlgorithmResult,
  anyFailedVerification: boolean,
): string {
  const parts: string[] = [];
  const expanded = results.filter((result) => result.compressedBytes >= result.originalBytes);
  const nothingWorked = expanded.length === results.length;

  if (nothingWorked) {
    // Worth stating outright rather than burying: this is the result that
    // teaches the most, and a "winner" sentence would misrepresent it.
    parts.push(
      `No algorithm could compress this file. Its bytes are already spread evenly and barely repeat, so every one of ${countPhrase(results.length)} added more overhead than it saved, which is what happens with random data and with data that has been compressed once already.`,
    );
    parts.push(
      `${recommended.name} came closest at ${describeOutcome(recommended)}, running at ${formatThroughput(
        recommended.compressThroughputMBps,
      )}.`,
    );
  } else if (bestByRatio.id === bestBySpeed.id) {
    parts.push(
      `${recommended.name} wins on both counts for this file: ${describeOutcome(
        recommended,
      )} and the fastest of ${countPhrase(results.length)} at ${formatThroughput(
        recommended.compressThroughputMBps,
      )}.`,
    );
  } else {
    parts.push(
      `${recommended.name} is the best overall choice for this file at ${describeOutcome(
        recommended,
      )} and ${formatThroughput(recommended.compressThroughputMBps)}.`,
    );
    if (recommended.id !== bestByRatio.id) {
      parts.push(
        `${bestByRatio.name} compressed it furthest (${describeOutcome(
          bestByRatio,
        )}) but ran at ${formatThroughput(bestByRatio.compressThroughputMBps)}.`,
      );
    }
    if (recommended.id !== bestBySpeed.id) {
      parts.push(
        `${bestBySpeed.name} was fastest (${formatThroughput(
          bestBySpeed.compressThroughputMBps,
        )}) at ${describeOutcome(bestBySpeed)}.`,
      );
    }
  }

  if (!nothingWorked && expanded.length > 0) {
    parts.push(
      `${expanded.map((result) => result.name).join(' and ')} made the file larger rather than smaller.`,
    );
  }

  if (anyFailedVerification) {
    parts.push(
      'At least one algorithm failed its round-trip check on this file, so its numbers are not trustworthy.',
    );
  }

  return parts.join(' ');
}

export function rankAlgorithms(results: AlgorithmResult[]): Verdict {
  const verified = results.filter((result) => result.lossless && !result.error);
  // Only verified results can be recommended. If none survived, rank what we
  // have so the dashboard still shows something, and say so in the summary.
  const candidates = verified.length > 0 ? verified : results;

  const ratioScores = relativeToBest(candidates.map((result) => result.compressionRatio));
  const speedScores = relativeToBest(candidates.map((result) => result.compressThroughputMBps));

  const scores: AlgorithmScore[] = candidates.map((result, index) => ({
    id: result.id,
    ratioScore: ratioScores[index],
    speedScore: speedScores[index],
    overallScore:
      RANKING_WEIGHTS.ratio * ratioScores[index] + RANKING_WEIGHTS.speed * speedScores[index],
  }));

  const pickBest = (compare: (a: AlgorithmResult, b: AlgorithmResult) => number) =>
    candidates.reduce((best, result) => (compare(result, best) > 0 ? result : best), candidates[0]);

  const bestByRatio = pickBest((a, b) => a.compressionRatio - b.compressionRatio);
  const bestBySpeed = pickBest((a, b) => a.compressThroughputMBps - b.compressThroughputMBps);

  const scoreById = new Map<AlgorithmId, number>(
    scores.map((score) => [score.id, score.overallScore]),
  );
  const recommended = pickBest(
    (a, b) => (scoreById.get(a.id) ?? 0) - (scoreById.get(b.id) ?? 0),
  );

  return {
    bestByRatio: bestByRatio.id,
    bestBySpeed: bestBySpeed.id,
    recommended: recommended.id,
    scores,
    weights: { ...RANKING_WEIGHTS },
    summary: buildSummary(
      results,
      recommended,
      bestByRatio,
      bestBySpeed,
      verified.length !== results.length,
    ),
  };
}
