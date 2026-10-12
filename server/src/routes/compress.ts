// POST /api/compress — the one endpoint that does real work.
//
// Takes an uploaded file, hands it to the C++ engine, ranks the algorithms on
// the measurements that came back, saves the run to the history and returns
// it. The uploaded bytes are deleted before the response is sent.

import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';

import { Router, type NextFunction, type Request, type Response } from 'express';

import { analyzeFile, EngineMissingError } from '../lib/engine.js';
import { rankAlgorithms } from '../lib/ranking.js';
import { addRun } from '../lib/store.js';
import type { CompressionRun, RunSource } from '../lib/types.js';
import { withSingleFile } from '../lib/uploads.js';

export { maxUploadBytes } from '../lib/uploads.js';

/** Measures the file at `path` with every codec, ranks the results and saves the run. */
export async function measureAndSave(
  path: string,
  fileName: string,
  fileType: string,
  source: RunSource,
): Promise<CompressionRun> {
  const report = await analyzeFile(path);
  const run: CompressionRun = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    fileName,
    fileType,
    engineVersion: report.engineVersion,
    file: report.file,
    algorithms: report.algorithms,
    verdict: rankAlgorithms(report.algorithms),
    source,
  };
  await addRun(run);
  return run;
}

export const compressRouter = Router();

compressRouter.post(
  '/compress',
  withSingleFile(async (request: Request, response: Response, next: NextFunction) => {
    const uploaded = request.file;

    if (!uploaded) {
      response.status(400).json({ error: 'No file was uploaded. Choose a file and try again.' });
      return;
    }

    try {
      if (uploaded.size === 0) {
        response.status(400).json({
          error:
            'That file is empty, so there is nothing to compress. Try a file with content in it.',
        });
        return;
      }

      const run = await measureAndSave(
        uploaded.path,
        uploaded.originalname,
        uploaded.mimetype || 'application/octet-stream',
        { kind: 'upload' },
      );
      response.status(201).json(run);
    } catch (failure) {
      if (failure instanceof EngineMissingError) {
        response.status(503).json({ error: failure.message });
        return;
      }
      next(failure);
    } finally {
      // The uploaded bytes have been measured and are no longer needed. Nothing
      // the user uploads is kept on disk past this point.
      await rm(uploaded.path, { force: true }).catch(() => undefined);
    }
  }),
);
