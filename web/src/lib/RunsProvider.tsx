// Shared application state: the compression history, the API's health, and
// the upload that produces new runs.
//
// One provider rather than per-page fetching, because the history drives four
// of the six pages and they must all agree. A run only ever enters this state
// by coming back from the API, which is what keeps the dashboard free of any
// invented data.
//
// Uploaded files are deleted by the server once measured, so the browser keeps
// the File objects from this visit, keyed by run id. That is what lets the
// Results page offer a compressed download of an upload without asking for the
// file again. They live in memory only and are gone after a reload.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import {
  ApiError,
  clearRuns as clearRunsRequest,
  compressFile,
  compressSample as compressSampleRequest,
  deleteRun as deleteRunRequest,
  fetchHealth,
  fetchRuns,
  type HealthReport,
} from './api';
import type { CompressionRun, SampleId } from './types';

interface RunsState {
  runs: CompressionRun[];
  /** Whether the first load of the history has finished. */
  loading: boolean;
  /** Why the history could not be loaded, if it could not. */
  loadError: string | null;
  health: HealthReport | null;
  uploading: boolean;
  uploadError: string | null;
  /** Name of the file currently being compressed, for the progress message. */
  uploadingFileName: string | null;
  /** The run the Results page shows when no id is in the URL. */
  activeRun: CompressionRun | null;
  upload: (file: File) => Promise<CompressionRun | null>;
  /** Generates a built-in sample on the server and measures it like an upload. */
  compressSample: (id: SampleId, displayName: string) => Promise<CompressionRun | null>;
  /** The file behind an upload made in this visit, if the browser still has it. */
  getUploadedFile: (runId: string) => File | undefined;
  removeRun: (id: string) => Promise<void>;
  removeAllRuns: () => Promise<void>;
  setActiveRunId: (id: string | null) => void;
  refresh: () => Promise<void>;
  dismissUploadError: () => void;
}

const RunsContext = createContext<RunsState | null>(null);

function describeFailure(failure: unknown): string {
  if (failure instanceof ApiError) return failure.message;
  if (failure instanceof Error) return failure.message;
  return 'Something went wrong.';
}

export function RunsProvider({ children }: { children: ReactNode }) {
  const [runs, setRuns] = useState<CompressionRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const uploadedFiles = useRef(new Map<string, File>());

  const refresh = useCallback(async () => {
    try {
      const loaded = await fetchRuns();
      setRuns(loaded);
      setLoadError(null);
    } catch (failure) {
      setLoadError(describeFailure(failure));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Health is informational: a failure here should not block the history.
    fetchHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, [refresh]);

  /** Runs one request that produces a run, with the shared progress and error state. */
  const measure = useCallback(
    async (label: string, request: () => Promise<CompressionRun>): Promise<CompressionRun | null> => {
      setUploading(true);
      setUploadError(null);
      setUploadingFileName(label);
      try {
        const run = await request();
        // Put it at the front without refetching; the API returns newest first.
        setRuns((current) => [run, ...current]);
        setActiveRunId(run.id);
        return run;
      } catch (failure) {
        setUploadError(describeFailure(failure));
        return null;
      } finally {
        setUploading(false);
        setUploadingFileName(null);
      }
    },
    [],
  );

  const upload = useCallback(
    async (file: File) => {
      const run = await measure(file.name, () => compressFile(file));
      if (run) uploadedFiles.current.set(run.id, file);
      return run;
    },
    [measure],
  );

  const compressSample = useCallback(
    (id: SampleId, displayName: string) => measure(displayName, () => compressSampleRequest(id)),
    [measure],
  );

  const getUploadedFile = useCallback((runId: string) => uploadedFiles.current.get(runId), []);

  const removeRun = useCallback(async (id: string) => {
    await deleteRunRequest(id);
    setRuns((current) => current.filter((run) => run.id !== id));
    setActiveRunId((current) => (current === id ? null : current));
  }, []);

  const removeAllRuns = useCallback(async () => {
    await clearRunsRequest();
    setRuns([]);
    setActiveRunId(null);
  }, []);

  const value = useMemo<RunsState>(() => {
    const activeRun =
      runs.find((run) => run.id === activeRunId) ?? (runs.length > 0 ? runs[0] : null);

    return {
      runs,
      loading,
      loadError,
      health,
      uploading,
      uploadError,
      uploadingFileName,
      activeRun,
      upload,
      compressSample,
      getUploadedFile,
      removeRun,
      removeAllRuns,
      setActiveRunId,
      refresh,
      dismissUploadError: () => setUploadError(null),
    };
  }, [
    runs,
    loading,
    loadError,
    health,
    uploading,
    uploadError,
    uploadingFileName,
    activeRunId,
    upload,
    compressSample,
    getUploadedFile,
    removeRun,
    removeAllRuns,
    refresh,
  ]);

  return <RunsContext.Provider value={value}>{children}</RunsContext.Provider>;
}

export function useRuns(): RunsState {
  const context = useContext(RunsContext);
  if (!context) {
    throw new Error('useRuns must be used inside a RunsProvider');
  }
  return context;
}
