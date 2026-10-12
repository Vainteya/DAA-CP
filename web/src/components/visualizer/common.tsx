// Pieces shared by the three step-by-step visualisers.
//
// A trace from the engine is turned into a list of steps up front. Each step
// says what just happened and why, and carries the picture of the algorithm's
// state at that moment, so stepping backwards is as cheap as stepping forwards
// and every step can be linked to by number.

import type { ReactNode } from 'react';

export interface VisualStep {
  title: string;
  /** What the algorithm just did, in terms of this input. */
  what: string;
  /** Why it did that: the rule behind the step. */
  why: string;
  view: ReactNode;
}

/**
 * How a byte is shown. Printable ASCII is itself, a space is "␣" so it can be
 * seen, and anything else (control bytes, the parts of a multi-byte UTF-8
 * character) is its hex value.
 */
export function symbolLabel(byte: number): string {
  if (byte === 32) return '␣';
  if (byte > 32 && byte < 127) return String.fromCharCode(byte);
  return `0x${byte.toString(16).toUpperCase().padStart(2, '0')}`;
}

/** A run of bytes as text, quoted, with the same conventions as symbolLabel. */
export function bytesLabel(bytes: number[]): string {
  return `“${bytes.map(symbolLabel).join('')}”`;
}

export type CellTone = 'done' | 'current' | 'source' | 'target' | 'literal' | 'next' | undefined;

/**
 * The input, one cell per byte, with each cell's role at this step. Position
 * numbers underneath make "7 bytes back" countable on screen.
 */
export function ByteStrip({
  bytes,
  tone,
  caption,
}: {
  bytes: number[];
  tone: (index: number) => CellTone;
  caption?: ReactNode;
}) {
  return (
    <div className="byte-strip-wrap">
      <div className="byte-strip" role="img" aria-label={`Input: ${bytes.map(symbolLabel).join(' ')}`}>
        {bytes.map((byte, index) => {
          const cellTone = tone(index);
          return (
            <div key={index} className={`byte-cell${cellTone ? ` byte-cell--${cellTone}` : ''}`}>
              <span className="byte-cell__char">{symbolLabel(byte)}</span>
              <span className="byte-cell__index">{index}</span>
            </div>
          );
        })}
      </div>
      {caption ? <p className="card__note" style={{ marginTop: 6 }}>{caption}</p> : null}
    </div>
  );
}

/** A small key for the cell tones a visualiser uses. */
export function ToneKey({ entries }: { entries: Array<{ tone: Exclude<CellTone, undefined>; label: string }> }) {
  return (
    <div className="legend" style={{ marginTop: 8 }}>
      {entries.map((entry) => (
        <span key={entry.tone} className="series-key">
          <span className={`tone-swatch byte-cell--${entry.tone}`} aria-hidden="true" />
          {entry.label}
        </span>
      ))}
    </div>
  );
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
