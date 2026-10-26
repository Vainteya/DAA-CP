// The dark TERMINAL.SYS panel: lines type out one after another, then a
// blinking underscore waits at the end.
//
// The panel only displays what it is given. Callers build the lines from real
// state (a measured run, the upload in progress, the API's health), so the
// terminal look never stands in for numbers nobody measured.
//
// When lines are appended (an upload moving to its next stage), typing carries
// on from where it was; a new `resetKey` starts the whole log over.

import { useReducedMotion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';

export interface TerminalLine {
  text: string;
  tone?: 'command' | 'ok' | 'error' | 'dim' | 'accent';
}

const CHARS_PER_TICK = 6;
const TICK_MS = 16;
const LINE_PAUSE_TICKS = 4;

export function TerminalPanel({
  title = 'TERMINAL.SYS',
  caption,
  lines,
  resetKey,
}: {
  title?: string;
  /** Shown on the right of the title bar, e.g. what the log was built from. */
  caption?: string;
  lines: TerminalLine[];
  resetKey?: string;
}) {
  const reduceMotion = useReducedMotion();
  const total = useMemo(() => lines.reduce((sum, line) => sum + line.text.length, 0), [lines]);
  // Ticks spent so far; each line costs its length in characters plus a pause.
  const [typed, setTyped] = useState(0);

  useEffect(() => {
    setTyped(0);
  }, [resetKey]);

  const budget = total + lines.length * LINE_PAUSE_TICKS * CHARS_PER_TICK;

  useEffect(() => {
    if (reduceMotion || typed >= budget) return;
    const timer = window.setTimeout(() => setTyped((value) => value + CHARS_PER_TICK), TICK_MS);
    return () => window.clearTimeout(timer);
  }, [typed, budget, reduceMotion]);

  // Work out how much of each line is visible for the current position.
  let remaining = reduceMotion ? Number.POSITIVE_INFINITY : typed;
  const visible: Array<{ line: TerminalLine; shown: string }> = [];
  for (const line of lines) {
    if (remaining <= 0) break;
    visible.push({ line, shown: line.text.slice(0, remaining) });
    remaining -= line.text.length + LINE_PAUSE_TICKS * CHARS_PER_TICK;
  }

  return (
    <section className="terminal" aria-label={`${title} log`}>
      <div className="terminal__bar">
        <span className="terminal__title">
          <span className="terminal__light" aria-hidden="true" />
          {title}
        </span>
        {caption ? <span className="terminal__caption">{caption}</span> : null}
      </div>
      {/* The whole log is available to assistive tech at once; the typing is visual only. */}
      <pre className="visually-hidden">{lines.map((line) => line.text).join('\n')}</pre>
      <pre className="terminal__body" aria-hidden="true">
        {visible.map(({ line, shown }, index) => (
          <div key={index} className={`terminal__line terminal__line--${line.tone ?? 'plain'}`}>
            {shown}
            {index === visible.length - 1 ? <span className="terminal__cursor">_</span> : null}
          </div>
        ))}
        {visible.length === 0 ? <span className="terminal__cursor">_</span> : null}
      </pre>
    </section>
  );
}
