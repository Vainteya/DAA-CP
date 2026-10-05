// Compression history, stored as a single JSON file.
//
// A database would be more than this needs. One run is a few kilobytes of
// numbers, the history is capped, and a plain file means the project starts
// with `npm run dev` and nothing else — no service to install, no migrations.
// Uploaded files themselves are never kept: they are deleted as soon as the
// engine has measured them, so the history holds only measurements.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CompressionRun } from './types.js';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDirectory = process.env.DATA_DIR ?? join(serverRoot, 'data');
const historyFile = join(dataDirectory, 'history.json');

/** Oldest runs beyond this are dropped so the file cannot grow without bound. */
const maxStoredRuns = Number(process.env.MAX_HISTORY ?? 200);

interface HistoryFile {
  version: 1;
  runs: CompressionRun[];
}

/**
 * Serialises writes. Two uploads finishing at the same moment would otherwise
 * both read the old history and the second would overwrite the first.
 */
let pendingWrite: Promise<void> = Promise.resolve();

let cache: CompressionRun[] | null = null;

async function load(): Promise<CompressionRun[]> {
  if (cache !== null) return cache;
  try {
    const contents = await readFile(historyFile, 'utf8');
    const parsed = JSON.parse(contents) as HistoryFile;
    cache = Array.isArray(parsed.runs) ? parsed.runs : [];
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      // A corrupt or unreadable history should not stop the app from working;
      // it starts empty and says so in the log.
      console.warn(`Could not read the compression history, starting empty: ${String(failure)}`);
    }
    cache = [];
  }
  return cache;
}

async function persist(runs: CompressionRun[]): Promise<void> {
  await mkdir(dataDirectory, { recursive: true });
  const payload: HistoryFile = { version: 1, runs };
  // Written to a temporary file and renamed so an interrupted write cannot
  // leave a half-finished history behind.
  const temporaryFile = `${historyFile}.${process.pid}.tmp`;
  await writeFile(temporaryFile, JSON.stringify(payload, null, 2), 'utf8');
  await rename(temporaryFile, historyFile);
}

function queueWrite(work: () => Promise<void>): Promise<void> {
  pendingWrite = pendingWrite.then(work, work);
  return pendingWrite;
}

export async function listRuns(): Promise<CompressionRun[]> {
  return [...(await load())];
}

export async function getRun(id: string): Promise<CompressionRun | undefined> {
  return (await load()).find((run) => run.id === id);
}

export async function addRun(run: CompressionRun): Promise<CompressionRun> {
  await queueWrite(async () => {
    const runs = await load();
    runs.unshift(run);
    if (runs.length > maxStoredRuns) runs.length = maxStoredRuns;
    await persist(runs);
  });
  return run;
}

export async function deleteRun(id: string): Promise<boolean> {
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

export async function clearRuns(): Promise<number> {
  let removedCount = 0;
  await queueWrite(async () => {
    const runs = await load();
    removedCount = runs.length;
    runs.length = 0;
    await persist(runs);
  });
  return removedCount;
}

export function getHistoryFilePath(): string {
  return historyFile;
}
