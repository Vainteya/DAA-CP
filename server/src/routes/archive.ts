// Downloadable compressed files, and restoring them.
//
//   POST /api/archive               multipart: file, method -> a .clab file
//   POST /api/runs/:id/archive      ?method= -> a .clab file of the bytes a run measured
//   POST /api/restore               multipart: a .clab file -> the original bytes
//
// A .clab file is self-contained: it names the method it was compressed with
// and carries a CRC-32 of the original. Restoring it runs the engine's decoder
// and then checks that CRC, so a restore either reproduces the original
// exactly or fails with a reason. See engine/include/archive.hpp for the format.

import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Router, type NextFunction, type Request, type Response } from 'express';

import { EngineCommandError, EngineMissingError, packFile, unpackFile } from '../lib/engine.js';
import { materialiseSample } from '../lib/samples.js';
import { findOriginal, getRun } from '../lib/store.js';
import { ALGORITHM_IDS, type AlgorithmId, type ArchiveInfo } from '../lib/types.js';
import { withSingleFile } from '../lib/uploads.js';

/** Largest file a restore may produce. Checked by the engine before it decodes anything. */
export const maxRestoreBytes = Number(process.env.MAX_RESTORE_BYTES ?? 64 * 1024 * 1024);

export const archiveRouter = Router();

function isAlgorithmId(value: unknown): value is AlgorithmId {
  return typeof value === 'string' && (ALGORITHM_IDS as string[]).includes(value);
}

/** A Content-Disposition header that survives non-ASCII file names. */
function attachment(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function temporaryPath(): string {
  return join(tmpdir(), `compression-lab-${randomUUID()}`);
}

function setArchiveHeaders(response: Response, info: ArchiveInfo): void {
  response.setHeader('X-Clab-Method', info.method);
  response.setHeader('X-Clab-Original-Bytes', String(info.originalBytes));
  response.setHeader('X-Clab-Archive-Bytes', String(info.archiveBytes));
  response.setHeader('X-Clab-Crc32', info.crc32.toString(16).padStart(8, '0'));
}

/** Packs the file at `inputPath` and sends the archive as a download. */
async function sendArchive(
  response: Response,
  inputPath: string,
  method: AlgorithmId,
  originalName: string,
): Promise<void> {
  const outputPath = temporaryPath();
  try {
    const info = await packFile(method, inputPath, outputPath, originalName);
    const archive = await readFile(outputPath);
    setArchiveHeaders(response, info);
    response.setHeader('Content-Type', 'application/x-compression-lab');
    response.setHeader('Content-Disposition', attachment(`${originalName}.${method}.clab`));
    response.send(archive);
  } finally {
    await rm(outputPath, { force: true }).catch(() => undefined);
  }
}

function handleEngineFailure(failure: unknown, response: Response, next: NextFunction): void {
  if (failure instanceof EngineMissingError) {
    response.status(503).json({ error: failure.message });
    return;
  }
  next(failure);
}

archiveRouter.post(
  '/archive',
  withSingleFile(async (request: Request, response: Response, next: NextFunction) => {
    const uploaded = request.file;
    try {
      if (!uploaded) {
        response.status(400).json({ error: 'No file was uploaded. Choose a file and try again.' });
        return;
      }
      const method = request.body?.method;
      if (!isAlgorithmId(method)) {
        response.status(400).json({
          error: `Choose a method to compress with: one of ${ALGORITHM_IDS.join(', ')}.`,
        });
        return;
      }
      // Empty files are allowed here: an empty file round-trips like any other.
      await sendArchive(response, uploaded.path, method, uploaded.originalname);
    } catch (failure) {
      handleEngineFailure(failure, response, next);
    } finally {
      if (uploaded) await rm(uploaded.path, { force: true }).catch(() => undefined);
    }
  }),
);

archiveRouter.post('/runs/:id/archive', async (request: Request, response: Response, next: NextFunction) => {
  const method = request.query.method;
  if (!isAlgorithmId(method)) {
    response.status(400).json({
      error: `Choose a method to compress with: one of ${ALGORITHM_IDS.join(', ')}.`,
    });
    return;
  }
  const run = await getRun(request.params.id);
  if (!run) {
    response.status(404).json({ error: 'No compression run with that id is in the history.' });
    return;
  }

  if (run.source?.kind !== 'sample') {
    // An upload: compress the copy kept with the run.
    const original = await findOriginal(run.id);
    if (!original) {
      // Only runs from before uploads were kept get here; their files are gone,
      // so the dashboard asks for the file again instead.
      response.status(409).json({
        error:
          'This upload was measured before uploaded files were kept on the server. Choose the same file again to download it compressed.',
      });
      return;
    }
    try {
      await sendArchive(response, original, method, run.fileName);
    } catch (failure) {
      handleEngineFailure(failure, response, next);
    }
    return;
  }

  const inputPath = temporaryPath();
  try {
    await writeFile(inputPath, await materialiseSample(run.source.sampleId, run.source.seed));
    await sendArchive(response, inputPath, method, run.fileName);
  } catch (failure) {
    handleEngineFailure(failure, response, next);
  } finally {
    await rm(inputPath, { force: true }).catch(() => undefined);
  }
});

archiveRouter.post(
  '/restore',
  withSingleFile(async (request: Request, response: Response, next: NextFunction) => {
    const uploaded = request.file;
    const outputPath = temporaryPath();
    try {
      if (!uploaded) {
        response.status(400).json({ error: 'No file was uploaded. Choose a .clab file and try again.' });
        return;
      }
      let info: ArchiveInfo;
      try {
        info = await unpackFile(uploaded.path, outputPath, maxRestoreBytes);
      } catch (failure) {
        if (failure instanceof EngineCommandError) {
          // The engine refused the file: wrong format, corrupt, or too large.
          // Its explanation is written for a person, so pass it on.
          const detail = failure.detail.charAt(0).toUpperCase() + failure.detail.slice(1);
          response.status(422).json({ error: `That file could not be restored. ${detail}.` });
          return;
        }
        throw failure;
      }
      const restored = await readFile(outputPath);
      setArchiveHeaders(response, info);
      response.setHeader('X-Clab-Verified', String(info.verified));
      response.setHeader('X-Clab-Original-Name', encodeURIComponent(info.originalName));
      response.setHeader('Content-Type', 'application/octet-stream');
      response.setHeader('Content-Disposition', attachment(info.originalName || 'restored'));
      response.send(restored);
    } catch (failure) {
      handleEngineFailure(failure, response, next);
    } finally {
      if (uploaded) await rm(uploaded.path, { force: true }).catch(() => undefined);
      await rm(outputPath, { force: true }).catch(() => undefined);
    }
  }),
);
