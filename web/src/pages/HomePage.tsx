// Home: what this project is, what the algorithms are, and where to start.
//
// The counters on this page come from the history, so a fresh install says
// "no files measured yet" rather than showing a number nobody produced.

import { Link } from 'react-router-dom';

import { ALGORITHM_ORDER, getAlgorithmColour, getProfile } from '../lib/algorithms';
import { formatNumber, formatRatio } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';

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
    <div className="grid-three">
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
    </div>
  );
}

export function HomePage() {
  return (
    <div className="stack">
      <header className="page__header">
        <h1>Huffman, LZW and LZ77, measured on your files</h1>
        <p className="page__lede">
          Huffman coding, LZW and LZ77 all make files smaller without losing a single byte, but
          they exploit completely different kinds of redundancy, so which one wins depends
          entirely on what you give it. Upload a file and this project runs all three, plus LZ77
          followed by Huffman (the combination inside ZIP and gzip), times them, checks each one
          decompresses back to exactly what you put in, and shows you what actually happened.
        </p>
      </header>

      <ProjectStats />

      <section className="stack">
        <h2>The algorithms</h2>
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
                <h3 style={{ marginTop: 4 }}>{profile.name}</h3>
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
        <div className="card__header">
          <h2>How this project works</h2>
        </div>
        <ol className="steps">
          <li>
            You upload a file. It is sent to a small API server and never kept: it is deleted as
            soon as it has been measured.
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
            Compress a file
          </Link>
          <Link className="button button--quiet" to="/visualizer">
            Watch them step by step
          </Link>
          <Link className="button button--quiet" to="/benchmark">
            Measure their complexity
          </Link>
          <Link className="button button--quiet" to="/algorithms">
            Read how the algorithms work
          </Link>
        </div>
      </section>
    </div>
  );
}
