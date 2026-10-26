// Home: what this project is, what the algorithms are, and where to start.
//
// The counters on this page come from the history, so a fresh install says
// "no files measured yet" rather than showing a number nobody produced.

import { Link } from 'react-router-dom';

import { Stagger } from '../components/sys/motion';
import { PipelineDiagram } from '../components/sys/PipelineDiagram';
import { ScrambleText } from '../components/sys/ScrambleText';
import { SysMeta, engineStatus } from '../components/sys/SysMeta';
import { TerminalPanel } from '../components/sys/TerminalPanel';
import { ALGORITHM_ORDER, getAlgorithmColour, getProfile } from '../lib/algorithms';
import { formatNumber, formatRatio } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';
import { statusLogLines } from '../lib/terminalLogs';

function ProjectStats() {
  const { runs, loading } = useRuns();

  if (loading) return null;

  if (runs.length === 0) {
    return (
      <div className="notice notice--info">
        <span className="notice__icon" aria-hidden="true">
          i
        </span>
        <span>
          Nothing has been measured yet. Every chart on this site is drawn from files you
          compress yourself, so they stay empty until you upload one.
        </span>
      </div>
    );
  }

  const totalBytes = runs.reduce((total, run) => total + run.file.bytes, 0);
  const bestEver = runs.flatMap((run) =>
    run.algorithms.filter((result) => !result.error).map((result) => result.compressionRatio),
  );

  return (
    <Stagger className="grid-three">
      <div className="stat">
        <div className="stat__label">Files measured</div>
        <div className="stat__value">{formatNumber(runs.length)}</div>
      </div>
      <div className="stat">
        <div className="stat__label">Bytes put through the engine</div>
        <div className="stat__value">{formatNumber(totalBytes)}</div>
      </div>
      <div className="stat">
        <div className="stat__label">Best ratio so far</div>
        <div className="stat__value">{formatRatio(Math.max(...bestEver))}</div>
        <div className="stat__note">across every algorithm</div>
      </div>
    </Stagger>
  );
}

export function HomePage() {
  const { runs, health, uploading, uploadingFileName, uploadError } = useRuns();
  const engine = engineStatus(health);

  return (
    <Stagger className="stack">
      <section className="hero">
        <div>
          <SysMeta section="COMPRESSION_ENGINE" code="001" status={engine.label} tone={engine.tone} />
          <h1>
            <ScrambleText text="Huffman, LZW and LZ77, measured on your files" durationMs={800} />
          </h1>
          <p className="page__lede">
            Huffman coding, LZW and LZ77 all make files smaller without losing a single byte, but
            they exploit completely different kinds of redundancy, so which one wins depends
            entirely on what you give it. Upload a file and this project runs all three, plus LZ77
            followed by Huffman (the combination inside ZIP and gzip), times them, checks each one
            decompresses back to exactly what you put in, and shows you what actually happened.
          </p>
          <div className="pill-row">
            <Link className="button" to="/compress">
              <ScrambleText text="Compress a file" />
            </Link>
            <Link className="button button--quiet" to="/visualizer">
              <ScrambleText text="Watch them step by step" />
            </Link>
          </div>
        </div>
        <TerminalPanel
          caption="live from the API"
          lines={statusLogLines({
            health,
            runCount: runs.length,
            uploading,
            uploadingFileName,
            uploadError,
          })}
        />
      </section>

      <section>
        <SysMeta section="MEASURED_TOTALS" code="002" status={`${formatNumber(runs.length)} RUNS`} />
        <ProjectStats />
      </section>

      <section>
        <SysMeta section="PIPELINE_ROUTING" code="003" status={runs.length > 0 ? 'LATEST RUN' : 'SCHEMATIC'} />
        <PipelineDiagram run={runs[0] ?? null} />
      </section>

      <section>
        <SysMeta section="ALGORITHMS" code="004" status={`${ALGORITHM_ORDER.length} METHODS`} />
        <div className="grid-three">
          {ALGORITHM_ORDER.map((id) => {
            const profile = getProfile(id);
            return (
              <article
                className="card algorithm-card"
                key={id}
                style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}
              >
                <div className="algorithm-card__kicker">{profile.family}</div>
                <h3 style={{ marginTop: 6 }}>{profile.name}</h3>
                <p style={{ marginTop: 8, color: 'var(--text-secondary)' }}>{profile.tagline}</p>
                <p className="card__note" style={{ marginTop: 10 }}>
                  Exploits: {profile.exploits}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="card">
        <SysMeta section="HOW_IT_WORKS" code="005" />
        <div className="card__header">
          <h2>How this project works</h2>
        </div>
        <ol className="steps">
          <li>
            You upload a file. It is sent to a small API server, which keeps it with its result
            so you can download it compressed later, until you delete that result.
          </li>
          <li>
            The server runs it through a compression engine written in C++, which implements all
            three algorithms and their combination from scratch — no compression library is
            involved.
          </li>
          <li>
            Each algorithm compresses the file, then decompresses its own output and compares it
            byte for byte with the original. A result that fails that check is reported as
            failed rather than counted.
          </li>
          <li>
            The sizes, ratios and timings that come back are what you see. Every chart, table
            and verdict on this site is drawn from those measurements.
          </li>
        </ol>
      </section>

      <section className="card">
        <SysMeta section="START_HERE" code="006" />
        <div className="card__header">
          <h2>Start here</h2>
          <p className="card__note">
            Try a plain text file or some source code first, then try a JPEG or a ZIP. The second
            one is the more interesting result: already-compressed data has almost no redundancy
            left, so every algorithm makes it slightly larger, and seeing that happen is the
            clearest demonstration of what they actually do. The Compress page also has four
            built-in sample files, one click each, for exactly these cases.
          </p>
        </div>
        <div className="pill-row">
          <Link className="button" to="/compress">
            <ScrambleText text="Compress a file" />
          </Link>
          <Link className="button button--quiet" to="/visualizer">
            <ScrambleText text="Watch them step by step" />
          </Link>
          <Link className="button button--quiet" to="/algorithms">
            <ScrambleText text="Read how the algorithms work" />
          </Link>
        </div>
      </section>
    </Stagger>
  );
}
