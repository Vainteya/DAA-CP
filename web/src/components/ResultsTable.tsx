// Every measured number for one run, in one place.
//
// This table is also the accessible twin of the charts on the Results page:
// no value anywhere on that page is reachable only by hovering a chart.

import { getAlgorithmColour, inAlgorithmOrder } from '../lib/algorithms';
import {
  formatBytes,
  formatMilliseconds,
  formatPercent,
  formatRatio,
  formatThroughput,
} from '../lib/format';
import type { AlgorithmId, AlgorithmResult } from '../lib/types';

export function ResultsTable({
  results,
  recommended,
}: {
  results: AlgorithmResult[];
  recommended: AlgorithmId;
}) {
  return (
    <div className="table-wrap">
      <table>
        <caption>
          Measured on the uploaded file. Timings are the average of the repetitions shown, which
          keeps a small file from being timed once against the clock&rsquo;s resolution.
        </caption>
        <thead>
          <tr>
            <th scope="col">Algorithm</th>
            <th scope="col" className="numeric">
              Original
            </th>
            <th scope="col" className="numeric">
              Compressed
            </th>
            <th scope="col" className="numeric">
              Ratio
            </th>
            <th scope="col" className="numeric">
              Space saved
            </th>
            <th scope="col" className="numeric">
              Compress
            </th>
            <th scope="col" className="numeric">
              Decompress
            </th>
            <th scope="col" className="numeric">
              Speed
            </th>
            <th scope="col">Verified</th>
          </tr>
        </thead>
        <tbody>
          {inAlgorithmOrder(results).map((result) => (
            <tr key={result.id} className={result.id === recommended ? 'row--winner' : undefined}>
              <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                <span
                  className="series-key"
                  style={{ ['--series-colour' as string]: getAlgorithmColour(result.id) }}
                >
                  <span className="series-key__swatch" aria-hidden="true" />
                  {result.name}
                  {result.id === recommended ? (
                    <span className="pill" style={{ marginLeft: 4 }}>
                      best
                    </span>
                  ) : null}
                </span>
              </th>
              <td className="numeric">{formatBytes(result.originalBytes)}</td>
              <td className="numeric">{formatBytes(result.compressedBytes)}</td>
              <td className="numeric">{formatRatio(result.compressionRatio)}</td>
              <td className="numeric">{formatPercent(result.spaceSavingPercent)}</td>
              <td className="numeric">
                {formatMilliseconds(result.compressMs)}
                <span style={{ color: 'var(--text-muted)' }}>
                  {' '}
                  &times;{result.compressRuns}
                </span>
              </td>
              <td className="numeric">
                {formatMilliseconds(result.decompressMs)}
                <span style={{ color: 'var(--text-muted)' }}>
                  {' '}
                  &times;{result.decompressRuns}
                </span>
              </td>
              <td className="numeric">{formatThroughput(result.compressThroughputMBps)}</td>
              <td>
                {result.error ? (
                  <span style={{ color: 'var(--danger)' }}>failed</span>
                ) : result.lossless ? (
                  <span style={{ color: 'var(--good)' }}>exact</span>
                ) : (
                  <span style={{ color: 'var(--danger)' }}>mismatch</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
