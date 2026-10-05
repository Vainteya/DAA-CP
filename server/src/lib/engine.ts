// Thin wrapper around the compiled C++ binary.
//
// The engine is a separate process on purpose. It keeps the measured timings
// honest (nothing in the Node event loop can interfere with them), and it
// means the algorithms can be checked on their own from a terminal without
// starting a server.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { EngineReport } from './types.js';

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

export function engineIsBuilt(): boolean {
  return existsSync(enginePath);
}

export function getEnginePath(): string {
  return enginePath;
}

function runEngine(args: string[]): Promise<string> {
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
          `The engine did not finish within ${Math.round(analysisTimeoutMs / 1000)} seconds. ` +
            'Try a smaller file.',
        ),
      );
    }, analysisTimeoutMs);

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
        const detail = stderr.trim() || `exit code ${code}`;
        reject(new Error(`The compression engine failed: ${detail}`));
      }
    });
  });
}

/** Compresses and decompresses `filePath` with all three codecs and returns the measurements. */
export async function analyzeFile(filePath: string): Promise<EngineReport> {
  const output = await runEngine(['analyze', filePath]);
  let report: EngineReport;
  try {
    report = JSON.parse(output) as EngineReport;
  } catch {
    throw new Error('The compression engine returned output that could not be read as JSON.');
  }

  if (!Array.isArray(report.algorithms) || report.algorithms.length === 0) {
    throw new Error('The compression engine returned no algorithm results.');
  }
  return report;
}

export async function getEngineVersion(): Promise<string> {
  return (await runEngine(['version'])).trim();
}
