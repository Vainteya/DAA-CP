// What the adaptive codec chose for each 64 KB block of this file, and how it
// compares with the best single method.
//
// Every cell is one block, coloured by the method that made it smallest. The
// sizes come from the engine's own record of each block, and they add up to
// the adaptive codec's measured output size (plus its 16-byte prologue), so
// the picture and the table above always agree.

import { getAlgorithmColour, getAlgorithmName, SINGLE_METHODS } from '../../lib/algorithms';
import { formatBytes, formatNumber, formatPercent } from '../../lib/format';
import type { AdaptiveBlock, AlgorithmResult } from '../../lib/types';

const BLOCK_METHODS: AdaptiveBlock['method'][] = ['huffman', 'lzw', 'lz77', 'hybrid', 'stored'];

function methodColour(method: AdaptiveBlock['method']): string {
  return method === 'stored' ? 'var(--series-stored)' : getAlgorithmColour(method);
}

function methodName(method: AdaptiveBlock['method']): string {
  return method === 'stored' ? 'Stored as is' : getAlgorithmName(method);
}

export function AdaptiveBlockMap({ results }: { results: AlgorithmResult[] }) {
  const adaptive = results.find((result) => result.id === 'adaptive');
  if (!adaptive || adaptive.error || !adaptive.blocks) return null;

  const singles = results.filter((result) => SINGLE_METHODS.includes(result.id) && !result.error);
  if (singles.length === 0) return null;
  const best = singles.reduce((winner, result) =>
    result.compressedBytes < winner.compressedBytes ? result : winner,
  );
  const difference = best.compressedBytes - adaptive.compressedBytes;
  const differencePercent = (100 * Math.abs(difference)) / best.compressedBytes;

  const blocks = adaptive.blocks;
  let offset = 0;
  const cells = blocks.map((block, index) => {
    const start = offset;
    offset += block.originalBytes;
    return { block, index, start };
  });

  return (
    <div className="stack">
      <div className="card__header" style={{ marginBottom: 0 }}>
        <h2>Adaptive: a method for each block</h2>
        <p className="card__note">
          The file was cut into {formatNumber(blocks.length)}{' '}
          {blocks.length === 1 ? 'block' : 'blocks'} of up to 64 KB, and each block was compressed
          four ways. Each square is one block, coloured by the method that made it smallest.
        </p>
      </div>

      <div className={`notice ${difference > 0 ? 'notice--info' : ''}`} role="status">
        <span className="notice__icon" aria-hidden="true">
          {difference > 0 ? '✓' : '='}
        </span>
        <span>
          {difference > 0
            ? `Adaptive came out ${formatNumber(difference)} bytes (${formatPercent(differencePercent)}) smaller than the best single method, ${best.name} (${formatBytes(adaptive.compressedBytes)} against ${formatBytes(best.compressedBytes)}).`
            : `Adaptive came out ${formatNumber(-difference)} bytes (${formatPercent(differencePercent)}) larger than the best single method, ${best.name} (${formatBytes(adaptive.compressedBytes)} against ${formatBytes(best.compressedBytes)}). On a file that is one kind of data throughout, splitting it into blocks costs more than choosing per block gains.`}
        </span>
      </div>

      <div className="block-map" role="img" aria-label={`Methods chosen for each block: ${blocks.map((block) => methodName(block.method)).join(', ')}`}>
        {cells.map(({ block, index, start }) => (
          <span
            key={index}
            className={`block-map__cell${block.method === 'stored' ? ' block-map__cell--stored' : ''}`}
            style={{ ['--series-colour' as string]: methodColour(block.method) }}
            title={`Block ${index + 1}: bytes ${formatNumber(start)}–${formatNumber(start + block.originalBytes - 1)}. ${methodName(block.method)}, ${formatNumber(block.originalBytes)} → ${formatNumber(block.compressedBytes)} bytes.`}
          />
        ))}
      </div>

      <div className="table-wrap">
        <table>
          <caption>How many blocks each method won, and what they came to.</caption>
          <thead>
            <tr>
              <th scope="col">Method</th>
              <th scope="col" className="numeric">Blocks</th>
              <th scope="col" className="numeric">Bytes in</th>
              <th scope="col" className="numeric">Bytes out</th>
            </tr>
          </thead>
          <tbody>
            {BLOCK_METHODS.map((method) => {
              const won = blocks.filter((block) => block.method === method);
              if (won.length === 0) return null;
              return (
                <tr key={method}>
                  <th scope="row">
                    <span className="series-key" style={{ ['--series-colour' as string]: methodColour(method) }}>
                      <span className="series-key__swatch" aria-hidden="true" />
                      {methodName(method)}
                    </span>
                  </th>
                  <td className="numeric">{formatNumber(won.length)}</td>
                  <td className="numeric">{formatBytes(won.reduce((sum, block) => sum + block.originalBytes, 0))}</td>
                  <td className="numeric">{formatBytes(won.reduce((sum, block) => sum + block.compressedBytes, 0))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="card__note">
        Bytes out include each block&rsquo;s 5 bytes of framing (which method, and how long). Hover
        a square to see its block.
      </p>
    </div>
  );
}
