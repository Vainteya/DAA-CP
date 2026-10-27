// The two research questions, answered across every file measured so far.
//
// 1. Can a cheap look at a file predict which single method will win?
// 2. Does choosing a method per 64 KB block beat the best single method?
//
// Every figure here is a count over saved runs, each of which carries its own
// prediction (made before measuring) and its own measured sizes. Nothing is
// estimated or carried over between runs.

import { useState } from 'react';
import { Link } from 'react-router-dom';

import { getAlgorithmName } from '../../lib/algorithms';
import { formatNumber, formatPercent, shortenFileName } from '../../lib/format';
import type { CompressionRun, PredictionCheck } from '../../lib/types';

type Scope = 'all' | 'uploads';

function share(count: number, total: number): string {
  return total === 0 ? '-' : formatPercent((100 * count) / total, 0);
}

function bestSingleBytes(run: CompressionRun, prediction: PredictionCheck): number {
  return run.algorithms.find((result) => result.id === prediction.actualBest)?.compressedBytes ?? 0;
}

export function ResearchSummary({ runs }: { runs: CompressionRun[] }) {
  const [scope, setScope] = useState<Scope>('all');

  const scored = runs.filter(
    (run): run is CompressionRun & { prediction: PredictionCheck } =>
      run.prediction !== undefined && (scope === 'all' || run.source?.kind !== 'sample'),
  );
  const total = scored.length;
  const predictedRight = scored.filter((run) => run.prediction.correct).length;
  const adaptiveRight = scored.filter((run) => run.prediction.adaptiveCorrect).length;
  const adaptiveWon = scored.filter((run) => run.prediction.adaptiveHelped);

  return (
    <div className="stack">
      <div
        className="card__header"
        style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 0 }}
      >
        <div>
          <h2>Research results so far</h2>
          <p className="card__note">
            Counted over every saved run that has a prediction. Runs measured before predictions
            existed are left out.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Which runs to count">
          {(
            [
              ['all', 'All runs'],
              ['uploads', 'Your uploads only'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={scope === id}
              className={scope === id ? 'segmented__option segmented__option--active' : 'segmented__option'}
              onClick={() => setScope(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {total === 0 ? (
        <p className="card__note">
          {scope === 'uploads'
            ? 'None of your own uploads has a prediction yet. Compress a file of your own to start counting.'
            : 'No run has a prediction yet. Compress a file or a sample to start counting.'}
        </p>
      ) : (
        <>
          <div className="grid-three">
            <div className="stat">
              <div className="stat__label">Winner predicted correctly</div>
              <div className="stat__value">{share(predictedRight, total)}</div>
              <div className="stat__note">
                {formatNumber(predictedRight)} of {formatNumber(total)} files
              </div>
            </div>
            <div className="stat">
              <div className="stat__label">Adaptive beat the best single method</div>
              <div className="stat__value">{share(adaptiveWon.length, total)}</div>
              <div className="stat__note">
                {formatNumber(adaptiveWon.length)} of {formatNumber(total)} files
              </div>
            </div>
            <div className="stat">
              <div className="stat__label">"Will adaptive help?" called correctly</div>
              <div className="stat__value">{share(adaptiveRight, total)}</div>
              <div className="stat__note">
                {formatNumber(adaptiveRight)} of {formatNumber(total)} files
              </div>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <caption>Each file, newest first. Adaptive is compared with the best single method on that file.</caption>
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Predicted</th>
                  <th scope="col">Measured winner</th>
                  <th scope="col">Prediction</th>
                  <th scope="col" className="numeric">Adaptive vs best single</th>
                </tr>
              </thead>
              <tbody>
                {scored.map((run) => {
                  const prediction = run.prediction;
                  const baseline = bestSingleBytes(run, prediction);
                  const change = baseline > 0 ? (100 * prediction.adaptiveSavingBytes) / baseline : 0;
                  return (
                    <tr key={run.id}>
                      <th scope="row">
                        <Link to={`/results/${run.id}`}>{shortenFileName(run.fileName)}</Link>
                      </th>
                      <td>{getAlgorithmName(prediction.predicted)}</td>
                      <td>{getAlgorithmName(prediction.actualBest)}</td>
                      <td>
                        <span className={`verdict-tag verdict-tag--${prediction.correct ? 'right' : 'wrong'}`}>
                          {prediction.correct ? 'Right' : 'Wrong'}
                        </span>
                      </td>
                      <td className="numeric">
                        {change > 0 ? `${formatPercent(change)} smaller` : `${formatPercent(-change)} larger`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="card__note">
            The prediction rules were written from how the methods work, then checked against the
            built-in samples while they were being built. So the samples are not an independent
            test; files you upload yourself are. Use &ldquo;Your uploads only&rdquo; for the honest
            figure.
          </p>
        </>
      )}
    </div>
  );
}
