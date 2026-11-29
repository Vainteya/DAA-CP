// Where the smart codec cut this file, what the trained model picked for each
// part, and an after-the-fact check of every pick.
//
// The bar is drawn to scale: each part's width is its share of the file. The
// sizes come from the engine's own record of each part, and they add up to the
// smart codec's measured output size (plus its 12-byte header). The "checked"
// column comes from compressing each part with every method after the timed
// run, so it shows whether the model's single pick was really the best one.

import { getAlgorithmColour, getAlgorithmName, SINGLE_METHODS } from '../../lib/algorithms';
import { formatBytes, formatMilliseconds, formatNumber, formatPercent } from '../../lib/format';
import type { AlgorithmResult, SmartPart } from '../../lib/types';

const TABLE_LIMIT = 40;

function methodColour(method: SmartPart['method']): string {
  return method === 'stored' ? 'var(--series-stored)' : getAlgorithmColour(method);
}

function methodName(method: SmartPart['method']): string {
  return method === 'stored' ? 'Stored as is' : getAlgorithmName(method);
}

function sizeComparison(name: string, own: number, other: number, otherName: string): string {
  const difference = other - own;
  const percent = formatPercent((100 * Math.abs(difference)) / other);
  if (difference === 0) return `${name} came out exactly the same size as ${otherName}.`;
  return `${name} came out ${formatNumber(Math.abs(difference))} bytes (${percent}) ${difference > 0 ? 'smaller' : 'larger'} than ${otherName} (${formatBytes(own)} against ${formatBytes(other)}).`;
}

export function SmartPartMap({ results }: { results: AlgorithmResult[] }) {
  const smart = results.find((result) => result.id === 'smart');
  if (!smart || smart.error || !smart.parts) return null;

  const singles = results.filter((result) => SINGLE_METHODS.includes(result.id) && !result.error);
  if (singles.length === 0) return null;
  const best = singles.reduce((winner, result) =>
    result.compressedBytes < winner.compressedBytes ? result : winner,
  );
  const adaptive = results.find((result) => result.id === 'adaptive' && !result.error);

  const parts = smart.parts;
  const totalBytes = parts.reduce((sum, part) => sum + part.originalBytes, 0);
  const lostBytes = parts.reduce((sum, part) => sum + Math.max(0, part.compressedBytes - part.bestBytes), 0);
  const picksRight = parts.filter((part) => part.compressedBytes <= part.bestBytes).length;
  const reasons = [...new Set(parts.map((part) => part.reason))];
  const adaptiveCompressions = adaptive ? 4 * (adaptive.details.blocks ?? 0) : 0;

  return (
    <div className="stack">
      <div className="card__header" style={{ marginBottom: 0 }}>
        <h2>Smart: cut where the data changes</h2>
        <p className="card__note">
          The file was read in 16 KB windows and cut into {formatNumber(parts.length)}{' '}
          {parts.length === 1 ? 'part' : 'parts'} where its byte statistics changed. Each part was
          compressed once, with the method a trained model picked for it.
        </p>
      </div>

      <div className={`notice ${smart.compressedBytes < best.compressedBytes ? 'notice--info' : ''}`} role="status">
        <span className="notice__icon" aria-hidden="true">
          {smart.compressedBytes < best.compressedBytes ? '✓' : '='}
        </span>
        <span>
          {sizeComparison('Smart', smart.compressedBytes, best.compressedBytes, `the best single method, ${best.name}`)}
          {adaptive ? (
            <>
              {' '}
              {sizeComparison('Against the adaptive codec, it', smart.compressedBytes, adaptive.compressedBytes, 'Adaptive')}{' '}
              It compressed in {formatMilliseconds(smart.compressMs)} against Adaptive&rsquo;s{' '}
              {formatMilliseconds(adaptive.compressMs)}, running {formatNumber(smart.details.compressionsRun ?? parts.length)}{' '}
              {smart.details.compressionsRun === 1 ? 'compression' : 'compressions'} instead of{' '}
              {formatNumber(adaptiveCompressions)}.
            </>
          ) : null}
        </span>
      </div>

      <div
        className="part-map"
        role="img"
        aria-label={`Parts, to scale: ${parts.map((part) => `${formatBytes(part.originalBytes)} ${methodName(part.method)}`).join(', ')}`}
      >
        {parts.map((part, index) => (
          <span
            key={part.start}
            className={`part-map__cell${part.method === 'stored' ? ' part-map__cell--stored' : ''}`}
            style={{
              flexGrow: part.originalBytes,
              ['--series-colour' as string]: methodColour(part.method),
            }}
            title={`Part ${index + 1}: bytes ${formatNumber(part.start)}–${formatNumber(part.start + part.originalBytes - 1)}. ${methodName(part.method)}, ${formatNumber(part.originalBytes)} → ${formatNumber(part.compressedBytes)} bytes.`}
          />
        ))}
      </div>
      <p className="card__note">
        Drawn to scale: the whole bar is the file, {formatBytes(totalBytes)}. Striped parts were
        stored as they are. Hover a part to see where it starts and ends.
      </p>

      <div className="table-wrap">
        <table>
          <caption>
            Every part, what the model picked, and what trying all four methods on that part
            afterwards found. {formatNumber(picksRight)} of {formatNumber(parts.length)} picks were the
            best possible; together the picks lost {formatNumber(lostBytes)} bytes against the best.
          </caption>
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col" className="numeric">Size</th>
              <th scope="col">Model picked</th>
              <th scope="col">Written as</th>
              <th scope="col" className="numeric">Bytes out</th>
              <th scope="col">Checked afterwards</th>
            </tr>
          </thead>
          <tbody>
            {parts.slice(0, TABLE_LIMIT).map((part, index) => {
              const lost = part.compressedBytes - part.bestBytes;
              return (
                <tr key={part.start}>
                  <th scope="row">{formatNumber(index + 1)}</th>
                  <td className="numeric">{formatBytes(part.originalBytes)}</td>
                  <td>{methodName(part.predicted)}</td>
                  <td>
                    <span className="series-key" style={{ ['--series-colour' as string]: methodColour(part.method) }}>
                      <span className="series-key__swatch" aria-hidden="true" />
                      {methodName(part.method)}
                    </span>
                  </td>
                  <td className="numeric">{formatNumber(part.compressedBytes)}</td>
                  <td>
                    {lost <= 0 ? (
                      <span className="verdict-tag verdict-tag--right">Best</span>
                    ) : (
                      <>
                        <span className="verdict-tag verdict-tag--wrong">Not best</span>{' '}
                        {methodName(part.bestMethod)} would have saved {formatNumber(lost)} bytes
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {parts.length > TABLE_LIMIT ? (
        <p className="card__note">
          Showing the first {TABLE_LIMIT} of {formatNumber(parts.length)} parts; the totals above
          count them all.
        </p>
      ) : null}

      <div className="prose">
        {reasons.map((reason) => (
          <p key={reason}>
            <strong>Why the model picked that:</strong> {reason}
          </p>
        ))}
        <p className="card__note">
          Bytes out include each part&rsquo;s 9 bytes of framing (which method, the part&rsquo;s
          length and its compressed length). The check afterwards is not part of the timed work.
        </p>
      </div>
    </div>
  );
}
