// Every call the dashboard makes to the API.
//
// Requests use relative paths: Vite proxies /api to the Express server in
// development, and the same server serves this bundle in production, so no
// base URL is ever configured.

import type { AlgorithmId, CompressionRun } from './types';

export interface HealthReport {
  status: 'ok' | 'engine-not-built';
  engineBuilt: boolean;
  engineVersion: string | null;
  maxUploadBytes: number;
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

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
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
  return (await response.json()) as T;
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
