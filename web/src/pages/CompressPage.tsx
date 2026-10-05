// Compress: pick a file, watch it run, go to the results.

import { useNavigate } from 'react-router-dom';

import { UploadPanel } from '../components/UploadPanel';
import { ALGORITHM_ORDER, getAlgorithmColour, getProfile } from '../lib/algorithms';
import { formatRatio, formatTimestamp, shortenFileName } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';

export function CompressPage() {
  const navigate = useNavigate();
  const { runs } = useRuns();
  const recent = runs.slice(0, 4);

  return (
    <div className="stack">
      <header className="page__header">
        <h1>Compress a file</h1>
        <p className="page__lede">
          The file is compressed three times, once by each algorithm, and each result is checked
          by decompressing it and comparing against the original. Timings are measured around
          the real compression calls, with small files repeated so a single pass is not timed
          against the resolution of the clock.
        </p>
      </header>

      <div className="card">
        <UploadPanel onCompleted={(runId) => navigate(`/results/${runId}`)} />
      </div>

      <section className="card">
        <div className="card__header">
          <h2>What gets measured</h2>
        </div>
        <div className="grid-three">
          {ALGORITHM_ORDER.map((id) => {
            const profile = getProfile(id);
            return (
              <div
                key={id}
                className="algorithm-card"
                style={{
                  ['--series-colour' as string]: getAlgorithmColour(id),
                  paddingTop: 12,
                }}
              >
                <h3>{profile.name}</h3>
                <p className="card__note" style={{ marginTop: 6 }}>
                  {profile.tagline}
                </p>
              </div>
            );
          })}
        </div>
        <p className="card__note" style={{ marginTop: 16 }}>
          For each one: original size, compressed size, compression ratio, space saved, time to
          compress, time to decompress, throughput, and whether the round trip was exact.
        </p>
      </section>

      {recent.length > 0 ? (
        <section className="card">
          <div className="card__header">
            <h2>Recently measured</h2>
            <p className="card__note">The last few files you ran through the engine.</p>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">When</th>
                  <th scope="col">Best</th>
                  <th scope="col" className="numeric">
                    Ratio
                  </th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {recent.map((run) => {
                  const winner = run.algorithms.find(
                    (result) => result.id === run.verdict.recommended,
                  );
                  return (
                    <tr key={run.id}>
                      <td>{shortenFileName(run.fileName)}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>
                        {formatTimestamp(run.createdAt)}
                      </td>
                      <td>{winner?.name ?? '-'}</td>
                      <td className="numeric">
                        {winner ? formatRatio(winner.compressionRatio) : '-'}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="button button--quiet button--small"
                          onClick={() => navigate(`/results/${run.id}`)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
