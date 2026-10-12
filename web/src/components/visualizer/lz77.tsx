// LZ77, one token at a time.
//
// The tokens are the ones the engine's encoder wrote, read back from its
// output. Alongside each, the engine also searched the whole window by brute
// force for the longest match available at that position, which is what lets
// a step say "nothing of 3 bytes or more appeared earlier" as a checked fact
// rather than an assumption.

import type { Lz77Trace, Lz77TraceToken } from '../../lib/types';
import { ByteStrip, bytesLabel, plural, symbolLabel, ToneKey, type CellTone, type VisualStep } from './common';

function tokenLength(token: Lz77TraceToken): number {
  return token.kind === 'match' ? token.length : 1;
}

function TokenList({ trace, upTo }: { trace: Lz77Trace; upTo: number }) {
  const shown = trace.tokens.slice(0, upTo + 1);
  return (
    <div className="table-wrap token-list">
      <table>
        <thead>
          <tr>
            <th scope="col" className="numeric">
              #
            </th>
            <th scope="col">Token</th>
            <th scope="col">Stands for</th>
            <th scope="col" className="numeric">
              Bits
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((token, index) => (
            <tr key={index} className={index === upTo ? 'row--winner' : undefined}>
              <td className="numeric">{index + 1}</td>
              <td>
                <code>
                  {token.kind === 'match' ? `match (${token.distance}, ${token.length})` : `literal ${symbolLabel(token.byte)}`}
                </code>
              </td>
              <td>
                <code>{bytesLabel(trace.input.slice(token.position, token.position + tokenLength(token)))}</code>
              </td>
              <td className="numeric">{token.bits}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function buildLz77Steps(trace: Lz77Trace): VisualStep[] {
  const steps: VisualStep[] = [];
  const { input, tokens } = trace;
  const windowKb = Math.round(trace.windowBytes / 1024);
  let bitsSoFar = 0;

  tokens.forEach((token, index) => {
    bitsSoFar += token.bits;
    const start = token.position;
    const length = tokenLength(token);
    const end = start + length;
    const sourceStart = token.kind === 'match' ? start - token.distance : -1;
    const sourceEnd = token.kind === 'match' ? sourceStart + token.length : -1;

    const tone = (cell: number): CellTone => {
      if (cell >= start && cell < end) return token.kind === 'match' ? 'target' : 'literal';
      if (cell >= sourceStart && cell < Math.min(sourceEnd, start)) return 'source';
      if (cell < start) return 'done';
      return undefined;
    };

    let title: string;
    let what: string;
    let why: string;
    if (token.kind === 'literal') {
      title = `Literal ${bytesLabel([token.byte])}`;
      what =
        start === 0
          ? `This is the first byte, so there is nothing to refer back to. Write ${bytesLabel([token.byte])} as a literal: a 1 flag bit and its 8 bits, 9 bits in all.`
          : token.longestAvailable === 0
          ? `Nothing before position ${start} starts with ${bytesLabel([token.byte])}, so write it as a literal: a 1 flag bit and its 8 bits, 9 bits in all.`
          : `The longest earlier copy of what comes next is only ${plural(token.longestAvailable, 'byte')} (${token.longestAvailableDistance} back), shorter than the ${trace.minMatch}-byte minimum, so write ${bytesLabel([token.byte])} as a literal: 9 bits.`;
      why = `A reference costs 24 bits, so it only saves space when it replaces at least ${trace.minMatch} bytes (${trace.minMatch * 9} bits as literals). Below that, LZ77 writes the byte itself.`;
    } else {
      const copied = bytesLabel(input.slice(start, end));
      const overlaps = token.distance < token.length;
      title = `Match (${token.distance}, ${token.length})`;
      what = `The next ${plural(token.length, 'byte')}, ${copied}, also appear ${token.distance} back, at position ${sourceStart}. Write a reference: a 0 flag bit, the distance in 15 bits and the length in 8, 24 bits instead of ${token.length * 9} as literals.`;
      why = overlaps
        ? `The copy overlaps the bytes it produces: the distance (${token.distance}) is shorter than the length (${token.length}). That is allowed, because the decoder copies one byte at a time, so every byte it reads has already been written. This is how LZ77 turns a run into a single token.`
        : token.length < token.longestAvailable
          ? `A longer match (${token.longestAvailable} bytes) exists, but the engine stops searching after a bounded number of candidates so that repetitive files cannot make it slow; it takes the best it found.`
          : `LZ77 searches the window behind the cursor (here up to ${windowKb} KB, which covers this whole input) for the longest match. This is the longest one available, which the engine also checked by brute force.`;
    }

    steps.push({
      title,
      what,
      why,
      view: (
        <>
          <ByteStrip bytes={input} tone={tone} />
          <ToneKey
            entries={
              token.kind === 'match'
                ? [
                    { tone: 'source', label: 'Earlier copy' },
                    { tone: 'target', label: 'Replaced by the reference' },
                    { tone: 'done', label: 'Already encoded (the search window)' },
                  ]
                : [
                    { tone: 'literal', label: 'Written as a literal' },
                    { tone: 'done', label: 'Already encoded (the search window)' },
                  ]
            }
          />
          <p className="card__note" style={{ marginTop: 10 }}>
            {plural(index + 1, 'token')} so far, {plural(bitsSoFar, 'bit')} for the first {plural(end, 'byte')} ({end * 8} bits
            uncompressed).
          </p>
          <TokenList trace={trace} upTo={index} />
        </>
      ),
    });
  });

  const matches = tokens.filter((token) => token.kind === 'match');
  const coveredByMatches = matches.reduce((total, token) => total + tokenLength(token), 0);
  steps.push({
    title: 'Result',
    what: `${plural(tokens.length, 'token')}: ${plural(tokens.length - matches.length, 'literal')} and ${plural(matches.length, 'match', 'matches')}, the matches covering ${plural(coveredByMatches, 'byte')}. That is ${plural(trace.payloadBits, 'bit')} for ${input.length * 8} bits of input; with the 12-byte header the output is ${plural(trace.compressedBytes, 'byte')}.`,
    why: 'The decoder reads the tokens in order, writing literals as they are and copying each match from the bytes it has already written. LZ77 plus Huffman coding of these tokens is exactly what the LZ77 + Huffman method, and DEFLATE, do next.',
    view: (
      <>
        <ByteStrip bytes={input} tone={() => 'done'} />
        <TokenList trace={trace} upTo={tokens.length - 1} />
      </>
    ),
  });

  return steps;
}
