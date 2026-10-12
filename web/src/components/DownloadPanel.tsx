// Download the compressed file, and export the results.
//
// A compressed download is a .clab file: the codec's own output plus a small
// header naming the method, the original file name and a CRC-32 of the
// original, so the Restore page can turn it back into the original with
// nothing else to go on. It is produced by running the engine again when the
// button is pressed; nothing is cached from the measurement.
//
// The server has the bytes of every run it can compress again: an upload's
// original is kept with its run, and a sample regenerates from its seed. Runs
// uploaded before originals were kept are the exception; for those the browser
// asks for the file, checks it is the same size, and sends it itself.
//
// Once saved, the .clab file can be handed straight to the Restore page.

import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { getAlgorithmColour, inAlgorithmOrder } from '../lib/algorithms';
import { ApiError, archiveFile, archiveRun, saveBlob, sampleFileUrl } from '../lib/api';
import { baseName, csvBlob, runToCsv } from '../lib/exportCsv';
import { formatBytes } from '../lib/format';
import { handArchiveToRestore } from '../lib/restoreHandoff';
import type { AlgorithmId, CompressionRun } from '../lib/types';
import { ErrorNotice } from './EmptyState';

/** Size of the .clab header in front of the codec's output; see engine/include/archive.hpp. */
function archiveHeaderBytes(method: AlgorithmId, fileName: string): number {
  const nameBytes = Math.min(new TextEncoder().encode(fileName).length, 1024);
  return 20 + method.length + nameBytes;
}

function describe(failure: unknown): string {
  if (failure instanceof ApiError || failure instanceof Error) return failure.message;
  return 'The download failed.';
}

export function DownloadPanel({ run }: { run: CompressionRun }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<AlgorithmId | 'pdf' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<File | null>(null);
  const [reselected, setReselected] = useState<File | null>(null);
  const pendingMethod = useRef<AlgorithmId | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const onServer =
    run.source?.kind === 'sample' || (run.source?.kind === 'upload' && run.source.kept === true);

  async function downloadWith(method: AlgorithmId, file: File | null) {
    setBusy(method);
    setError(null);
    setSaved(null);
    try {
      const archive = onServer ? await archiveRun(run, method) : await archiveFile(file!, method);
      saveBlob(archive.blob, archive.fileName);
      setSaved(new File([archive.blob], archive.fileName, { type: archive.blob.type }));
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(null);
    }
  }

  function openInRestore() {
    if (!saved) return;
    handArchiveToRestore(saved);
    navigate('/restore');
  }

  function requestDownload(method: AlgorithmId) {
    if (onServer || reselected) {
      void downloadWith(method, reselected);
      return;
    }
    pendingMethod.current = method;
    inputRef.current?.click();
  }

  function onReselect(file: File | undefined) {
    if (inputRef.current) inputRef.current.value = '';
    if (!file) return;
    if (file.size !== run.file.bytes) {
      setError(
        `That file is ${formatBytes(file.size)}, but the one measured here was ${formatBytes(run.file.bytes)}. Choose the same file that produced these results.`,
      );
      return;
    }
    setReselected(file);
    if (pendingMethod.current) void downloadWith(pendingMethod.current, file);
    pendingMethod.current = null;
  }

  async function exportPdf() {
    setBusy('pdf');
    setError(null);
    try {
      const { runReportPdf } = await import('../lib/exportPdf');
      saveBlob(await runReportPdf(run), `${baseName(run.fileName)}-results.pdf`);
    } catch (failure) {
      setError(describe(failure));
    } finally {
      setBusy(null);
    }
  }

  const results = inAlgorithmOrder(run.algorithms).filter((result) => !result.error);

  return (
    <div className="stack">
      <div>
        <h2>Download the compressed file</h2>
        <p className="card__note">
          Pick a method to download this file compressed by it. The download is a self-contained
          .clab file: it records which method made it and a checksum of the original, so the{' '}
          <Link to="/restore">Restore page</Link> can turn it back into exactly this file.
          {onServer || reselected ? null : (
            <>
              {' '}
              This result was measured before uploaded files were kept on the server, so you will
              be asked to choose the file again.
            </>
          )}
        </p>
      </div>

      <div className="download-grid">
        {results.map((result) => (
          <button
            key={result.id}
            type="button"
            className="download"
            style={{ ['--series-colour' as string]: getAlgorithmColour(result.id) }}
            disabled={busy !== null}
            onClick={() => requestDownload(result.id)}
            aria-label={`Download the ${result.name} .clab file`}
          >
            <span className="series-key">
              <span className="series-key__swatch" aria-hidden="true" />
              {result.name}
            </span>
            <span className="download__size">{formatBytes(result.compressedBytes)}</span>
            <span className="download__hint">
              {formatBytes(result.compressedBytes + archiveHeaderBytes(result.id, run.fileName))} as a .clab
              file, with its header
            </span>
            <span className="download__action">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M8 2v8m0 0L4.5 6.5M8 10l3.5-3.5M2.5 13.5h11"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {busy === result.id ? 'Compressing…' : 'Download .clab'}
            </span>
          </button>
        ))}
      </div>

      <input
        ref={inputRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => onReselect(event.target.files?.[0])}
      />

      <h3 className="download__subheading">Export the results</h3>
      <div className="pill-row">
        <button
          type="button"
          className="button button--quiet button--small"
          onClick={() => saveBlob(csvBlob(runToCsv(run)), `${baseName(run.fileName)}-results.csv`)}
        >
          Export results as CSV
        </button>
        <button
          type="button"
          className="button button--quiet button--small"
          disabled={busy !== null}
          onClick={() => void exportPdf()}
        >
          {busy === 'pdf' ? 'Preparing PDF…' : 'Export report as PDF'}
        </button>
        {run.source?.kind === 'sample' ? (
          <a
            className="button button--quiet button--small"
            href={sampleFileUrl(run.source.sampleId, run.source.seed)}
            download={run.fileName}
          >
            Download the original sample
          </a>
        ) : null}
      </div>

      {saved ? (
        <div className="notice notice--info notice--action" role="status">
          <span className="notice__icon" aria-hidden="true">
            i
          </span>
          <span>
            Saved {saved.name} ({formatBytes(saved.size)}) to your downloads. Open it on the
            Restore page to get the original back.
          </span>
          <button type="button" className="button button--small" onClick={openInRestore}>
            Restore it now
          </button>
        </div>
      ) : null}
      {error ? <ErrorNotice message={error} /> : null}
    </div>
  );
}
