// History: every file measured so far, with the trend across them.
//
// The history is stored on the server, so it survives a page reload and a
// restart. Runs can be reopened, removed one at a time, cleared entirely, or
// exported as CSV.

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { EmptyState, ErrorNotice, LoadingState } from '../components/EmptyState';
import { HistoryTrendChart } from '../components/HistoryTrendChart';
import { ResearchSummary } from '../components/research/ResearchSummary';
import { Stagger } from '../components/sys/motion';
import { PageHeader, SysMeta } from '../components/sys/SysMeta';
import { ALGORITHM_ORDER, getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import { saveBlob } from '../lib/api';
import { csvBlob, historyToCsv } from '../lib/exportCsv';
import {
  formatBits,
  formatBytes,
  formatNumber,
  formatRatio,
  formatRelativeTime,
  shortenFileName,
} from '../lib/format';
import { useRuns } from '../lib/RunsProvider';

export function HistoryPage() {
  const { runs, loading, loadError, removeRun, removeAllRuns } = useRuns();
  const navigate = useNavigate();
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);

  if (loading) return <LoadingState label="Loading history" />;

  if (loadError) {
    return (
      <div className="stack">
        <ErrorNotice message={loadError} />
      </div>
    );
  }

  async function handleRemove(id: string) {
    setActionError(null);
    try {
      await removeRun(id);
    } catch {
      setActionError('That run could not be removed. Try again.');
    }
  }

  async function handleClear() {
    setActionError(null);
    try {
      await removeAllRuns();
      setConfirmingClear(false);
    } catch {
      setActionError('The history could not be cleared. Try again.');
    }
  }

  return (
    <Stagger className="stack">
      <PageHeader
        section="RUN_HISTORY"
        code="060"
        status={`${formatNumber(runs.length)} ${runs.length === 1 ? 'RUN' : 'RUNS'} STORED`}
        title="History"
      >
        Every file you have put through the engine, newest first. Each uploaded file is kept with
        its result so it can be downloaded compressed later; deleting a result deletes its file
        too.
      </PageHeader>

      {actionError ? <ErrorNotice message={actionError} /> : null}

      {runs.length === 0 ? (
        <EmptyState
          title="Nothing measured yet"
          body="Compress a file and it will appear here, along with a chart showing how the algorithms compare across everything you have tried."
        />
      ) : (
        <Stagger className="stack">
          <div className="card">
            <SysMeta section="RESEARCH_RESULTS" code="060A" />
            <ResearchSummary runs={runs} />
          </div>

          <div className="card">
            <SysMeta section="TREND" code="061" />
            <HistoryTrendChart runs={runs} />
          </div>

          <div className="card">
            <SysMeta section="RUN_TABLE" code="062" />
            <div
              className="card__header"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <h2>
                  {formatNumber(runs.length)} {runs.length === 1 ? 'file' : 'files'}
                </h2>
                <p className="card__note">
                  Compression ratio for each algorithm. The winning one is marked.
                </p>
              </div>
              {confirmingClear ? (
                <div className="pill-row">
                  <button
                    type="button"
                    className="button button--small button--danger"
                    onClick={() => void handleClear()}
                  >
                    Delete all {runs.length}
                  </button>
                  <button
                    type="button"
                    className="button button--quiet button--small"
                    onClick={() => setConfirmingClear(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="pill-row">
                  <button
                    type="button"
                    className="button button--quiet button--small"
                    onClick={() => saveBlob(csvBlob(historyToCsv(runs)), 'compression-history.csv')}
                  >
                    Export as CSV
                  </button>
                  <button
                    type="button"
                    className="button button--quiet button--small"
                    onClick={() => setConfirmingClear(true)}
                  >
                    Clear history
                  </button>
                </div>
              )}
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col" className="numeric">
                      Size
                    </th>
                    <th scope="col" className="numeric">
                      Entropy
                    </th>
                    {ALGORITHM_ORDER.map((id) => (
                      <th scope="col" className="numeric" key={id}>
                        <span
                          className="series-key"
                          style={{ ['--series-colour' as string]: getAlgorithmColour(id) }}
                        >
                          <span className="series-key__swatch" aria-hidden="true" />
                          {getAlgorithmName(id)}
                        </span>
                      </th>
                    ))}
                    <th scope="col">Best</th>
                    <th scope="col">When</th>
                    <th scope="col" />
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run) => (
                    <tr key={run.id}>
                      <th scope="row" style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                        <Link to={`/results/${run.id}`}>{shortenFileName(run.fileName)}</Link>
                      </th>
                      <td className="numeric">{formatBytes(run.file.bytes)}</td>
                      <td className="numeric">
                        {formatBits(run.file.shannonEntropyBitsPerByte)}
                      </td>
                      {ALGORITHM_ORDER.map((id) => {
                        const result = run.algorithms.find((algorithm) => algorithm.id === id);
                        const isWinner = run.verdict.recommended === id;
                        return (
                          <td
                            className="numeric"
                            key={id}
                            style={isWinner ? { fontWeight: 600 } : undefined}
                          >
                            {result && !result.error ? formatRatio(result.compressionRatio) : '-'}
                          </td>
                        );
                      })}
                      <td>{getAlgorithmName(run.verdict.recommended)}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>
                        {formatRelativeTime(run.createdAt)}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="button button--quiet button--small"
                            onClick={() => navigate(`/results/${run.id}`)}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            className="button button--quiet button--small"
                            onClick={() => void handleRemove(run.id)}
                            aria-label={`Remove ${run.fileName} from the history`}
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
          </div>
        </Stagger>
      )}
    </Stagger>
  );
}
