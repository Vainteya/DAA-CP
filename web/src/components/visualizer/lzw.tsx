// LZW, one input byte at a time.
//
// Every step is a step the engine's encoder took: start a match, extend it
// while the dictionary knows it, or output it and add a new entry. The
// picture shows the input with the current match, the dictionary as it has
// grown so far, and the codes written so far with their widths.

import type { LzwStep, LzwTrace } from '../../lib/types';
import { ByteStrip, bytesLabel, plural, ToneKey, type CellTone, type VisualStep } from './common';

interface Emission {
  code: number;
  bytes: number[];
  width: number;
}

interface DictionaryEntry {
  code: number;
  bytes: number[];
}

function View({
  trace,
  step,
  dictionary,
  emitted,
}: {
  trace: LzwTrace;
  step: LzwStep;
  dictionary: DictionaryEntry[];
  emitted: Emission[];
}) {
  const position = step.position;
  const current = step.current ?? [];
  const justEmitted = step.emitted ?? [];

  // Cell roles. On an emit, the bytes just output end at the byte before this
  // one, and the new match starts at this byte. On finish, the output ends at
  // the last byte.
  const emitEnd = step.action === 'finish' ? trace.input.length : position;
  const emitStart = emitEnd - justEmitted.length;
  const currentEnd = step.action === 'finish' ? -1 : position + 1;
  const currentStart = currentEnd - current.length;

  const tone = (index: number): CellTone => {
    if (step.action !== 'extend' && step.action !== 'start' && index >= emitStart && index < emitEnd) return 'source';
    if (index >= currentStart && index < currentEnd) return 'current';
    if (index < Math.max(currentStart, 0) || step.action === 'finish') return 'done';
    return undefined;
  };

  const totalBits = emitted.reduce((total, emission) => total + emission.width, 0);
  const newest = step.addedCode;

  return (
    <>
      <ByteStrip bytes={trace.input} tone={tone} />
      <ToneKey
        entries={[
          { tone: 'current', label: 'Current match' },
          { tone: 'source', label: 'Just output' },
          { tone: 'done', label: 'Already encoded' },
        ]}
      />
      <div className="grid-two" style={{ marginTop: 14 }}>
        <div>
          <h4 className="visual__subheading">Dictionary</h4>
          <p className="card__note">Codes 0 to 255 are the single bytes; 256 is reserved for “clear”.</p>
          <div className="table-wrap dictionary">
            <table>
              <thead>
                <tr>
                  <th scope="col" className="numeric">
                    Code
                  </th>
                  <th scope="col">String</th>
                </tr>
              </thead>
              <tbody>
                {dictionary.length === 0 ? (
                  <tr>
                    <td colSpan={2} style={{ color: 'var(--text-muted)' }}>
                      Nothing added yet
                    </td>
                  </tr>
                ) : (
                  dictionary.map((entry) => (
                    <tr key={entry.code} className={entry.code === newest ? 'row--winner' : undefined}>
                      <td className="numeric">{entry.code}</td>
                      <td>
                        <code>{bytesLabel(entry.bytes)}</code>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <h4 className="visual__subheading">Output so far</h4>
          <p className="card__note">
            {plural(emitted.length, 'code')}, {plural(totalBits, 'bit')}, against {trace.input.length * 8} bits of input.
          </p>
          <div className="queue">
            {emitted.map((emission, index) => (
              <span
                key={index}
                className={index === emitted.length - 1 && step.emittedCode !== undefined ? 'queue__item queue__item--taken' : 'queue__item'}
                title={`${bytesLabel(emission.bytes)} in ${emission.width} bits`}
              >
                {emission.code}
                <span className="queue__meta">
                  {bytesLabel(emission.bytes)} · {emission.width}b
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

export function buildLzwSteps(trace: LzwTrace): VisualStep[] {
  const steps: VisualStep[] = [];
  const dictionary: DictionaryEntry[] = [];
  const emitted: Emission[] = [];
  let previousWidth = 9;

  for (const step of trace.steps) {
    if (step.reset) dictionary.length = 0;
    if (step.emittedCode !== undefined) {
      emitted.push({ code: step.emittedCode, bytes: step.emitted ?? [], width: step.width ?? 9 });
    }
    if (step.addedCode !== undefined && step.added) {
      dictionary.push({ code: step.addedCode, bytes: step.added });
    }

    const byte = step.byte !== undefined ? bytesLabel([step.byte]) : '';
    let title: string;
    let what: string;
    let why: string;
    const widened = step.width !== undefined && step.width !== previousWidth;

    switch (step.action) {
      case 'start':
        title = `Read ${byte}`;
        what = `Read ${byte}. Every single byte is already in the dictionary, so the current match is ${byte}, code ${step.currentCode}.`;
        why = 'LZW starts with all 256 one-byte strings. Both the encoder and the decoder know them without anything being sent.';
        break;
      case 'extend':
        title = `Extend to ${bytesLabel(step.current ?? [])}`;
        what = `Read ${byte}. ${bytesLabel(step.candidate ?? [])} is in the dictionary as code ${step.currentCode}, so the match grows to ${bytesLabel(step.current ?? [])}.`;
        why = 'LZW always takes the longest string it already knows: one code for a longer string is where the saving comes from.';
        break;
      case 'emit':
        title = `Output ${step.emittedCode}, add ${step.addedCode}`;
        what = `Read ${byte}. ${bytesLabel(step.candidate ?? [])} is not in the dictionary. Output the code for ${bytesLabel(step.emitted ?? [])}, ${step.emittedCode}, in ${step.width} bits; add ${bytesLabel(step.added ?? [])} as code ${step.addedCode}; and start a new match from ${byte}.`;
        why = `The next time ${bytesLabel(step.added ?? [])} appears it will cost a single code. The decoder adds the same entry from the codes it reads, so the dictionary is never sent.${
          widened ? ` Codes are now ${step.width} bits wide, because the dictionary has grown past what ${previousWidth} bits can number.` : ''
        }${step.reset ? ' The dictionary was full, so the encoder wrote the clear code and started it again.' : ''}`;
        break;
      case 'finish':
      default:
        title = 'End of input';
        what = `No more input. Output the code for the current match ${bytesLabel(step.emitted ?? [])}, ${step.emittedCode}, in ${step.width} bits.`;
        why = `In total ${plural(emitted.length, 'code')} took ${plural(trace.payloadBits, 'bit')} for ${plural(trace.input.length, 'byte')} (${trace.input.length * 8} bits). With the 12-byte header the output is ${plural(trace.compressedBytes, 'byte')}. LZW pays off once strings repeat enough for the dictionary to be reused; on a short input most codes still stand for one or two bytes.`;
        break;
    }
    if (step.width !== undefined) previousWidth = step.width;

    steps.push({
      title,
      what,
      why,
      view: <View trace={trace} step={step} dictionary={[...dictionary]} emitted={[...emitted]} />,
    });
  }

  return steps;
}
