// Restore: turn a downloaded .clab file back into the original.
//
// The server runs the decoder the file names and checks the CRC-32 stored in
// it before sending anything back, so a restore either reproduces the original
// or fails with the reason. This page then lets you prove it independently:
// it computes a SHA-256 of the restored bytes in the browser, and can compare
// them byte for byte with the original file if you have it.
//
// A file can be chosen here, or handed over from the Results page right after
// it was downloaded, in which case it is restored as soon as the page opens.

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { ErrorNotice } from '../components/EmptyState';
import { Stagger } from '../components/sys/motion';
import { PageHeader, SysMeta } from '../components/sys/SysMeta';
import { TerminalPanel } from '../components/sys/TerminalPanel';
import { getAlgorithmColour, getAlgorithmName } from '../lib/algorithms';
import { ApiError, restoreArchive, saveBlob, type RestoredFile } from '../lib/api';
import { formatBytes, formatNumber, formatRatio } from '../lib/format';
import { takeHandedArchive } from '../lib/restoreHandoff';
import { useRuns } from '../lib/RunsProvider';

async function sha256Hex(data: ArrayBuffer): Promise<string | null> {
  // Web Crypto is only available on secure origins (https or localhost).
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface Comparison {
  fileName: string;
  identical: boolean;
  /** Where the two first differ, or the shorter length when one is a prefix of the other. */
  firstDifference: number | null;
  originalBytes: number;
  originalSha256: string | null;
}

function compareBytes(first: Uint8Array, second: Uint8Array): number | null {
  const shared = Math.min(first.length, second.length);
  for (let index = 0; index < shared; index += 1) {
    if (first[index] !== second[index]) return index;
  }
  return first.length === second.length ? null : shared;
}

export function RestorePage() {
  const { health } = useRuns();
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restored, setRestored] = useState<(RestoredFile & { sha256: string | null; archiveName: string }) | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const archiveInput = useRef<HTMLInputElement>(null);
  const originalInput = useRef<HTMLInputElement>(null);

  async function restore(file: File | undefined) {
    if (!file || restoring) return;
    setRestoring(true);
    setError(null);
    setRestored(null);
    setComparison(null);
    try {
      const result = await restoreArchive(file);
      const sha256 = await sha256Hex(await result.blob.arrayBuffer());
      setRestored({ ...result, sha256, archiveName: file.name });
    } catch (failure) {
      setError(failure instanceof ApiError || failure instanceof Error ? failure.message : 'The restore failed.');
    } finally {
      setRestoring(false);
      if (archiveInput.current) archiveInput.current.value = '';
    }
  }

  useEffect(() => {
    const handed = takeHandedArchive();
    if (handed) void restore(handed);
    // Only on arrival: the handed-over file is taken once.
  }, []);

  async function compareWith(file: File | undefined) {
    if (!file || !restored) return;
    const [original, output] = await Promise.all([file.arrayBuffer(), restored.blob.arrayBuffer()]);
    const firstDifference = compareBytes(new Uint8Array(original), new Uint8Array(output));
    setComparison({
      fileName: file.name,
      identical: firstDifference === null,
      firstDifference,
      originalBytes: original.byteLength,
      originalSha256: await sha256Hex(original),
    });
    if (originalInput.current) originalInput.current.value = '';
  }

  const info = restored?.info;

  return (
    <Stagger className="stack">
      <PageHeader
        section="RESTORE"
        code="030"
        status={restoring ? 'DECODING' : info ? (info.verified ? 'VERIFIED' : 'UNVERIFIED') : 'AWAITING .CLAB'}
        tone={restoring ? 'live' : info && !info.verified ? 'down' : 'neutral'}
        title="Restore a compressed file"
      >
        Choose a .clab file downloaded from a Results page. It records which method compressed it
        and a checksum of the original, so it can be turned back into the original with nothing
        else to go on, and the checksum proves the result is exact.
      </PageHeader>

      <div className="card">
        <SysMeta section="ARCHIVE_INPUT" code="031" status={restoring ? 'BUSY' : 'READY'} tone={restoring ? 'live' : 'neutral'} />
        <label
          className={['dropzone', dragActive ? 'dropzone--active' : '', restoring ? 'dropzone--busy' : '']
            .filter(Boolean)
            .join(' ')}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragActive(false);
            void restore(event.dataTransfer.files?.[0]);
          }}
        >
          <input
            ref={archiveInput}
            className="visually-hidden"
            type="file"
            accept=".clab,application/x-compression-lab"
            disabled={restoring}
            onChange={(event) => void restore(event.target.files?.[0])}
          />
          {restoring ? (
            <div className="dropzone__title" style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <span className="spinner" aria-hidden="true" />
              Decompressing and checking
            </div>
          ) : (
            <>
              <div className="dropzone__title">Choose a .clab file, or drop one here</div>
              <p className="dropzone__hint">
                Restored files can be up to {formatBytes(health?.maxRestoreBytes ?? 64 * 1024 * 1024)}.
                No .clab file yet? Compress something, then use the download buttons on its{' '}
                <Link to="/results">Results page</Link>.
              </p>
            </>
          )}
        </label>
      </div>

      {error ? <ErrorNotice message={error} /> : null}

      {restored && info ? (
        <TerminalPanel
          caption="what the server reported"
          resetKey={`${restored.archiveName}-${info.crc32}`}
          lines={[
            { text: `$ clab-engine restore "${restored.archiveName}"`, tone: 'command' },
            { text: `  method   ${getAlgorithmName(info.method)} (read from the file header)`, tone: 'dim' },
            { text: `  sizes    ${formatNumber(info.archiveBytes)} bytes -> ${formatNumber(info.originalBytes)} bytes` },
            {
              text: `  crc32    ${info.crc32} ${info.verified ? 'matches, output is exact' : 'NOT CONFIRMED'}`,
              tone: info.verified ? 'ok' : 'error',
            },
            ...(restored.sha256 ? [{ text: `  sha256   ${restored.sha256}`, tone: 'dim' as const }] : []),
            { text: `$ ready to download: ${restored.fileName}`, tone: 'command' },
          ]}
        />
      ) : null}

      {restored && info ? (
        <section className="card">
          <SysMeta section="RESTORED_FILE" code="032" status={info.verified ? 'CRC OK' : 'CRC FAILED'} tone={info.verified ? 'live' : 'down'} />
          <div className="card__header">
            <h2>{info.originalName || restored.fileName}</h2>
            <p className="card__note">Restored from {restored.archiveName}</p>
          </div>

          <div className={`notice ${info.verified ? 'notice--info' : 'notice--error'}`} role="status">
            <span className="notice__icon" aria-hidden="true">
              {info.verified ? '✓' : '!'}
            </span>
            <span>
              {info.verified
                ? `Verified: the decompressed bytes match the CRC-32 (${info.crc32}) recorded when the file was compressed.`
                : 'The server could not confirm the checksum. Do not rely on this output.'}
            </span>
          </div>

          <div className="grid-three" style={{ marginTop: 16 }}>
            <div className="stat" style={{ ['--series-colour' as string]: getAlgorithmColour(info.method) }}>
              <div className="stat__label">Method</div>
              <div className="stat__value series-key" style={{ fontSize: '1.15rem' }}>
                <span className="series-key__swatch" aria-hidden="true" />
                {getAlgorithmName(info.method)}
              </div>
              <div className="stat__note">read from the file itself</div>
            </div>
            <div className="stat">
              <div className="stat__label">Compressed file</div>
              <div className="stat__value">{formatBytes(info.archiveBytes)}</div>
              <div className="stat__note">{formatNumber(info.archiveBytes)} bytes, header included</div>
            </div>
            <div className="stat">
              <div className="stat__label">Restored</div>
              <div className="stat__value">{formatBytes(info.originalBytes)}</div>
              <div className="stat__note">
                {formatNumber(info.originalBytes)} bytes
                {info.archiveBytes > 0 ? `, ${formatRatio(info.originalBytes / info.archiveBytes)} the size of the archive` : ''}
              </div>
            </div>
          </div>

          {restored.sha256 ? (
            <p className="card__note" style={{ marginTop: 14, wordBreak: 'break-all' }}>
              SHA-256 of the restored bytes, computed in your browser: <code>{restored.sha256}</code>
            </p>
          ) : null}

          <div className="pill-row" style={{ marginTop: 16 }}>
            <button type="button" className="button" onClick={() => saveBlob(restored.blob, restored.fileName)}>
              Download {restored.fileName}
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => originalInput.current?.click()}
            >
              Compare with the original file
            </button>
            <input
              ref={originalInput}
              className="visually-hidden"
              type="file"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => void compareWith(event.target.files?.[0])}
            />
          </div>

          {comparison ? (
            <div
              className={`notice ${comparison.identical ? 'notice--info' : 'notice--error'}`}
              role="status"
              style={{ marginTop: 14 }}
            >
              <span className="notice__icon" aria-hidden="true">
                {comparison.identical ? '✓' : '!'}
              </span>
              <span>
                {comparison.identical
                  ? `Identical: all ${formatNumber(comparison.originalBytes)} bytes of ${comparison.fileName} match the restored file${comparison.originalSha256 ? ', and so do their SHA-256 hashes' : ''}.`
                  : `Different: ${comparison.fileName} is ${formatNumber(comparison.originalBytes)} bytes and the two first differ at byte ${formatNumber(comparison.firstDifference ?? 0)}. Is it the same file that was compressed?`}
              </span>
            </div>
          ) : null}
        </section>
      ) : null}
    </Stagger>
  );
}
