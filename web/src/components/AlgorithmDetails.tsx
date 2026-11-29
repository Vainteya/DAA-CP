// The counters each codec reports about its own work on this file.
//
// These are what turn a ratio into an explanation: LZ77's match count says
// whether the file actually repeated itself, Huffman's average code length
// says how close it got to the entropy floor, and LZW's dictionary resets say
// whether the file outgrew its 16-bit dictionary, and the hybrid's LZ77 stage
// size against its final size says how much the Huffman stage added, the
// adaptive codec's block counts say which method won where, and the smart
// codec's part counts say where the data changed.

import { getAlgorithmColour, inAlgorithmOrder } from '../lib/algorithms';
import { formatBits, formatBytes, formatDetailValue, humaniseKey } from '../lib/format';
import type { AlgorithmResult, FileProfile } from '../lib/types';

/** Extra context worth saying next to a particular counter. */
const COUNTER_NOTES: Record<string, string> = {
  averageCodeBits: 'Compare with the file entropy below: Huffman cannot beat it.',
  headerBytes: 'The stored code tree, which is the overhead Huffman pays.',
  dictionaryResets: 'Each reset means the 16-bit dictionary filled and started over.',
  matchTokens: 'Each match stands in for 3 to 258 bytes at a cost of 24 bits.',
  literalTokens: 'Bytes with no usable match, written as-is for 9 bits each.',
  longestMatch: 'The longest repeat found inside the 32 KB window.',
};

/**
 * The hybrid reports some of the same counters with a different meaning: its
 * tokens are Huffman-coded rather than written at fixed widths.
 */
const HYBRID_COUNTER_NOTES: Record<string, string> = {
  tokens: 'Tokens from the LZ77 stage, before Huffman coding.',
  matchTokens: 'References found by the LZ77 stage, now with variable-length codes.',
  literalTokens: 'Bytes with no usable match, now coded by frequency instead of 9 bits each.',
  lz77StageBytes: 'Exactly what plain LZ77 produces. The gap to the compressed size is what Huffman added.',
  literalLengthSymbols: 'Distinct literal bytes and match lengths, out of 512 possible.',
  distanceSymbols: 'Distinct distance ranges used, out of 30.',
  averageTokenBits: 'Plain LZ77 spends 9 bits on a literal and 24 on a match.',
  headerBytes: 'The two stored Huffman trees, which is the overhead this method pays.',
};

const ADAPTIVE_COUNTER_NOTES: Record<string, string> = {
  blockBytes: 'Each block is compressed on its own, four ways.',
  blocks: 'The last block holds whatever is left over.',
  storedBlocks: 'Blocks no method could shrink, kept as they are.',
  framingBytes: 'The header, plus 5 bytes per block saying which method and how long.',
};

const SMART_COUNTER_NOTES: Record<string, string> = {
  windowBytes: 'The file is read in windows of this size when deciding where to cut.',
  splitSavingBytes: 'A new part starts when a window looks this many bytes better off on its own.',
  parts: 'One part means the file looked like one kind of data throughout.',
  compressionsRun: 'One per part. The adaptive codec runs four per 64 KB block.',
  storedParts: 'Parts the chosen method could not shrink, kept as they are.',
  framingBytes: 'The header, plus 9 bytes per part saying which method and how long.',
};

function noteFor(result: AlgorithmResult, key: string): string | undefined {
  if (result.id === 'hybrid') return HYBRID_COUNTER_NOTES[key];
  if (result.id === 'adaptive') return ADAPTIVE_COUNTER_NOTES[key];
  if (result.id === 'smart') return SMART_COUNTER_NOTES[key];
  return COUNTER_NOTES[key];
}

export function AlgorithmDetails({
  results,
  profile,
}: {
  results: AlgorithmResult[];
  profile: FileProfile;
}) {
  return (
    <div className="grid-two">
      {inAlgorithmOrder(results).map((result) => (
        <div
          className="card algorithm-card"
          key={result.id}
          style={{ ['--series-colour' as string]: getAlgorithmColour(result.id) }}
        >
          <div className="card__header">
            <h3>{result.name}</h3>
            <p className="card__note">What this algorithm did with this file.</p>
          </div>

          {result.error ? (
            <div className="notice notice--error" role="alert">
              <span className="notice__icon" aria-hidden="true">
                !
              </span>
              <span>{result.error}</span>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <tbody>
                  {Object.entries(result.details).map(([key, value]) => (
                    <tr key={key}>
                      <th scope="row" style={{ whiteSpace: 'normal', fontWeight: 400 }}>
                        {humaniseKey(key)}
                        {noteFor(result, key) ? (
                          <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                            {noteFor(result, key)}
                          </div>
                        ) : null}
                      </th>
                      <td className="numeric" style={{ fontWeight: 500 }}>
                        {formatDetailValue(key, value)}
                      </td>
                    </tr>
                  ))}
                  {result.id === 'huffman' ? (
                    <tr>
                      <th scope="row" style={{ whiteSpace: 'normal', fontWeight: 400 }}>
                        File entropy
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                          The theoretical floor for any per-byte code, at{' '}
                          {formatBytes(profile.entropyFloorBytes)} for this file.
                        </div>
                      </th>
                      <td className="numeric" style={{ fontWeight: 500 }}>
                        {formatBits(profile.shannonEntropyBitsPerByte)}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
