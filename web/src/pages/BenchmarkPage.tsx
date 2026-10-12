// Benchmark: measured running time against theoretical complexity.
//
// The engine runs every method on inputs that double in size from 1 KB to the
// chosen maximum, timing each one properly (median of several trials, each
// long enough for the clock to resolve), and the server fits O(n), O(n log n)
// and O(n²) to the results. This page shows the measurements next to those
// curves and the server's reading of how closely they agree.
//
// The run happens on the server as a background job, so the page stays
// responsive: it polls for progress, can be left and returned to, and the
// finished result is saved alongside earlier ones.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { GrowthChart, OverviewChart, PerByteChart, TreeChart } from '../components/BenchmarkCharts';
import { EmptyState, ErrorNotice, LoadingState } from '../components/EmptyState';
import { getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import {
  ApiError,
  cancelBenchmarkJob,
  deleteBenchmark,
  fetchBenchmarkJob,
  fetchBenchmarks,
  fetchCurrentBenchmarkJob,
  saveBlob,
  startBenchmark,
} from '../lib/api';
import { CLASSIFICATION_LABEL, formatMicroseconds, formatSizeTick, MODEL_LABEL } from '../lib/complexity';
import { benchmarkFitsToCsv, benchmarkToCsv, csvBlob } from '../lib/exportCsv';
import { formatBytes, formatNumber, formatPercent, formatTimestamp } from '../lib/format';
import type { BenchmarkDataKind, BenchmarkJob, BenchmarkRun, GrowthAnalysis } from '../lib/types';

const DATA_KINDS: Array<{ id: BenchmarkDataKind; name: string; note: string }> = [
  { id: 'text', name: 'Text', note: 'English-like prose with a realistic word distribution.' },
  { id: 'repetitive', name: 'Repetitive', note: 'Server log lines from a few templates, so long matches everywhere.' },
  { id: 'random', name: 'Random', note: 'Uniform random bytes: no matches, so the worst case for the dictionary coders.' },
];

const RANGES = [
  { maxBytes: 1024 * 1024, name: 'Quick: 1 KB to 1 MB', note: '11 sizes.' },
  { maxBytes: 10 * 1024 * 1024, name: 'Full: 1 KB to 10 MB', note: '14 sizes. Takes noticeably longer.' },
];

const POLL_INTERVAL_MS = 800;

function describe(failure: unknown): string {
  if (failure instanceof ApiError || failure instanceof Error) return failure.message;
  return 'Something went wrong.';
}

function signedPercent(fraction: number): string {
  if (!Number.isFinite(fraction)) return '-';
  return `${fraction >= 0 ? '+' : ''}${formatPercent(fraction * 100)}`;
}

/** One sentence over every curve, counted from the server's classifications. */
function overallReading(run: BenchmarkRun): string {
  const total = run.analysis.length;
  const linear = run.analysis.filter((analysis) => analysis.classification === 'linear');
  const above = run.analysis.filter(
    (analysis) => analysis.classification === 'slightly-superlinear' || analysis.classification === 'superlinear',
  );
  const below = run.analysis.filter((analysis) => analysis.classification === 'sublinear');
  const exponents = run.analysis.map((analysis) => analysis.exponent).filter(Number.isFinite);
  const range =
    exponents.length > 0
      ? ` Measured exponents range from ${Math.min(...exponents).toFixed(2)} to ${Math.max(...exponents).toFixed(2)}, against 1.00 for exactly linear.`
      : '';
  const name = (analysis: GrowthAnalysis) =>
    `${getAlgorithmName(analysis.algorithm)} ${analysis.direction === 'compress' ? 'compression' : 'decompression'}`;

  const parts = [
    `Every method here is O(n) in theory. ${linear.length} of the ${total} measured curves grow linearly, as predicted.${range}`,
  ];
  if (above.length > 0) {
    parts.push(
      `${above.map(name).join(', ')} ${above.length === 1 ? 'grows' : 'grow'} somewhat faster than linear; the section for each says by how much and the likely cause.`,
    );
  }
  if (below.length > 0) {
    parts.push(
      `${below.map(name).join(', ')} ${below.length === 1 ? 'grows' : 'grow'} more slowly than linear over this range, because fixed per-call costs are still a visible share of the time.`,
    );
  }
  return parts.join(' ');
}

function SummaryTable({ run }: { run: BenchmarkRun }) {
  return (
    <div className="table-wrap">
      <table>
        <caption>
          Exponent is the slope of log time against log n over the fitted range (1 = linear). Time per byte
          change is from the start of the fitted range to the largest size; the next column is what n log n
          growth would give over the same range.
        </caption>
        <thead>
          <tr>
            <th scope="col">Method</th>
            <th scope="col">Direction</th>
            <th scope="col" className="numeric">
              Exponent
            </th>
            <th scope="col" className="numeric">
              Time per byte change
            </th>
            <th scope="col" className="numeric">
              n log n would give
            </th>
            <th scope="col">Best fit</th>
            <th scope="col">Reading</th>
          </tr>
        </thead>
        <tbody>
          {run.analysis.map((analysis) => (
            <tr key={`${analysis.algorithm}-${analysis.direction}`}>
              <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                <span className="series-key" style={{ ['--series-colour' as string]: getAlgorithmColour(analysis.algorithm) }}>
                  <span className="series-key__swatch" aria-hidden="true" />
                  {getAlgorithmName(analysis.algorithm)}
                </span>
              </th>
              <td>{analysis.direction === 'compress' ? 'Compress' : 'Decompress'}</td>
              <td className="numeric">{Number.isFinite(analysis.exponent) ? analysis.exponent.toFixed(3) : '-'}</td>
              <td className="numeric">{signedPercent(analysis.perByteGrowth - 1)}</td>
              <td className="numeric">{signedPercent(analysis.nLogNPerByteGrowth - 1)}</td>
              <td>
                {MODEL_LABEL[analysis.bestModel]}
                {analysis.decisiveFit ? null : (
                  <span style={{ color: 'var(--text-muted)' }}> (too close to call)</span>
                )}
              </td>
              <td>{CLASSIFICATION_LABEL[analysis.classification]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FitTable({ analysis }: { analysis: GrowthAnalysis }) {
  if (analysis.fits.length === 0) return null;
  return (
    <div className="table-wrap">
      <table>
        <caption>
          time = a &middot; f(n) + b, fitted from {formatSizeTick(analysis.fitFromBytes)} upwards. Relative error is the
          root-mean-square of (measured &minus; fitted) / measured.
        </caption>
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col" className="numeric">
              a (µs per unit of f(n))
            </th>
            <th scope="col" className="numeric">
              b (µs)
            </th>
            <th scope="col" className="numeric">
              R²
            </th>
            <th scope="col" className="numeric">
              Relative error
            </th>
          </tr>
        </thead>
        <tbody>
          {analysis.fits.map((fit) => (
            <tr key={fit.model} className={fit.model === analysis.bestModel ? 'row--winner' : undefined}>
              <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                {MODEL_LABEL[fit.model]}
                {fit.model === analysis.bestModel ? (
                  <span className="pill" style={{ marginLeft: 6 }}>
                    best
                  </span>
                ) : null}
              </th>
              <td className="numeric">{fit.slope.toExponential(3)}</td>
              <td className="numeric">{fit.intercept.toFixed(2)}</td>
              <td className="numeric">{fit.rSquared.toFixed(5)}</td>
              <td className="numeric">{(fit.relativeError * 100).toFixed(2)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AlgorithmSection({
  run,
  analysis,
}: {
  run: BenchmarkRun;
  analysis: GrowthAnalysis;
}) {
  const sizes = [...run.sizes].sort((a, b) => a - b);
  return (
    <section
      className="card algorithm-card"
      style={{ ['--series-colour' as string]: getAlgorithmColour(analysis.algorithm) }}
    >
      <div className="card__header">
        <div className="pill-row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
          <h3>
            {getAlgorithmName(analysis.algorithm)}: {analysis.direction === 'compress' ? 'compression' : 'decompression'}
          </h3>
          <span className="pill">{CLASSIFICATION_LABEL[analysis.classification]}</span>
        </div>
        <p className="card__note">
          <strong style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>Theory:</strong> {analysis.theory}
        </p>
      </div>
      <div className="grid-two">
        <GrowthChart
          algorithm={analysis.algorithm}
          direction={analysis.direction}
          points={run.points}
          analysis={analysis}
          sizes={sizes}
        />
        <PerByteChart algorithm={analysis.algorithm} analysis={analysis} />
      </div>
      <p style={{ marginTop: 14, color: 'var(--text-secondary)' }}>{analysis.interpretation}</p>
      <details style={{ marginTop: 12 }}>
        <summary className="card__note" style={{ cursor: 'pointer' }}>
          Fitted models
        </summary>
        <div style={{ marginTop: 10 }}>
          <FitTable analysis={analysis} />
        </div>
      </details>
    </section>
  );
}

function MeasurementTable({ run }: { run: BenchmarkRun }) {
  const sizes = [...run.sizes].sort((a, b) => a - b);
  const find = (algorithm: string, bytes: number) =>
    run.points.find((point) => point.algorithm === algorithm && point.bytes === bytes);
  return (
    <div className="table-wrap">
      <table>
        <caption>
          Median time of one pass, compress / decompress. Every point was also decompressed and checked against
          its input; a failed check would show here as a mismatch.
        </caption>
        <thead>
          <tr>
            <th scope="col">Size</th>
            {run.algorithms.map((id) => (
              <th scope="col" className="numeric" key={id}>
                <span className="series-key" style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}>
                  <span className="series-key__swatch" aria-hidden="true" />
                  {getAlgorithmName(id)}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sizes.map((bytes) => (
            <tr key={bytes}>
              <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                {formatSizeTick(bytes)}
              </th>
              {run.algorithms.map((id) => {
                const point = find(id, bytes);
                return (
                  <td className="numeric" key={id}>
                    {point ? (
                      <>
                        {formatMicroseconds(point.compress.medianUs)} / {formatMicroseconds(point.decompress.medianUs)}
                        {point.lossless ? null : <span style={{ color: 'var(--danger)' }}> mismatch</span>}
                      </>
                    ) : (
                      '-'
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ProgressCard({ job, onCancel }: { job: BenchmarkJob; onCancel: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const fraction = job.totalSteps > 0 ? job.completedSteps / job.totalSteps : 0;
  const last = job.points[job.points.length - 1];
  const elapsed = Math.max(0, Math.round((now - new Date(job.startedAt).getTime()) / 1000));
  const sizes = job.sizes.length > 0 ? job.sizes : [1024, job.maxBytes];

  return (
    <section className="card">
      <div className="card__header">
        <div className="pill-row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span className="spinner" aria-hidden="true" />
            Benchmark running
          </h2>
          <button type="button" className="button button--danger button--small" onClick={onCancel}>
            Cancel
          </button>
        </div>
        <p className="card__note">
          {job.dataKind} data, up to {formatBytes(job.maxBytes)}. Running on the server, so you can leave this page
          and come back. Other work on the same machine slows the timings, so avoid compressing files meanwhile.
        </p>
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={job.totalSteps || 1}
        aria-valuenow={job.completedSteps}
        aria-label="Benchmark progress"
      >
        <div className="progress__bar" style={{ width: `${(fraction * 100).toFixed(1)}%` }} />
      </div>
      <p className="card__note" style={{ marginTop: 8 }}>
        {formatNumber(job.completedSteps)} of {formatNumber(job.totalSteps || 0)} measurements, {elapsed} s elapsed
        {last ? `. Last: ${getAlgorithmName(last.algorithm)} at ${formatSizeTick(last.bytes)}.` : '.'}
        {job.sizes.length > 0 && job.points.length === job.sizes.length * job.algorithms.length
          ? ' Now timing the Huffman tree on its own.'
          : ''}
      </p>
      {job.points.length > 0 ? (
        <div style={{ marginTop: 16 }}>
          <OverviewChart points={job.points} algorithms={job.algorithms} sizes={sizes} direction="compress" />
        </div>
      ) : null}
    </section>
  );
}

export function BenchmarkPage() {
  const [dataKind, setDataKind] = useState<BenchmarkDataKind>('text');
  const [maxBytes, setMaxBytes] = useState(RANGES[1].maxBytes);
  const [job, setJob] = useState<BenchmarkJob | null>(null);
  const [saved, setSaved] = useState<BenchmarkRun[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [direction, setDirection] = useState<'compress' | 'decompress'>('compress');
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A poll in flight when the page is left must not schedule another.
  const mounted = useRef(true);

  const loadSaved = useCallback(async () => {
    try {
      setSaved(await fetchBenchmarks());
    } catch (failure) {
      setError(describe(failure));
      setSaved([]);
    }
  }, []);

  const poll = useCallback(
    (id: string) => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
      pollTimer.current = setTimeout(async () => {
        try {
          const latest = await fetchBenchmarkJob(id);
          if (!mounted.current) return;
          setJob(latest);
          if (latest.status === 'running') {
            poll(id);
            return;
          }
          if (latest.status === 'finished' && latest.result) {
            setSelectedId(latest.result.id);
            await loadSaved();
          }
          if (latest.status === 'failed') setError(latest.error ?? 'The benchmark failed.');
          setJob(null);
        } catch (failure) {
          setError(describe(failure));
          setJob(null);
        }
      }, POLL_INTERVAL_MS);
    },
    [loadSaved],
  );

  useEffect(() => {
    mounted.current = true;
    void loadSaved();
    // A benchmark started earlier, from this page or another tab, is picked up.
    fetchCurrentBenchmarkJob()
      .then((current) => {
        if (current && current.status === 'running') {
          setJob(current);
          poll(current.id);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted.current = false;
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, [loadSaved, poll]);

  async function start() {
    setError(null);
    try {
      const started = await startBenchmark(dataKind, maxBytes);
      setJob(started);
      poll(started.id);
    } catch (failure) {
      setError(describe(failure));
      // Someone else's run is in progress: show it rather than just refusing.
      const current = await fetchCurrentBenchmarkJob().catch(() => null);
      if (current) {
        setJob(current);
        poll(current.id);
      }
    }
  }

  async function cancel() {
    if (!job) return;
    if (pollTimer.current) clearTimeout(pollTimer.current);
    await cancelBenchmarkJob(job.id).catch(() => undefined);
    setJob(null);
  }

  async function remove(id: string) {
    await deleteBenchmark(id).catch((failure: unknown) => setError(describe(failure)));
    if (selectedId === id) setSelectedId(null);
    await loadSaved();
  }

  const run = useMemo(() => {
    if (!saved || saved.length === 0) return null;
    return saved.find((candidate) => candidate.id === selectedId) ?? saved[0];
  }, [saved, selectedId]);

  async function exportPdf(target: BenchmarkRun) {
    setExporting(true);
    try {
      const { benchmarkReportPdf } = await import('../lib/exportPdf');
      saveBlob(await benchmarkReportPdf(target), `benchmark-${target.dataKind}-${target.createdAt.slice(0, 10)}.pdf`);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setExporting(false);
    }
  }

  const sizes = run ? [...run.sizes].sort((a, b) => a - b) : [];
  const directionAnalyses = run?.analysis.filter((analysis) => analysis.direction === direction) ?? [];

  return (
    <div className="stack">
      <header className="page__header">
        <h1>Complexity benchmark</h1>
        <p className="page__lede">
          Runs every method on the same kind of data at sizes doubling from 1 KB, times each one, and compares the
          growth of the measured time with the growth the theory predicts. Every point is a real run of the
          engine, checked by decompressing it; the fitted curves and the reading below are computed from those
          measurements.
        </p>
      </header>

      <section className="card">
        <div className="card__header">
          <h2>Run a benchmark</h2>
        </div>
        <div className="grid-two">
          <fieldset className="choice-group">
            <legend>Data</legend>
            {DATA_KINDS.map((kind) => (
              <label key={kind.id} className="choice">
                <input
                  type="radio"
                  name="data-kind"
                  value={kind.id}
                  checked={dataKind === kind.id}
                  onChange={() => setDataKind(kind.id)}
                  disabled={job !== null}
                />
                <span>
                  <span className="choice__name">{kind.name}</span>
                  <span className="choice__note">{kind.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset className="choice-group">
            <legend>Sizes</legend>
            {RANGES.map((range) => (
              <label key={range.maxBytes} className="choice">
                <input
                  type="radio"
                  name="range"
                  value={range.maxBytes}
                  checked={maxBytes === range.maxBytes}
                  onChange={() => setMaxBytes(range.maxBytes)}
                  disabled={job !== null}
                />
                <span>
                  <span className="choice__name">{range.name}</span>
                  <span className="choice__note">{range.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className="pill-row" style={{ marginTop: 16 }}>
          <button type="button" className="button" disabled={job !== null} onClick={() => void start()}>
            Start benchmark
          </button>
        </div>
      </section>

      {error ? <ErrorNotice message={error} /> : null}
      {job ? <ProgressCard job={job} onCancel={() => void cancel()} /> : null}

      {saved === null ? (
        <LoadingState label="Loading saved benchmarks" />
      ) : !run ? (
        job ? null : (
          <EmptyState
            title="No benchmark results yet"
            body="Start one above. Nothing here is precomputed: the charts and the analysis appear once the engine has measured every size."
          />
        )
      ) : (
        <>
          <section className="card">
            <div
              className="card__header"
              style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}
            >
              <div>
                <h2>Results</h2>
                <p className="card__note">
                  {run.dataKind} data (seed {run.seed}), {sizes.length} sizes from {formatSizeTick(sizes[0])} to{' '}
                  {formatSizeTick(sizes[sizes.length - 1])}, measured {formatTimestamp(run.createdAt)} in{' '}
                  {(run.durationMs / 1000).toFixed(1)} s by engine {run.engineVersion}.
                </p>
              </div>
              <div className="pill-row">
                <button
                  type="button"
                  className="button button--quiet button--small"
                  onClick={() => saveBlob(csvBlob(benchmarkToCsv(run)), `benchmark-${run.dataKind}-measurements.csv`)}
                >
                  Measurements CSV
                </button>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  onClick={() => saveBlob(csvBlob(benchmarkFitsToCsv(run)), `benchmark-${run.dataKind}-fits.csv`)}
                >
                  Fits CSV
                </button>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  disabled={exporting}
                  onClick={() => void exportPdf(run)}
                >
                  {exporting ? 'Preparing PDF…' : 'PDF report'}
                </button>
              </div>
            </div>
            <p style={{ color: 'var(--text-secondary)', marginBottom: 16 }}>{overallReading(run)}</p>
            <SummaryTable run={run} />
          </section>

          <div className="segmented" role="group" aria-label="Direction">
            {(['compress', 'decompress'] as const).map((option) => (
              <button
                key={option}
                type="button"
                className={option === direction ? 'segmented__option segmented__option--active' : 'segmented__option'}
                aria-pressed={option === direction}
                onClick={() => setDirection(option)}
              >
                {option === 'compress' ? 'Compression' : 'Decompression'}
              </button>
            ))}
          </div>

          <section className="card">
            <OverviewChart points={run.points} algorithms={run.algorithms} sizes={sizes} direction={direction} />
          </section>

          {directionAnalyses.map((analysis) => (
            <AlgorithmSection key={`${analysis.algorithm}-${analysis.direction}`} run={run} analysis={analysis} />
          ))}

          {run.treePoints.length > 0 ? (
            <section className="card">
              <div className="card__header">
                <h3>Huffman tree construction: O(k log k)</h3>
                <p className="card__note">
                  {run.treeAnalysis?.theory ??
                    'k − 1 merges, each popping two nodes from a priority queue and pushing one, at O(log k) each.'}
                </p>
              </div>
              <TreeChart points={run.treePoints} analysis={run.treeAnalysis} />
              {run.treeAnalysis ? (
                <p style={{ marginTop: 14, color: 'var(--text-secondary)' }}>{run.treeAnalysis.interpretation}</p>
              ) : null}
            </section>
          ) : null}

          <section className="card">
            <div className="card__header">
              <h3>How the measurements were made</h3>
            </div>
            <ul className="prose" style={{ paddingLeft: 18 }}>
              <li>
                Every size is a prefix of one generated buffer, so all sizes are the same kind of data and only n
                changes.
              </li>
              <li>
                Sizes double from 1 KB, so they are evenly spaced on the logarithmic axes; the last step goes to the
                maximum.
              </li>
              <li>
                Each point is the median of several trials, and each trial repeats the call until it has run for at
                least 20 ms, so even a 1 KB input is timed well above the clock&rsquo;s resolution. The median
                ignores a trial slowed by something else on the machine.
              </li>
              <li>
                Fits start at {formatSizeTick(run.analysis[0]?.fitFromBytes ?? 65536)}, because below that the fixed
                cost of each call (allocating tables, writing the header) is a large part of the time and hides the
                growth rate.
              </li>
              <li>
                Each model is fitted by least squares on relative error, so a small input counts as much as a large
                one, and a fit is only called best if its error is clearly lower than the next model&rsquo;s.
              </li>
              <li>
                Timings depend on this machine. The growth rates and the exponents are what should match the
                theory; the absolute times will differ on another computer.
              </li>
            </ul>
          </section>

          <section className="card">
            <details>
              <summary style={{ cursor: 'pointer' }}>
                <strong>Every measurement</strong>{' '}
                <span className="card__note">({formatNumber(run.points.length)} points)</span>
              </summary>
              <div style={{ marginTop: 12 }}>
                <MeasurementTable run={run} />
              </div>
            </details>
          </section>

          {saved.length > 1 ? (
            <section className="card">
              <div className="card__header">
                <h3>Saved benchmarks</h3>
                <p className="card__note">The last {saved.length} runs on this server.</p>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">When</th>
                      <th scope="col">Data</th>
                      <th scope="col" className="numeric">
                        Largest size
                      </th>
                      <th scope="col" className="numeric">
                        Took
                      </th>
                      <th scope="col" />
                    </tr>
                  </thead>
                  <tbody>
                    {saved.map((candidate) => (
                      <tr key={candidate.id} className={candidate.id === run.id ? 'row--winner' : undefined}>
                        <td>{formatTimestamp(candidate.createdAt)}</td>
                        <td>{candidate.dataKind}</td>
                        <td className="numeric">{formatSizeTick(Math.max(...candidate.sizes))}</td>
                        <td className="numeric">{(candidate.durationMs / 1000).toFixed(1)} s</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="button button--quiet button--small"
                              disabled={candidate.id === run.id}
                              onClick={() => setSelectedId(candidate.id)}
                            >
                              {candidate.id === run.id ? 'Showing' : 'View'}
                            </button>
                            <button
                              type="button"
                              className="button button--quiet button--small"
                              onClick={() => void remove(candidate.id)}
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
