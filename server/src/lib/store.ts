// Compression history, stored as a single JSON file.
//
// A database would be more than this needs. One run is a few kilobytes of
// numbers, the history is capped, and a plain file means the project starts
// with `npm run dev` and nothing else — no service to install, no migrations.
//
// An uploaded file is kept next to the history, under uploads/<run id>, so
// its compressed .clab file can be downloaded at any time later without
// asking for the file again. It lives exactly as long as its run: deleting
// the run, clearing the history or the run falling off the end of the
// history deletes it too. Samples are not kept; they regenerate from a seed.
//
// On the deployed site a Vercel Blob store is connected instead, and every
// function below hands over to blob-store.ts, which keeps the same history in
// that store. Running locally, this file is all there is.

import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as blob from './blob-store.js';
import type { CompressionRun } from './types.js';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDirectory = process.env.DATA_DIR ?? join(serverRoot, 'data');
const historyFile = join(dataDirectory, 'history.json');
const uploadsDirectory = join(dataDirectory, 'uploads');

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
  if (blob.blobStoreIsConnected()) return blob.listRuns();
  return [...(await load())];
}

export async function getRun(id: string): Promise<CompressionRun | undefined> {
  if (blob.blobStoreIsConnected()) return isRunId(id) ? blob.getRun(id) : undefined;
  return (await load()).find((run) => run.id === id);
}

export async function addRun(run: CompressionRun): Promise<CompressionRun> {
  if (blob.blobStoreIsConnected()) {
    await blob.addRun(run, maxStoredRuns);
    return run;
  }
  await queueWrite(async () => {
    const runs = await load();
    runs.unshift(run);
    const dropped = runs.splice(maxStoredRuns);
    await persist(runs);
    await Promise.all(dropped.map((old) => discardOriginal(old.id)));
  });
  return run;
}

export async function deleteRun(id: string): Promise<boolean> {
  if (blob.blobStoreIsConnected()) return isRunId(id) ? blob.deleteRun(id) : false;
  let removed = false;
  await queueWrite(async () => {
    const runs = await load();
    const index = runs.findIndex((run) => run.id === id);
    if (index === -1) return;
    runs.splice(index, 1);
    removed = true;
    await persist(runs);
    await discardOriginal(id);
  });
  return removed;
}

export async function clearRuns(): Promise<number> {
  if (blob.blobStoreIsConnected()) return blob.clearRuns();
  let removedCount = 0;
  await queueWrite(async () => {
    const runs = await load();
    removedCount = runs.length;
    runs.length = 0;
    await persist(runs);
    await rm(uploadsDirectory, { recursive: true, force: true }).catch(() => undefined);
  });
  return removedCount;
}

// ---------------------------------------------------------------------------
// Uploaded originals

/**
 * Run ids are UUIDs the server made, but a path is built from one here, so
 * anything else is refused rather than trusted.
 */
function isRunId(value: string): boolean {
  return /^[0-9a-f-]{36}$/i.test(value);
}

function originalPath(runId: string): string {
  if (!isRunId(runId)) throw new Error(`Not a run id: ${runId}`);
  return join(uploadsDirectory, runId);
}

/** Keeps a copy of the uploaded file at `path` as the original of run `runId`. */
export async function keepOriginal(runId: string, path: string): Promise<void> {
  if (blob.blobStoreIsConnected()) {
    originalPath(runId); // refuses anything that is not a run id
    await blob.keepOriginal(runId, path);
    return;
  }
  await mkdir(uploadsDirectory, { recursive: true });
  // Copied, not renamed: the upload is in the system temporary directory,
  // which may be on a different drive from the data directory.
  await copyFile(path, originalPath(runId));
}

/** Where run `runId`'s uploaded original is kept, or null if it is not. */
export async function findOriginal(runId: string): Promise<string | null> {
  if (blob.blobStoreIsConnected()) return isRunId(runId) ? blob.findOriginal(runId) : null;
  try {
    const path = originalPath(runId);
    return (await stat(path)).isFile() ? path : null;
  } catch {
    return null;
  }
}

async function discardOriginal(runId: string): Promise<void> {
  try {
    await rm(originalPath(runId), { force: true });
  } catch {
    // Nothing kept, or nothing that could be: either way there is nothing to remove.
  }
}

export function getHistoryFilePath(): string {
  if (blob.blobStoreIsConnected()) return 'Vercel Blob store (runs/ and uploads/)';
  return historyFile;
}
