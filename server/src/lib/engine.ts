// Thin wrapper around the compiled C++ binary.
//
// The engine is a separate process on purpose. It keeps the measured timings
// honest (nothing in the Node event loop can interfere with them), and it
// means the algorithms can be checked on their own from a terminal without
// starting a server.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import type { AlgorithmId, ArchiveInfo, BenchmarkDataKind, EngineReport } from './types.js';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const enginePath = join(
  repositoryRoot,
  'engine',
  'bin',
  process.platform === 'win32' ? 'compression-engine.exe' : 'compression-engine',
);

/** How long a single analysis may take before it is abandoned. */
const analysisTimeoutMs = Number(process.env.ENGINE_TIMEOUT_MS ?? 120_000);

export class EngineMissingError extends Error {
  constructor() {
    super(
      'The compression engine has not been built yet. Run "npm run build:engine" in the ' +
        'project root, then start the server again.',
    );
    this.name = 'EngineMissingError';
  }
}

/**
 * The engine version this server was written against. An older binary, left
 * over from before a `git pull`, lacks commands this server calls; the server
 * rebuilds stale binaries on start, and /api/health reports a mismatch.
 */
export const REQUIRED_ENGINE_VERSION = '1.1.0';

/** The engine ran but refused its input; `detail` is its own explanation. */
export class EngineCommandError extends Error {
  readonly detail: string;

  constructor(detail: string) {
    super(`The compression engine failed: ${detail}`);
    this.name = 'EngineCommandError';
    this.detail = detail;
  }
}

export function engineIsBuilt(): boolean {
  return existsSync(enginePath);
}

export function getEnginePath(): string {
  return enginePath;
}

function runEngine(args: string[], timeoutMs = analysisTimeoutMs): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!engineIsBuilt()) {
      reject(new EngineMissingError());
      return;
    }

    const child = spawn(enginePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(
        new Error(
          `The engine did not finish within ${Math.round(timeoutMs / 1000)} seconds. ` +
            'Try a smaller file.',
        ),
      );
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('error', (failure) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Could not start the compression engine: ${failure.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        const detail = stderr.trim().replace(/^error:\s*/, '') || `exit code ${code}`;
        reject(new EngineCommandError(detail));
      }
    });
  });
}

function parseJson<T>(output: string, what: string): T {
  try {
    return JSON.parse(output) as T;
  } catch {
    throw new Error(`The compression engine returned ${what} that could not be read as JSON.`);
  }
}

/** Compresses and decompresses `filePath` with every codec and returns the measurements. */
export async function analyzeFile(filePath: string): Promise<EngineReport> {
  const output = await runEngine(['analyze', filePath]);
  const report = parseJson<EngineReport>(output, 'output');

  if (!Array.isArray(report.algorithms) || report.algorithms.length === 0) {
    throw new Error('The compression engine returned no algorithm results.');
  }
  return report;
}

export async function getEngineVersion(): Promise<string> {
  return (await runEngine(['version'])).trim();
}

/** Writes a self-contained .clab file: the codec's output plus what is needed to restore it. */
export async function packFile(
  method: AlgorithmId,
  inputPath: string,
  outputPath: string,
  originalName: string,
): Promise<ArchiveInfo> {
  const output = await runEngine(['pack', method, inputPath, outputPath, originalName]);
  return parseJson<ArchiveInfo>(output, 'archive details');
}

/**
 * Restores a .clab file. The engine checks the stored CRC-32 against the
 * restored bytes and fails if they differ, so a resolved promise means the
 * original was reproduced exactly.
 */
export async function unpackFile(
  inputPath: string,
  outputPath: string,
  maxBytes: number,
): Promise<ArchiveInfo> {
  const output = await runEngine(['unpack', inputPath, outputPath, String(maxBytes)]);
  return parseJson<ArchiveInfo>(output, 'archive details');
}

/** Writes deterministic test data, the same generator the benchmark uses. */
export async function generateData(
  kind: BenchmarkDataKind,
  bytes: number,
  seed: number,
  outputPath: string,
): Promise<void> {
  await runEngine(['generate', kind, String(bytes), String(seed), outputPath]);
}

/** Every step one algorithm takes on a short input, verified against the real encoder. */
export async function traceFile(algorithm: string, inputPath: string): Promise<unknown> {
  const output = await runEngine(['trace', algorithm, inputPath]);
  return parseJson<unknown>(output, 'a trace');
}

export interface BenchmarkProcess {
  /** Resolves when the engine exits; rejects if it failed. */
  finished: Promise<void>;
  cancel: () => void;
}

/**
 * Starts a benchmark and calls `onEvent` with each line the engine prints as
 * it finishes a measurement. The engine is not under the analysis timeout,
 * because a full run up to 10 MB legitimately takes a minute or more on a
 * slower machine; `cancel` stops it.
 */
export function startBenchmark(
  kind: BenchmarkDataKind,
  maxBytes: number,
  algorithms: AlgorithmId[],
  onEvent: (event: Record<string, unknown>) => void,
): BenchmarkProcess {
  if (!engineIsBuilt()) {
    return { finished: Promise.reject(new EngineMissingError()), cancel: () => undefined };
  }

  const child = spawn(enginePath, ['benchmark', kind, String(maxBytes), ...algorithms], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  let cancelled = false;
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    try {
      onEvent(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // A partial line can only come from a crash, which the exit code reports.
    }
  });

  const finished = new Promise<void>((resolve, reject) => {
    child.on('error', (failure) =>
      reject(new Error(`Could not start the compression engine: ${failure.message}`)),
    );
    child.on('close', (code) => {
      lines.close();
      if (cancelled) {
        resolve();
      } else if (code === 0) {
        resolve();
      } else {
        const detail = stderr.trim().replace(/^error:\s*/, '') || `exit code ${code}`;
        reject(new EngineCommandError(detail));
      }
    });
  });

  return {
    finished,
    cancel: () => {
      cancelled = true;
      child.kill('SIGKILL');
    },
  };
}
