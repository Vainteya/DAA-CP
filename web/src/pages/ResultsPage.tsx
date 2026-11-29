// Results: everything measured for one file.
//
// /results shows the most recent run; /results/:runId shows a specific one, so
// a result can be linked to or returned to from the history. A run that is not
// in the loaded history is fetched on its own, which keeps a bookmarked link
// working.

import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { AlgorithmDetails } from '../components/AlgorithmDetails';
import { ByteHistogram } from '../components/ByteHistogram';
import { DownloadPanel } from '../components/DownloadPanel';
import { EmptyState, ErrorNotice, LoadingState } from '../components/EmptyState';
import { AdaptiveBlockMap } from '../components/research/AdaptiveBlockMap';
import { SmartPartMap } from '../components/research/SmartPartMap';
import { ContextModelLadder } from '../components/research/ContextModelLadder';
import { PredictionPanel } from '../components/research/PredictionPanel';
import { ResultsTable } from '../components/ResultsTable';
import { ScoreBreakdown } from '../components/ScoreBreakdown';
import { SizeChart } from '../components/SizeChart';
import { SpeedCharts } from '../components/SpeedChart';
import { Stagger } from '../components/sys/motion';
import { PageHeader, SysMeta } from '../components/sys/SysMeta';
import { TerminalPanel } from '../components/sys/TerminalPanel';
import { WinnerBanner } from '../components/WinnerBanner';
import { ApiError, fetchRun } from '../lib/api';
import { formatBits, formatBytes, formatNumber, formatTimestamp } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';
import { runLogLines } from '../lib/terminalLogs';
import type { CompressionRun } from '../lib/types';

/** Resolves the run to show: the one in the URL, else the most recent. */
function useResolvedRun(runId: string | undefined) {
  const { runs, activeRun, loading } = useRuns();
  const [fetched, setFetched] = useState<CompressionRun | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);

  const fromHistory = runId ? runs.find((run) => run.id === runId) : activeRun;

  useEffect(() => {
    // Only reach for the API when the id is not in the history we already have.
    if (!runId || fromHistory || loading) {
      setFetched(null);
      setFetchError(null);
      return;
    }
    let cancelled = false;
    setFetching(true);
    fetchRun(runId)
      .then((run) => {
        if (!cancelled) setFetched(run);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setFetchError(
          failure instanceof ApiError ? failure.message : 'That result could not be loaded.',
        );
      })
      .finally(() => {
        if (!cancelled) setFetching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [runId, fromHistory, loading]);

  return {
    run: fromHistory ?? fetched,
    loading: loading || fetching,
    error: fetchError,
  };
}

function FileFacts({ run }: { run: CompressionRun }) {
  return (
    <Stagger className="grid-three">
      <div className="stat">
        <div className="stat__label">File size</div>
        <div className="stat__value">{formatBytes(run.file.bytes)}</div>
        <div className="stat__note">{formatNumber(run.file.bytes)} bytes</div>
      </div>
      <div className="stat">
        <div className="stat__label">Distinct byte values</div>
        <div className="stat__value">{formatNumber(run.file.distinctByteValues)}</div>
        <div className="stat__note">out of 256 possible</div>
      </div>
      <div className="stat">
        <div className="stat__label">Entropy</div>
        <div className="stat__value">{formatBits(run.file.shannonEntropyBitsPerByte)}</div>
        <div className="stat__note">per byte, of a possible 8</div>
      </div>
      <div className="stat">
        <div className="stat__label">Entropy floor</div>
        <div className="stat__value">{formatBytes(run.file.entropyFloorBytes)}</div>
        <div className="stat__note">smallest any per-byte code could reach</div>
      </div>
    </Stagger>
  );
}

export function ResultsPage() {
  const { runId } = useParams();
  const { run, loading, error } = useResolvedRun(runId);

  if (loading) return <LoadingState label="Loading results" />;

  if (error) {
    return (
      <div className="stack">
        <ErrorNotice message={error} />
        <EmptyState
          title="That result is not available"
          body="It may have been deleted from the history. Compressing a file creates a new result."
        />
      </div>
    );
  }

  if (!run) {
    return (
      <EmptyState
        title="No results yet"
        body="Upload a file, or pick one of the built-in samples, and every algorithm will run on it. Nothing on this page is pre-filled, so there is nothing to show until then."
      />
    );
  }

  const failures = run.algorithms.filter((result) => result.error || !result.lossless);

  return (
    <Stagger className="stack">
      <PageHeader
        section="RESULTS"
        code="020"
        status={failures.length > 0 ? 'CHECK FAILED' : 'ALL ROUND TRIPS EXACT'}
        tone={failures.length > 0 ? 'down' : 'live'}
        title={run.fileName}
      >
        Measured {formatTimestamp(run.createdAt)} &middot; {run.fileType} &middot; engine version{' '}
        {run.engineVersion}
      </PageHeader>

      {failures.length > 0 ? (
        <ErrorNotice
          message={`${failures
            .map((result) => result.name)
            .join(' and ')} did not reproduce the original file exactly, so those numbers cannot be trusted. This is a bug in the engine, not in your file.`}
        />
      ) : null}

      <WinnerBanner verdict={run.verdict} results={run.algorithms} />

      <TerminalPanel
        caption="this run's measurements"
        resetKey={run.id}
        lines={runLogLines(run)}
      />

      <section>
        <SysMeta section="FILE_PROFILE" code="021" />
        <FileFacts run={run} />
      </section>

      <div className="card">
        <SysMeta
          section="PREDICTION"
          code="02A"
          status={run.prediction ? (run.prediction.correct ? 'PREDICTED RIGHT' : 'PREDICTED WRONG') : 'NONE'}
          tone={run.prediction ? (run.prediction.correct ? 'live' : 'down') : 'neutral'}
        />
        <PredictionPanel prediction={run.prediction} results={run.algorithms} />
      </div>

      <div className="card">
        <SysMeta section="SIZE" code="022" />
        <SizeChart results={run.algorithms} />
      </div>

      <div className="card">
        <SysMeta section="SPEED" code="023" />
        <SpeedCharts results={run.algorithms} />
      </div>

      <div className="card">
        <SysMeta section="RAW_MEASUREMENTS" code="024" />
        <div className="card__header">
          <h2>Every measurement</h2>
        </div>
        <ResultsTable results={run.algorithms} recommended={run.verdict.recommended} />
      </div>

      {run.algorithms.some((result) => result.id === 'adaptive' && result.blocks) ? (
        <div className="card">
          <SysMeta section="ADAPTIVE_BLOCKS" code="02B" />
          <AdaptiveBlockMap results={run.algorithms} />
        </div>
      ) : null}

      {run.algorithms.some((result) => result.id === 'smart' && result.parts) ? (
        <div className="card">
          <SysMeta section="SMART_PARTS" code="02D" />
          <SmartPartMap results={run.algorithms} />
        </div>
      ) : null}

      <div className="card">
        <SysMeta section="DOWNLOADS" code="025" status=".CLAB READY" />
        <DownloadPanel run={run} />
      </div>

      <div className="card">
        <SysMeta section="SCORING" code="026" />
        <ScoreBreakdown verdict={run.verdict} />
      </div>

      <div className="card">
        <SysMeta section="BYTE_DISTRIBUTION" code="027" />
        <div className="card__header">
          <h2>Why this file behaved the way it did</h2>
          <p className="card__note">
            The distribution of byte values is what Huffman works on, and how much the file
            repeats itself is what LZW and LZ77 work on. LZ77 + Huffman works on both.
          </p>
        </div>
        <ByteHistogram profile={run.file} />
      </div>

      <div className="card">
        <SysMeta section="CONTEXT_MODELS" code="02C" />
        <ContextModelLadder profile={run.file} results={run.algorithms} />
      </div>

      <section className="stack">
        <SysMeta section="INTERNALS" code="028" />
        <h2>Inside each algorithm</h2>
        <AlgorithmDetails results={run.algorithms} profile={run.file} />
      </section>
    </Stagger>
  );
}
