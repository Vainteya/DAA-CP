// Visualiser: watch one algorithm work through a short string, step by step.
//
// The text is sent to the engine, which runs the real algorithm on it and
// records every step as it goes. To prove the record is the real run and not
// a re-enactment, the engine rebuilds the compressed stream from the recorded
// steps and compares it byte for byte with what its own encoder wrote; the
// badge at the top of the page shows the result of that check.
//
// Controls are built for a live demo: buttons, a scrubber, autoplay, and the
// arrow keys and space bar when the page has focus.

import { useCallback, useEffect, useMemo, useState } from 'react';

import { ErrorNotice, LoadingState } from '../components/EmptyState';
import { Stagger } from '../components/sys/motion';
import { PageHeader, SysMeta } from '../components/sys/SysMeta';
import type { VisualStep } from '../components/visualizer/common';
import { buildHuffmanSteps } from '../components/visualizer/huffman';
import { buildLz77Steps } from '../components/visualizer/lz77';
import { buildLzwSteps } from '../components/visualizer/lzw';
import { getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import { ApiError, fetchTrace } from '../lib/api';
import { useRuns } from '../lib/RunsProvider';
import type { Trace, TraceAlgorithm } from '../lib/types';

const ALGORITHMS: TraceAlgorithm[] = ['huffman', 'lzw', 'lz77'];

const PRESETS = ['ABRACADABRA', 'TOBEORNOTTOBEORTOBEORNOT', 'mississippi', 'abababababababab', 'AAAAAAAAAAAA'];

const SPEEDS = [
  { label: 'Slow', ms: 2600 },
  { label: 'Normal', ms: 1500 },
  { label: 'Fast', ms: 700 },
];

function buildSteps(trace: Trace): VisualStep[] {
  switch (trace.algorithm) {
    case 'huffman':
      return buildHuffmanSteps(trace);
    case 'lzw':
      return buildLzwSteps(trace);
    case 'lz77':
      return buildLz77Steps(trace);
  }
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function VisualizerPage() {
  const { health } = useRuns();
  const maxBytes = health?.maxTraceBytes ?? 200;
  const [draft, setDraft] = useState('ABRACADABRA');
  const [text, setText] = useState('ABRACADABRA');
  const [algorithm, setAlgorithm] = useState<TraceAlgorithm>('huffman');
  const [trace, setTrace] = useState<Trace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(SPEEDS[1].ms);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPlaying(false);
    fetchTrace(algorithm, text)
      .then((result) => {
        if (cancelled) return;
        setTrace(result);
        setIndex(0);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setTrace(null);
        setError(failure instanceof ApiError || failure instanceof Error ? failure.message : 'The trace failed.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [algorithm, text]);

  const steps = useMemo(() => (trace ? buildSteps(trace) : []), [trace]);
  const last = Math.max(steps.length - 1, 0);
  const step = steps[Math.min(index, last)];

  const go = useCallback((target: number) => setIndex(Math.min(Math.max(target, 0), last)), [last]);

  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => go(index + 1), speed);
    return () => clearTimeout(timer);
  }, [playing, index, last, speed, go]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      // Typing in the text box must not move the steps.
      // The scrubber handles the arrow keys itself.
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setPlaying(false);
        go(index + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setPlaying(false);
        go(index - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        setPlaying(false);
        go(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        setPlaying(false);
        go(last);
      } else if (event.key === ' ' && target?.tagName !== 'BUTTON') {
        event.preventDefault();
        setPlaying((current) => !current);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, index, last]);

  const draftBytes = utf8Length(draft);
  const draftTooLong = draftBytes > maxBytes;

  function submit(value: string) {
    if (value.length === 0 || utf8Length(value) > maxBytes) return;
    setDraft(value);
    setText(value);
  }

  return (
    <Stagger className="stack">
      <PageHeader
        section="STEP_TRACE"
        code="040"
        status={loading ? 'TRACING' : trace ? 'TRACE LOADED' : 'IDLE'}
        tone={loading ? 'live' : 'neutral'}
        title="Step-by-step visualizer"
      >
        Type a short string and step through what each algorithm does with it: the Huffman tree being built,
        the LZW dictionary growing, and LZ77 finding its matches. The steps are recorded by the C++ engine while
        it compresses your text, not replayed from a script.
      </PageHeader>

      <section className="card">
        <SysMeta section="INPUT_STRING" code="041" status={`${draftBytes}/${maxBytes} BYTES`} />
        <form
          className="visual-input"
          onSubmit={(event) => {
            event.preventDefault();
            submit(draft);
          }}
        >
          <label className="visual-input__label" htmlFor="visualiser-text">
            Text to compress
          </label>
          <div className="visual-input__row">
            <input
              id="visualiser-text"
              className="text-input"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <button type="submit" className="button" disabled={draft.length === 0 || draftTooLong || draft === text}>
              Show the steps
            </button>
          </div>
          <p className="card__note" style={draftTooLong ? { color: 'var(--danger)' } : undefined}>
            {draftBytes} of {maxBytes} bytes.
            {draftTooLong ? ' Shorten it so every step stays readable.' : ' Non-ASCII characters take several bytes each and are shown in hex.'}
          </p>
          <div className="pill-row" style={{ marginTop: 8 }}>
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={preset === text ? 'chip chip--active' : 'chip'}
                onClick={() => submit(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
        </form>
      </section>

      <div className="segmented" role="tablist" aria-label="Algorithm">
        {ALGORITHMS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === algorithm}
            className={id === algorithm ? 'segmented__option segmented__option--active' : 'segmented__option'}
            onClick={() => setAlgorithm(id)}
          >
            <span className="series-key" style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}>
              <span className="series-key__swatch" aria-hidden="true" />
              {getAlgorithmName(id)}
            </span>
          </button>
        ))}
      </div>

      {error ? <ErrorNotice message={error} /> : null}

      {loading && !trace ? <LoadingState label="Running the engine" /> : null}

      {trace && step ? (
        <section
          className="card algorithm-card visual"
          style={{ ['--series-colour' as string]: getAlgorithmColour(trace.algorithm) }}
          aria-busy={loading}
        >
          <SysMeta
            section={`TRACE_${trace.algorithm.toUpperCase()}`}
            code="042"
            status={`STEP ${Math.min(index, last) + 1}/${steps.length}`}
            tone={playing ? 'live' : 'neutral'}
          />
          <div className={`notice ${trace.engineMatch && trace.roundTrip ? 'notice--info' : 'notice--error'}`} role="status">
            <span className="notice__icon" aria-hidden="true">
              {trace.engineMatch && trace.roundTrip ? '✓' : '!'}
            </span>
            <span>
              {trace.engineMatch && trace.roundTrip
                ? `Checked against the engine: rebuilding the compressed stream from these steps gives exactly the ${trace.compressedBytes} bytes its encoder wrote, and decoding them gives your text back.`
                : 'These steps did not reproduce the engine’s output exactly. That is a bug in the visualizer, so do not rely on them.'}
            </span>
          </div>

          <div className="stepper">
            <div className="stepper__buttons">
              <button type="button" className="button button--quiet button--small" onClick={() => { setPlaying(false); go(0); }} disabled={index === 0}>
                Reset
              </button>
              <button type="button" className="button button--quiet button--small" onClick={() => { setPlaying(false); go(index - 1); }} disabled={index === 0} aria-label="Previous step">
                ‹ Previous
              </button>
              <button
                type="button"
                className="button button--small"
                onClick={() => {
                  if (index >= last) go(0);
                  setPlaying((current) => !current);
                }}
                aria-pressed={playing}
              >
                {playing ? 'Pause' : index >= last ? 'Replay' : 'Play'}
              </button>
              <button type="button" className="button button--quiet button--small" onClick={() => { setPlaying(false); go(index + 1); }} disabled={index >= last} aria-label="Next step">
                Next ›
              </button>
              <label className="card__note stepper__speed">
                Speed{' '}
                <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
                  {SPEEDS.map((option) => (
                    <option key={option.ms} value={option.ms}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <input
              type="range"
              className="stepper__scrubber"
              min={0}
              max={last}
              value={Math.min(index, last)}
              onChange={(event) => {
                setPlaying(false);
                go(Number(event.target.value));
              }}
              aria-label="Step"
            />
            <p className="card__note">
              Step {Math.min(index, last) + 1} of {steps.length}. Keyboard: ← and → to step, space to play or pause.
            </p>
          </div>

          <div className="visual__text" aria-live="polite">
            <h2>{step.title}</h2>
            <p className="visual__what">{step.what}</p>
            <p className="visual__why">
              <strong>Why:</strong> {step.why}
            </p>
          </div>

          <div className="visual__view">{step.view}</div>
        </section>
      ) : null}
    </Stagger>
  );
}
