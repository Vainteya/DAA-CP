// Every call the dashboard makes to the API.
//
// Requests use relative paths: Vite proxies /api to the Express server in
// development, and the same server serves this bundle in production, so no
// base URL is ever configured.

import type {
  AlgorithmId,
  ArchiveInfo,
  BenchmarkDataKind,
  BenchmarkJob,
  BenchmarkRun,
  CompressionRun,
  SampleDescription,
  SampleId,
  Trace,
  TraceAlgorithm,
} from './types';

export interface HealthReport {
  /** 'engine-outdated' means a binary from before an update; restarting the server rebuilds it. */
  status: 'ok' | 'engine-not-built' | 'engine-outdated';
  engineBuilt: boolean;
  engineVersion: string | null;
  maxUploadBytes: number;
  maxRestoreBytes: number;
  maxTraceBytes: number;
  algorithms: AlgorithmId[];
  rankingWeights: { ratio: number; speed: number };
}

/** An API error carrying the server's own explanation, which is written for the reader. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function readError(response: Response): Promise<never> {
  let message = `The server returned ${response.status}.`;
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) message = body.error;
  } catch {
    // A non-JSON error body (a proxy page, say) leaves the default message.
  }
  throw new ApiError(message, response.status);
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(
      'Could not reach the API server. Check that it is running, then try again.',
      0,
    );
  }
  if (!response.ok) await readError(response);
  return response;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  return (await (await send(path, init)).json()) as T;
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return requestJson<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function fetchHealth(): Promise<HealthReport> {
  return requestJson<HealthReport>('/api/health');
}

export function fetchRuns(): Promise<CompressionRun[]> {
  return requestJson<{ runs: CompressionRun[] }>('/api/runs').then((body) => body.runs);
}

export function fetchRun(id: string): Promise<CompressionRun> {
  return requestJson<CompressionRun>(`/api/runs/${encodeURIComponent(id)}`);
}

export function compressFile(file: File): Promise<CompressionRun> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<CompressionRun>('/api/compress', { method: 'POST', body: form });
}

export async function deleteRun(id: string): Promise<void> {
  const response = await fetch(`/api/runs/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!response.ok) await readError(response);
}

export function clearRuns(): Promise<{ removedCount: number }> {
  return requestJson<{ removedCount: number }>('/api/runs', { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Sample files

export function fetchSamples(): Promise<SampleDescription[]> {
  return requestJson<{ samples: SampleDescription[] }>('/api/samples').then((body) => body.samples);
}

/** Generates the sample on the server and runs it through the engine, exactly like an upload. */
export function compressSample(id: SampleId): Promise<CompressionRun> {
  return requestJson<CompressionRun>(`/api/samples/${id}/compress`, { method: 'POST' });
}

/** Link to a sample's bytes; the seed reproduces the exact file a run measured. */
export function sampleFileUrl(id: SampleId, seed?: number): string {
  return seed === undefined ? `/api/samples/${id}/file` : `/api/samples/${id}/file?seed=${seed}`;
}

// ---------------------------------------------------------------------------
// Compressed downloads and restoring them

export interface DownloadedFile {
  blob: Blob;
  fileName: string;
}

/** The file name from a Content-Disposition header, preferring the UTF-8 form. */
function fileNameFrom(response: Response, fallback: string): string {
  const header = response.headers.get('Content-Disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // Fall through to the plain form.
    }
  }
  const plain = /filename="([^"]*)"/i.exec(header);
  return plain ? plain[1] : fallback;
}

async function download(path: string, init: RequestInit, fallback: string): Promise<DownloadedFile> {
  const response = await send(path, init);
  return { blob: await response.blob(), fileName: fileNameFrom(response, fallback) };
}

/** Compresses a file with one method into a self-contained .clab file. */
export function archiveFile(file: File, method: AlgorithmId): Promise<DownloadedFile> {
  const form = new FormData();
  form.append('method', method);
  form.append('file', file);
  return download('/api/archive', { method: 'POST', body: form }, `${file.name}.${method}.clab`);
}

/** The same, for a sample run, whose bytes the server can regenerate. */
export function archiveRun(run: CompressionRun, method: AlgorithmId): Promise<DownloadedFile> {
  return download(
    `/api/runs/${encodeURIComponent(run.id)}/archive?method=${method}`,
    { method: 'POST' },
    `${run.fileName}.${method}.clab`,
  );
}

export interface RestoredFile extends DownloadedFile {
  info: ArchiveInfo;
}

/** Decompresses a .clab file. The server checks the CRC-32 before sending anything back. */
export async function restoreArchive(file: File): Promise<RestoredFile> {
  const form = new FormData();
  form.append('file', file);
  const response = await send('/api/restore', { method: 'POST', body: form });
  const headers = response.headers;
  const originalName = decodeURIComponent(headers.get('X-Clab-Original-Name') ?? '');
  const blob = await response.blob();
  return {
    blob,
    fileName: fileNameFrom(response, originalName || 'restored'),
    info: {
      method: (headers.get('X-Clab-Method') ?? 'huffman') as AlgorithmId,
      originalName,
      originalBytes: Number(headers.get('X-Clab-Original-Bytes') ?? blob.size),
      archiveBytes: Number(headers.get('X-Clab-Archive-Bytes') ?? file.size),
      crc32: headers.get('X-Clab-Crc32') ?? '',
      verified: headers.get('X-Clab-Verified') === 'true',
    },
  };
}

// ---------------------------------------------------------------------------
// Complexity benchmark

export function startBenchmark(dataKind: BenchmarkDataKind, maxBytes: number): Promise<BenchmarkJob> {
  return postJson<BenchmarkJob>('/api/benchmarks', { dataKind, maxBytes });
}

export function fetchBenchmarkJob(id: string): Promise<BenchmarkJob> {
  return requestJson<BenchmarkJob>(`/api/benchmarks/jobs/${encodeURIComponent(id)}`);
}

/** The benchmark running now, if any, so a page opened mid-run can show it. */
export function fetchCurrentBenchmarkJob(): Promise<BenchmarkJob | null> {
  return requestJson<{ job: BenchmarkJob | null }>('/api/benchmarks/jobs/current').then(
    (body) => body.job,
  );
}

export async function cancelBenchmarkJob(id: string): Promise<void> {
  await send(`/api/benchmarks/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchBenchmarks(): Promise<BenchmarkRun[]> {
  return requestJson<{ benchmarks: BenchmarkRun[] }>('/api/benchmarks').then(
    (body) => body.benchmarks,
  );
}

export async function deleteBenchmark(id: string): Promise<void> {
  await send(`/api/benchmarks/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Step-by-step visualiser

export function fetchTrace(algorithm: TraceAlgorithm, text: string): Promise<Trace> {
  return postJson<Trace>('/api/trace', { algorithm, text });
}

/** Saves a Blob through the browser's normal download flow. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking at once can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
