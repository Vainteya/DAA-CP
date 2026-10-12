// Benchmark jobs and their saved results.
//
// A full benchmark runs for a minute or so, far longer than a request should
// stay open, so it runs as a job: starting one returns at once, the dashboard
// polls for progress, and navigating away does not stop it. Only one runs at a
// time, because two benchmarks on the same machine would slow each other down
// and both sets of timings would be wrong.
//
// Finished runs are stored like the compression history: one JSON file,
// written atomically, capped in length.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyseGrowth, analyseTree } from './complexity.js';
import { getEngineVersion, startBenchmark, type BenchmarkProcess } from './engine.js';
import type {
  AlgorithmId,
  BenchmarkDataKind,
  BenchmarkJob,
  BenchmarkPoint,
  BenchmarkRun,
  GrowthAnalysis,
  TreePoint,
} from './types.js';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDirectory = process.env.DATA_DIR ?? join(serverRoot, 'data');
const benchmarksFile = join(dataDirectory, 'benchmarks.json');
const maxStoredBenchmarks = 20;

interface BenchmarksFile {
  version: 1;
  runs: BenchmarkRun[];
}

let cache: BenchmarkRun[] | null = null;
let pendingWrite: Promise<void> = Promise.resolve();

async function load(): Promise<BenchmarkRun[]> {
  if (cache !== null) return cache;
  try {
    const parsed = JSON.parse(await readFile(benchmarksFile, 'utf8')) as BenchmarksFile;
    cache = Array.isArray(parsed.runs) ? parsed.runs : [];
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`Could not read the saved benchmarks, starting empty: ${String(failure)}`);
    }
    cache = [];
  }
  return cache;
}

function queueWrite(work: () => Promise<void>): Promise<void> {
  pendingWrite = pendingWrite.then(work, work);
  return pendingWrite;
}

async function persist(runs: BenchmarkRun[]): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  const temporaryFile = `${benchmarksFile}.${process.pid}.tmp`;
  await writeFile(temporaryFile, JSON.stringify({ version: 1, runs } satisfies BenchmarksFile), 'utf8');
  await rename(temporaryFile, benchmarksFile);
}

export async function listBenchmarks(): Promise<BenchmarkRun[]> {
  return [...(await load())];
}

export async function getBenchmark(id: string): Promise<BenchmarkRun | undefined> {
  return (await load()).find((run) => run.id === id);
}

export async function deleteBenchmark(id: string): Promise<boolean> {
  let removed = false;
  await queueWrite(async () => {
    const runs = await load();
    const index = runs.findIndex((run) => run.id === id);
    if (index === -1) return;
    runs.splice(index, 1);
    removed = true;
    await persist(runs);
  });
  return removed;
}

async function saveBenchmark(run: BenchmarkRun): Promise<void> {
  await queueWrite(async () => {
    const runs = await load();
    runs.unshift(run);
    if (runs.length > maxStoredBenchmarks) runs.length = maxStoredBenchmarks;
    await persist(runs);
  });
}

/** Turns the raw measurements into the comparison with theory. */
export function analyseBenchmark(points: BenchmarkPoint[], treePoints: TreePoint[], algorithms: AlgorithmId[]) {
  const analysis: GrowthAnalysis[] = [];
  for (const algorithm of algorithms) {
    analysis.push(analyseGrowth(algorithm, 'compress', points));
    analysis.push(analyseGrowth(algorithm, 'decompress', points));
  }
  return { analysis, treeAnalysis: analyseTree(treePoints) };
}

// ---------------------------------------------------------------------------
// Jobs

const jobs = new Map<string, BenchmarkJob>();
let runningJob: { id: string; process: BenchmarkProcess } | null = null;

export class BenchmarkBusyError extends Error {
  readonly runningId: string;

  constructor(runningId: string) {
    super(
      'A benchmark is already running. Two at once would slow each other down and make both sets of timings wrong, so wait for it to finish or cancel it.',
    );
    this.name = 'BenchmarkBusyError';
    this.runningId = runningId;
  }
}

export function getRunningJobId(): string | null {
  return runningJob?.id ?? null;
}

export function getJob(id: string): BenchmarkJob | undefined {
  return jobs.get(id);
}

export function cancelJob(id: string): boolean {
  if (!runningJob || runningJob.id !== id) return false;
  runningJob.process.cancel();
  const job = jobs.get(id);
  if (job) job.status = 'cancelled';
  return true;
}

export function startBenchmarkJob(
  dataKind: BenchmarkDataKind,
  maxBytes: number,
  algorithms: AlgorithmId[],
): BenchmarkJob {
  if (runningJob) throw new BenchmarkBusyError(runningJob.id);

  const id = randomUUID();
  const startedAt = new Date();
  const job: BenchmarkJob = {
    id,
    status: 'running',
    startedAt: startedAt.toISOString(),
    dataKind,
    maxBytes,
    sizes: [],
    algorithms,
    points: [],
    treePoints: [],
    completedSteps: 0,
    totalSteps: 0,
  };
  jobs.set(id, job);
  let seed = 0;

  const process = startBenchmark(dataKind, maxBytes, algorithms, (event) => {
    if (event.type === 'plan') {
      job.sizes = event.sizes as number[];
      seed = Number(event.seed);
      job.totalSteps =
        job.sizes.length * algorithms.length + (event.treeSymbolCounts as number[]).length;
    } else if (event.type === 'point') {
      job.points.push(event as unknown as BenchmarkPoint);
      job.completedSteps += 1;
    } else if (event.type === 'tree-point') {
      job.treePoints.push(event as unknown as TreePoint);
      job.completedSteps += 1;
    }
  });
  runningJob = { id, process };

  process.finished
    .then(async () => {
      if (job.status === 'cancelled') return;
      const { analysis, treeAnalysis } = analyseBenchmark(job.points, job.treePoints, algorithms);
      const run: BenchmarkRun = {
        id,
        createdAt: job.startedAt,
        engineVersion: await getEngineVersion().catch(() => 'unknown'),
        dataKind,
        seed,
        sizes: job.sizes,
        algorithms,
        points: job.points.map(stripType),
        treePoints: job.treePoints.map(stripType),
        analysis,
        treeAnalysis,
        durationMs: Date.now() - startedAt.getTime(),
      };
      await saveBenchmark(run);
      job.result = run;
      job.status = 'finished';
    })
    .catch((failure: unknown) => {
      job.status = 'failed';
      job.error = failure instanceof Error ? failure.message : 'The benchmark failed.';
    })
    .finally(() => {
      if (runningJob?.id === id) runningJob = null;
      // Keep finished jobs around briefly for a dashboard that is still
      // polling, then let them go; the saved run is the durable record.
      setTimeout(() => jobs.delete(id), 10 * 60 * 1000).unref();
    });

  return job;
}

function stripType<T extends object>(event: T): T {
  const { type: _type, ...rest } = event as T & { type?: string };
  return rest as T;
}
