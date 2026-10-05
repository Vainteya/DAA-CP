// Shows how the recommendation was arrived at.
//
// "Best" is a judgement, not a measurement, so the weighting behind it is on
// screen rather than hidden in the server. Each algorithm's ratio and speed
// are scored as a fraction of the best value, then combined with the weights
// the API reports.

import { getAlgorithmColour, getAlgorithmName, inAlgorithmOrder } from '../lib/algorithms';
import type { Verdict } from '../lib/types';

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function ScoreBreakdown({ verdict }: { verdict: Verdict }) {
  const ratioWeight = Math.round(verdict.weights.ratio * 100);
  const speedWeight = Math.round(verdict.weights.speed * 100);

  return (
    <div className="stack">
      <div>
        <h3>How the recommendation is reached</h3>
        <p className="card__note">
          Each algorithm&rsquo;s compression ratio and speed are scored against the best of the
          three, so 100% means it won that column and 80% means it reached four fifths of the
          leader. The two are then combined, weighting ratio {ratioWeight}% and speed{' '}
          {speedWeight}%, because compression ratio is the reason to compress at all while all
          three of these are fast enough that the difference rarely decides anything.
        </p>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Algorithm</th>
              <th scope="col" className="numeric">
                Ratio score
              </th>
              <th scope="col" className="numeric">
                Speed score
              </th>
              <th scope="col" className="numeric">
                Weighted total
              </th>
            </tr>
          </thead>
          <tbody>
            {inAlgorithmOrder(verdict.scores).map((score) => (
              <tr
                key={score.id}
                className={score.id === verdict.recommended ? 'row--winner' : undefined}
              >
                <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                  <span
                    className="series-key"
                    style={{ ['--series-colour' as string]: getAlgorithmColour(score.id) }}
                  >
                    <span className="series-key__swatch" aria-hidden="true" />
                    {getAlgorithmName(score.id)}
                  </span>
                </th>
                <td className="numeric">{percent(score.ratioScore)}</td>
                <td className="numeric">{percent(score.speedScore)}</td>
                <td className="numeric" style={{ fontWeight: 600 }}>
                  {percent(score.overallScore)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
