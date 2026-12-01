// Compression history kept in Vercel Blob, for the deployed site.
//
// On Vercel the only writable folder is /tmp, which is wiped whenever a
// function instance goes cold and is not shared between instances, so the
// file-based history in store.ts would keep losing runs. When a Blob store is
// connected (Vercel then sets BLOB_READ_WRITE_TOKEN), store.ts hands every
// call to this file instead. On a laptop nothing changes: no token, no Blob.
//
// Layout in the (private) store:
//   runs/<run id>.json   one run, written once and never changed
//   uploads/<run id>     the uploaded original of that run, if it was kept
//
// One object per run, rather than one history file, because several function
// instances can save runs at the same moment: separate objects cannot
// overwrite each other the way two read-modify-write updates of one file can.

import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { del, get, list, put } from '@vercel/blob';

import type { CompressionRun } from './types.js';

const runPrefix = 'runs/';
const uploadPrefix = 'uploads/';

/** True when a Blob store is connected, i.e. on the deployed site. */
export function blobStoreIsConnected(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

/**
 * Runs never change once saved, so each instance keeps the ones it has read.
 * Which runs exist is always asked of the store, so a run deleted by another
 * instance does not reappear from here.
 */
const runCache = new Map<string, CompressionRun>();

function runPathname(runId: string): string {
  return `${runPrefix}${runId}.json`;
}

function uploadPathname(runId: string): string {
  return `${uploadPrefix}${runId}`;
}

function runIdOf(pathname: string): string {
  return pathname.slice(runPrefix.length, -'.json'.length);
}

async function readText(pathname: string): Promise<string | null> {
  const result = await get(pathname, { access: 'private' });
  if (!result || result.statusCode !== 200) return null;
  return new Response(result.stream).text();
}

async function readRun(runId: string): Promise<CompressionRun | undefined> {
  const cached = runCache.get(runId);
  if (cached) return cached;
  const text = await readText(runPathname(runId));
  if (text === null) return undefined;
  const run = JSON.parse(text) as CompressionRun;
  runCache.set(runId, run);
  return run;
}

async function listPathnames(prefix: string): Promise<{ pathname: string; uploadedAt: Date }[]> {
  const found: { pathname: string; uploadedAt: Date }[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    found.push(...page.blobs.map(({ pathname, uploadedAt }) => ({ pathname, uploadedAt })));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return found;
}

/** Newest first, like the file-based history. */
export async function listRuns(): Promise<CompressionRun[]> {
  const ids = (await listPathnames(runPrefix)).map(({ pathname }) => runIdOf(pathname));
  const runs = await Promise.all(ids.map((id) => readRun(id)));
  return runs
    .filter((run): run is CompressionRun => run !== undefined)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getRun(runId: string): Promise<CompressionRun | undefined> {
  // Not answered from the cache alone: the run may have been deleted since.
  const exists = await get(runPathname(runId), { access: 'private' }).catch(() => null);
  if (!exists || exists.statusCode !== 200) {
    runCache.delete(runId);
    return undefined;
  }
  if (!runCache.has(runId)) {
    runCache.set(runId, JSON.parse(await new Response(exists.stream).text()) as CompressionRun);
  } else {
    await exists.stream.cancel();
  }
  return runCache.get(runId);
}

export async function addRun(run: CompressionRun, maxStoredRuns: number): Promise<void> {
  await put(runPathname(run.id), JSON.stringify(run), {
    access: 'private',
    contentType: 'application/json',
    addRandomSuffix: false,
  });
  runCache.set(run.id, run);

  // Oldest runs beyond the cap are dropped, with their originals.
  const stored = await listPathnames(runPrefix);
  if (stored.length <= maxStoredRuns) return;
  const oldest = stored
    .sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime())
    .slice(maxStoredRuns)
    .map(({ pathname }) => runIdOf(pathname));
  await del(oldest.flatMap((id) => [runPathname(id), uploadPathname(id)]));
  for (const id of oldest) runCache.delete(id);
}

export async function deleteRun(runId: string): Promise<boolean> {
  if (!(await getRun(runId))) return false;
  await del([runPathname(runId), uploadPathname(runId)]);
  runCache.delete(runId);
  return true;
}

export async function clearRuns(): Promise<number> {
  const runs = await listPathnames(runPrefix);
  const uploads = await listPathnames(uploadPrefix);
  const everything = [...runs, ...uploads].map(({ pathname }) => pathname);
  // The store accepts deletions in batches.
  for (let start = 0; start < everything.length; start += 500) {
    await del(everything.slice(start, start + 500));
  }
  runCache.clear();
  return runs.length;
}

export async function keepOriginal(runId: string, path: string): Promise<void> {
  await put(uploadPathname(runId), await readFile(path), {
    access: 'private',
    contentType: 'application/octet-stream',
    addRandomSuffix: false,
  });
}

/**
 * The engine reads files from disk, so the original is downloaded to the
 * temporary folder and that path is returned. An instance that already
 * downloaded it reuses its copy: an original never changes.
 */
export async function findOriginal(runId: string): Promise<string | null> {
  const localCopy = join(tmpdir(), `compression-lab-original-${runId}`);
  if (existsSync(localCopy)) return localCopy;

  const result = await get(uploadPathname(runId), { access: 'private' });
  if (!result || result.statusCode !== 200) return null;
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  // Written under a temporary name first so a half-written copy is never used.
  const partial = `${localCopy}.${process.pid}.tmp`;
  await writeFile(partial, bytes);
  await rename(partial, localCopy);
  return localCopy;
}
