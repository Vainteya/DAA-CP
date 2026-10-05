// The verdict for one file: which algorithm won, and the sentence explaining
// why, both straight from the API so the page never argues with the data.

import { getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import { formatPercent, formatRatio, formatThroughput } from '../lib/format';
import type { AlgorithmResult, Verdict } from '../lib/types';

export function WinnerBanner({
  verdict,
  results,
}: {
  verdict: Verdict;
  results: AlgorithmResult[];
}) {
  const winner = results.find((result) => result.id === verdict.recommended);
  if (!winner) return null;

  return (
    <section
      className="winner"
      style={{ ['--winner-colour' as string]: getAlgorithmColour(verdict.recommended) }}
      aria-label="Best performing algorithm for this file"
    >
      <div className="winner__headline">
        <div className="winner__eyebrow">
          <span
            className="series-key__swatch"
            style={{
              ['--series-colour' as string]: getAlgorithmColour(verdict.recommended),
              width: 9,
              height: 9,
            }}
            aria-hidden="true"
          />
          Best for this file
        </div>
        <div className="winner__name">{winner.name}</div>
        <p className="winner__summary">{verdict.summary}</p>
      </div>

      <div className="winner__facts">
        <div>
          <div className="winner__fact-label">Compression ratio</div>
          <div className="winner__fact-value">{formatRatio(winner.compressionRatio)}</div>
        </div>
        <div>
          <div className="winner__fact-label">Space saved</div>
          <div className="winner__fact-value">{formatPercent(winner.spaceSavingPercent)}</div>
        </div>
        <div>
          <div className="winner__fact-label">Speed</div>
          <div className="winner__fact-value">
            {formatThroughput(winner.compressThroughputMBps)}
          </div>
        </div>
        <div>
          <div className="winner__fact-label">Best ratio / fastest</div>
          <div className="winner__fact-value" style={{ fontSize: '0.95rem', fontWeight: 500 }}>
            {getAlgorithmName(verdict.bestByRatio)} / {getAlgorithmName(verdict.bestBySpeed)}
          </div>
        </div>
      </div>
    </section>
  );
}
