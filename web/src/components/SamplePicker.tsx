// One-click sample files, for a demo with no file hunting.
//
// Each button asks the server to generate the sample and run it through the
// engine, exactly as an upload is run. Nothing about a sample's result is
// stored in advance: the description says what to expect, and the Results
// page then shows what actually happened, which for the random sample is a
// slightly different set of numbers every time.

import { useEffect, useState } from 'react';

import { fetchSamples } from '../lib/api';
import { formatBytes } from '../lib/format';
import { useRuns } from '../lib/RunsProvider';
import type { SampleDescription } from '../lib/types';
import { ErrorNotice } from './EmptyState';

export function SamplePicker({ onCompleted }: { onCompleted?: (runId: string) => void }) {
  const { compressSample, uploading, uploadingFileName } = useRuns();
  const [samples, setSamples] = useState<SampleDescription[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSamples()
      .then((loaded) => {
        if (!cancelled) setSamples(loaded);
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setLoadError(failure instanceof Error ? failure.message : 'The samples could not be loaded.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(sample: SampleDescription) {
    if (uploading) return;
    const result = await compressSample(sample.id, sample.fileName);
    if (result && onCompleted) onCompleted(result.id);
  }

  if (loadError) return <ErrorNotice message={loadError} />;
  if (!samples) return null;

  return (
    <div className="sample-grid">
      {samples.map((sample) => {
        const busy = uploading && uploadingFileName === sample.fileName;
        return (
          <article className="sample" key={sample.id}>
            <div className="sample__heading">
              <h3>{sample.name}</h3>
              <span className="pill">
                {sample.freshEachTime ? 'new bytes every time' : `about ${formatBytes(sample.approximateBytes)}`}
              </span>
            </div>
            <p className="sample__body">{sample.description}</p>
            <p className="sample__expectation">
              <strong>What to expect:</strong> {sample.expectation}
            </p>
            <button
              type="button"
              className="button button--quiet"
              disabled={uploading}
              onClick={() => void run(sample)}
            >
              {busy ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Compressing
                </>
              ) : (
                'Compress this sample'
              )}
            </button>
          </article>
        );
      })}
    </div>
  );
}
