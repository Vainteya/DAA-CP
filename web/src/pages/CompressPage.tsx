// Compress: pick a file or a built-in sample, watch it run, go to the results.

import { useNavigate } from 'react-router-dom';

import { SamplePicker } from '../components/SamplePicker';
import { Stagger } from '../components/sys/motion';
import { PageHeader, SysMeta, engineStatus } from '../components/sys/SysMeta';
import { TerminalPanel } from '../components/sys/TerminalPanel';
import { UploadPanel } from '../components/UploadPanel';
import { ALGORITHM_ORDER, getAlgorithmColour, getProfile } from '../lib/algorithms';
import { formatRatio, formatTimestamp, shortenFileName } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';
import { statusLogLines } from '../lib/terminalLogs';

export function CompressPage() {
  const navigate = useNavigate();
  const { runs, health, uploading, uploadingFileName, uploadError } = useRuns();
  const recent = runs.slice(0, 4);
  const engine = engineStatus(health);

  return (
    <Stagger className="stack">
      <PageHeader
        section="COMPRESSION_ENGINE"
        code="010"
        status={uploading ? 'RUNNING' : engine.label}
        tone={uploading ? 'live' : engine.tone}
        title="Compress a file"
      >
        The file is compressed four times, once by each method, and each result is checked by
        decompressing it and comparing against the original. Timings are measured around the
        real compression calls, with small files repeated so a single pass is not timed against
        the resolution of the clock.
      </PageHeader>

      <div className="grid-two">
        <div className="card">
          <SysMeta section="INPUT" code="011" status={uploading ? 'BUSY' : 'READY'} tone={uploading ? 'live' : 'neutral'} />
          <UploadPanel onCompleted={(runId) => navigate(`/results/${runId}`)} />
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
      </div>

      <section className="card">
        <SysMeta section="SAMPLE_FILES" code="012" status="GENERATED ON DEMAND" />
        <div className="card__header">
          <h2>Or try a built-in sample</h2>
          <p className="card__note">
            Four files that behave very differently under compression. Each one is generated on
            the server and run through the same engine as an upload every time you choose it, so
            the results are measured, not stored.
          </p>
        </div>
        <SamplePicker onCompleted={(runId) => navigate(`/results/${runId}`)} />
      </section>

      <section className="card">
        <SysMeta section="METRICS" code="013" />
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
                  padding: 16,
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
          <SysMeta section="RECENT_RUNS" code="014" status={`${recent.length} SHOWN`} />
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
    </Stagger>
  );
}
