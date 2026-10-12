// The complexity benchmark.
//
//   POST   /api/benchmarks              start one: { dataKind, maxBytes, algorithms? }
//   GET    /api/benchmarks/jobs/current the running job, if any
//   GET    /api/benchmarks/jobs/:id     a job's progress and, once done, its result
//   DELETE /api/benchmarks/jobs/:id     cancel a running job
//   GET    /api/benchmarks              saved results, newest first
//   GET    /api/benchmarks/:id          one saved result
//   DELETE /api/benchmarks/:id          remove a saved result

import { Router, type Request, type Response } from 'express';

import {
  BenchmarkBusyError,
  cancelJob,
  deleteBenchmark,
  getBenchmark,
  getJob,
  getRunningJobId,
  listBenchmarks,
  startBenchmarkJob,
} from '../lib/benchmarks.js';
import { engineIsBuilt, EngineMissingError } from '../lib/engine.js';
import { ALGORITHM_IDS, type AlgorithmId, type BenchmarkDataKind } from '../lib/types.js';

const DATA_KINDS: BenchmarkDataKind[] = ['text', 'repetitive', 'random'];

/** Smallest and largest maximum size a benchmark may be asked for. */
const MIN_MAX_BYTES = 16 * 1024;
const MAX_MAX_BYTES = 10 * 1024 * 1024;

export const benchmarksRouter = Router();

benchmarksRouter.post('/benchmarks', (request: Request, response: Response) => {
  const body = (request.body ?? {}) as {
    dataKind?: unknown;
    maxBytes?: unknown;
    algorithms?: unknown;
  };
  const dataKind = body.dataKind ?? 'text';
  if (!DATA_KINDS.includes(dataKind as BenchmarkDataKind)) {
    response.status(400).json({ error: `dataKind must be one of ${DATA_KINDS.join(', ')}.` });
    return;
  }
  const maxBytes = Number(body.maxBytes ?? MAX_MAX_BYTES);
  if (!Number.isInteger(maxBytes) || maxBytes < MIN_MAX_BYTES || maxBytes > MAX_MAX_BYTES) {
    response.status(400).json({
      error: `maxBytes must be a whole number of bytes between ${MIN_MAX_BYTES} and ${MAX_MAX_BYTES}.`,
    });
    return;
  }
  const requested = body.algorithms ?? ALGORITHM_IDS;
  if (
    !Array.isArray(requested) ||
    requested.length === 0 ||
    !requested.every((id) => (ALGORITHM_IDS as unknown[]).includes(id))
  ) {
    response.status(400).json({ error: `algorithms must be a list drawn from ${ALGORITHM_IDS.join(', ')}.` });
    return;
  }
  if (!engineIsBuilt()) {
    response.status(503).json({ error: new EngineMissingError().message });
    return;
  }
  // Keep the canonical order whatever order they were asked for in.
  const algorithms = ALGORITHM_IDS.filter((id) => (requested as AlgorithmId[]).includes(id));

  try {
    const job = startBenchmarkJob(dataKind as BenchmarkDataKind, maxBytes, algorithms);
    response.status(202).json(job);
  } catch (failure) {
    if (failure instanceof BenchmarkBusyError) {
      response.status(409).json({ error: failure.message, runningId: failure.runningId });
      return;
    }
    throw failure;
  }
});

benchmarksRouter.get('/benchmarks/jobs/current', (_request: Request, response: Response) => {
  const id = getRunningJobId();
  const job = id ? getJob(id) : undefined;
  response.json({ job: job ?? null });
});

benchmarksRouter.get('/benchmarks/jobs/:id', (request: Request, response: Response) => {
  const job = getJob(request.params.id);
  if (!job) {
    response.status(404).json({ error: 'That benchmark job is not running or has expired.' });
    return;
  }
  response.json(job);
});

benchmarksRouter.delete('/benchmarks/jobs/:id', (request: Request, response: Response) => {
  if (!cancelJob(request.params.id)) {
    response.status(404).json({ error: 'That benchmark is not running.' });
    return;
  }
  response.status(204).end();
});

benchmarksRouter.get('/benchmarks', async (_request: Request, response: Response) => {
  response.json({ benchmarks: await listBenchmarks() });
});

benchmarksRouter.get('/benchmarks/:id', async (request: Request, response: Response) => {
  const run = await getBenchmark(request.params.id);
  if (!run) {
    response.status(404).json({ error: 'No saved benchmark has that id.' });
    return;
  }
  response.json(run);
});

benchmarksRouter.delete('/benchmarks/:id', async (request: Request, response: Response) => {
  if (!(await deleteBenchmark(request.params.id))) {
    response.status(404).json({ error: 'No saved benchmark has that id.' });
    return;
  }
  response.status(204).end();
});
