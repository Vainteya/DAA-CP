// The file picker, with drag and drop.
//
// The file is sent as-is and compressed on the server by the C++ engine. The
// server deletes it once it has been measured, which this panel says plainly,
// because people are reasonably cautious about uploading their own files.

import { useRef, useState } from 'react';

import { useRuns } from '../lib/RunsProvider';
import { formatBytes } from '../lib/format';
import { ErrorNotice } from './EmptyState';

export function UploadPanel({ onCompleted }: { onCompleted?: (runId: string) => void }) {
  const { upload, uploading, uploadError, uploadingFileName, health, dismissUploadError } =
    useRuns();
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const maxBytes = health?.maxUploadBytes ?? 20 * 1024 * 1024;
  const engineReady = health?.engineBuilt !== false;

  async function send(file: File | undefined) {
    if (!file || uploading) return;
    dismissUploadError();
    const run = await upload(file);
    if (run && onCompleted) onCompleted(run.id);
    // Let the same file be chosen again after a failure.
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <div className="stack">
      {!engineReady ? (
        <div className="notice notice--warning" role="status">
          <span className="notice__icon" aria-hidden="true">
            !
          </span>
          <span>
            The compression engine has not been built yet, so uploads will fail. Run{' '}
            <code>npm run build:engine</code> in the project folder and restart the server.
          </span>
        </div>
      ) : null}

      <label
        className={[
          'dropzone',
          dragActive ? 'dropzone--active' : '',
          uploading ? 'dropzone--busy' : '',
        ]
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
          void send(event.dataTransfer.files?.[0]);
        }}
      >
        <input
          ref={inputRef}
          className="visually-hidden"
          type="file"
          disabled={uploading}
          onChange={(event) => void send(event.target.files?.[0])}
        />
        {uploading ? (
          <>
            <div
              className="dropzone__title"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}
            >
              <span className="spinner" aria-hidden="true" />
              Compressing {uploadingFileName}
            </div>
            <p className="dropzone__hint">
              Running every algorithm and verifying each one decompresses back to the
              original.
            </p>
          </>
        ) : (
          <>
            <div className="dropzone__title">Choose a file, or drop one here</div>
            <p className="dropzone__hint">
              Anything up to {formatBytes(maxBytes)}. Text, source code and documents show the
              clearest differences; already-compressed files such as JPEG or ZIP are the
              interesting failure case.
            </p>
          </>
        )}
      </label>

      {uploadError ? <ErrorNotice message={uploadError} /> : null}

      <p className="card__note">
        Your file is compressed on the server and kept with its result, so you can download it
        compressed later. Deleting the result from the History page deletes the file too.
      </p>
    </div>
  );
}
