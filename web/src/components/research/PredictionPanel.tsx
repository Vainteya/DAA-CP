// The engine's prediction for this file, made from the bytes alone before any
// method ran, next to what the measurements then showed.

import { getAlgorithmColour, getAlgorithmName, SINGLE_METHODS } from '../../lib/algorithms';
import { formatBits, formatMilliseconds, formatNumber, formatPercent } from '../../lib/format';
import type { AlgorithmResult, PredictionCheck } from '../../lib/types';

function Verdict({ right }: { right: boolean }) {
  return <span className={`verdict-tag verdict-tag--${right ? 'right' : 'wrong'}`}>{right ? 'Right' : 'Wrong'}</span>;
}

export function PredictionPanel({
  prediction,
  results,
}: {
  prediction: PredictionCheck | undefined;
  results: AlgorithmResult[];
}) {
  if (!prediction) {
    return (
      <p className="card__note">
        This run was measured before the engine made predictions, or one of the methods failed, so
        there is no prediction to check. Compress the file again to see one.
      </p>
    );
  }

  const measureMs = results
    .filter((result) => SINGLE_METHODS.includes(result.id))
    .reduce((sum, result) => sum + result.compressMs, 0);

  return (
    <div className="stack">
      <div className="card__header" style={{ marginBottom: 0 }}>
        <h2>Could the winner be predicted?</h2>
        <p className="card__note">
          Before running any method, the engine looked at the file once and asked a small model,
          trained on public test files, which single method would make it smallest. Then every
          method ran, and the guess was checked.
        </p>
      </div>

      <div className="grid-three">
        <div className="stat" style={{ ['--series-colour' as string]: getAlgorithmColour(prediction.predicted) }}>
          <div className="stat__label">Predicted, before measuring</div>
          <div className="stat__value series-key" style={{ fontSize: '1.3rem' }}>
            <span className="series-key__swatch" aria-hidden="true" />
            {getAlgorithmName(prediction.predicted)}
          </div>
          <div className="stat__note">in {formatMilliseconds(prediction.predictMs)}</div>
        </div>
        <div className="stat" style={{ ['--series-colour' as string]: getAlgorithmColour(prediction.actualBest) }}>
          <div className="stat__label">Measured winner (single methods)</div>
          <div className="stat__value series-key" style={{ fontSize: '1.3rem' }}>
            <span className="series-key__swatch" aria-hidden="true" />
            {getAlgorithmName(prediction.actualBest)}
          </div>
          <div className="stat__note">
            compressing with all four took {formatMilliseconds(measureMs)}
          </div>
        </div>
        <div className="stat">
          <div className="stat__label">Prediction</div>
          <div className="stat__value">
            <Verdict right={prediction.correct} />
          </div>
          <div className="stat__note">History adds these up across every file</div>
        </div>
      </div>

      <div className="prose">
        <p>
          <strong>Why it guessed that:</strong> {prediction.rule}
        </p>
      </div>

      <div className="table-wrap">
        <table>
          <caption>What the engine looked at. Each fact takes one pass over the file.</caption>
          <tbody>
            <tr>
              <th scope="row">Share of the file that repeats within 32 KB</th>
              <td className="numeric">{formatPercent(prediction.repeatRate * 100)}</td>
            </tr>
            <tr>
              <th scope="row">Entropy of the whole file</th>
              <td className="numeric">{formatBits(prediction.entropyBitsPerByte)} per byte</td>
            </tr>
            {prediction.textShare !== undefined ? (
              <tr>
                <th scope="row">Share of the file that is plain text</th>
                <td className="numeric">{formatPercent(prediction.textShare * 100)}</td>
              </tr>
            ) : null}
            {prediction.zeroShare !== undefined ? (
              <tr>
                <th scope="row">Share of the file that is zero bytes</th>
                <td className="numeric">{formatPercent(prediction.zeroShare * 100)}</td>
              </tr>
            ) : null}
            <tr>
              <th scope="row">Entropy of the most and least predictable 64 KB block</th>
              <td className="numeric">
                {formatBits(prediction.blockEntropyMin)} to {formatBits(prediction.blockEntropyMax)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>Will choosing per block help?</h3>
      <div className="grid-three">
        <div className="stat">
          <div className="stat__label">Predicted</div>
          <div className="stat__value" style={{ fontSize: '1.3rem' }}>
            {prediction.adaptiveExpectedToHelp ? 'Yes, it should help' : 'No, it should not'}
          </div>
        </div>
        <div className="stat">
          <div className="stat__label">Measured</div>
          <div className="stat__value" style={{ fontSize: '1.3rem' }}>
            {prediction.adaptiveHelped ? 'It helped' : 'It did not help'}
          </div>
          <div className="stat__note">
            {prediction.adaptiveSavingBytes >= 0
              ? `${formatNumber(prediction.adaptiveSavingBytes)} bytes smaller than ${getAlgorithmName(prediction.actualBest)}`
              : `${formatNumber(-prediction.adaptiveSavingBytes)} bytes larger than ${getAlgorithmName(prediction.actualBest)}`}
          </div>
        </div>
        <div className="stat">
          <div className="stat__label">Prediction</div>
          <div className="stat__value">
            <Verdict right={prediction.adaptiveCorrect} />
          </div>
        </div>
      </div>
      <p className="card__note">{prediction.adaptiveRule}</p>
    </div>
  );
}
