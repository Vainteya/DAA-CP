// Checks the engine's prediction against what the measurements showed.
//
// The engine predicts from the bytes alone, before any codec runs, and this
// module only compares that prediction with the measured sizes. Keeping the
// two apart is the point: a prediction scored against the same run it was
// made for, with nothing in between, is the only honest way to say how often
// it is right.

import {
  SINGLE_METHOD_IDS,
  type AlgorithmResult,
  type EnginePrediction,
  type PredictionCheck,
} from './types.js';

/**
 * Scores the prediction, or returns undefined when there is nothing fair to
 * score: an older engine that made no prediction, or a run where a codec
 * failed, so the true winner is unknown.
 */
export function checkPrediction(
  prediction: EnginePrediction | undefined,
  results: AlgorithmResult[],
): PredictionCheck | undefined {
  if (!prediction) return undefined;

  const singles = results.filter((result) => SINGLE_METHOD_IDS.includes(result.id));
  const adaptive = results.find((result) => result.id === 'adaptive');
  const usable = (result: AlgorithmResult | undefined) =>
    result !== undefined && !result.error && result.lossless;
  if (singles.length !== SINGLE_METHOD_IDS.length || !singles.every(usable) || !usable(adaptive)) {
    return undefined;
  }

  // Smallest output wins; a tie goes to the method listed first, the same
  // way the engine breaks ties.
  const actual = singles.reduce((best, result) =>
    result.compressedBytes < best.compressedBytes ? result : best,
  );
  const adaptiveSavingBytes = actual.compressedBytes - adaptive!.compressedBytes;
  const adaptiveHelped = adaptiveSavingBytes > 0;

  const check: PredictionCheck = {
    ...prediction,
    actualBest: actual.id,
    correct: prediction.predicted === actual.id,
    adaptiveHelped,
    adaptiveCorrect: prediction.adaptiveExpectedToHelp === adaptiveHelped,
    adaptiveSavingBytes,
  };

  const smart = results.find((result) => result.id === 'smart');
  if (usable(smart)) {
    check.smartSavingBytes = actual.compressedBytes - smart!.compressedBytes;
    check.smartHelped = check.smartSavingBytes > 0;
  }
  return check;
}
