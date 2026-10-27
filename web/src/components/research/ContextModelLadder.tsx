// How small this file could get, by how much of its structure a coder uses.
//
// Order 0 looks at each byte on its own (Huffman's limit). Order 1 and order 2
// predict each byte from the one or two bytes before it. These three sizes
// are calculated by the engine from the file, not measured by compressing it:
// this project does not include the arithmetic coder that would reach the
// order-1 and order-2 sizes. They are sizes such a coder could reach, though,
// not theoretical limits, because the model learns as it goes and pays for
// what it learns. The last row is a real, measured compression for scale.

import { getAlgorithmName } from '../../lib/algorithms';
import { formatBits, formatBytes } from '../../lib/format';
import type { AlgorithmResult, FileProfile } from '../../lib/types';

interface Rung {
  label: string;
  note: string;
  bytes: number;
  measured: boolean;
}

export function ContextModelLadder({
  profile,
  results,
}: {
  profile: FileProfile;
  results: AlgorithmResult[];
}) {
  if (profile.order1ModelBytes === undefined || profile.order2ModelBytes === undefined || profile.bytes === 0) {
    return (
      <p className="card__note">
        This run was measured by an older engine that did not calculate context-model sizes.
        Compress the file again to see them.
      </p>
    );
  }

  const measured = results.filter((result) => !result.error && result.lossless);
  const best = measured.reduce<AlgorithmResult | null>(
    (winner, result) => (winner === null || result.compressedBytes < winner.compressedBytes ? result : winner),
    null,
  );

  const rungs: Rung[] = [
    { label: 'Original file', note: 'no compression', bytes: profile.bytes, measured: true },
    {
      label: 'Order 0: each byte alone',
      note: 'how common each byte value is; Huffman cannot go below this',
      bytes: profile.entropyFloorBytes,
      measured: false,
    },
    {
      label: 'Order 1: after 1 byte',
      note: 'each byte predicted from the byte before it',
      bytes: profile.order1ModelBytes,
      measured: false,
    },
    {
      label: 'Order 2: after 2 bytes',
      note: 'each byte predicted from the two bytes before it',
      bytes: profile.order2ModelBytes,
      measured: false,
    },
  ];
  if (best) {
    rungs.push({ label: `Best measured: ${getAlgorithmName(best.id)}`, note: 'really compressed', bytes: best.compressedBytes, measured: true });
  }
  const widest = Math.max(...rungs.map((rung) => rung.bytes));

  return (
    <div className="stack">
      <div className="card__header" style={{ marginBottom: 0 }}>
        <h2>How much does context help?</h2>
        <p className="card__note">
          The more of the bytes before it a coder looks at, the better it can guess the next byte,
          and the smaller the file gets. The gap between the order-0 row and the others is
          structure that only shows up in context, which is what the dictionary methods use.
        </p>
      </div>
      <div className="ladder">
        {rungs.map((rung) => (
          <div className={`ladder__row${rung.measured ? '' : ' ladder__row--calculated'}`} key={rung.label}>
            <div className="ladder__label">
              <strong>{rung.label}</strong>
              <span>{rung.note}</span>
            </div>
            <div className="ladder__track">
              <div className="ladder__bar" style={{ width: `${Math.max(0.5, (100 * rung.bytes) / widest)}%` }} />
            </div>
            <div className="ladder__value">
              {formatBytes(rung.bytes)}
              <span>{formatBits((8 * rung.bytes) / profile.bytes)}/byte</span>
            </div>
          </div>
        ))}
      </div>
      <p className="card__note">
        Orange rows are measured; hatched rows are calculated from the file. The order-1 and
        order-2 sizes are what an arithmetic coder using that context would produce, counting the
        cost of learning the statistics as it goes, so they are sizes a real coder can reach rather
        than limits. This project does not include that coder, so those two rows are not
        measured compressions. On random data they come out slightly above the original size,
        which is correct: no context makes random bytes predictable.
      </p>
    </div>
  );
}
