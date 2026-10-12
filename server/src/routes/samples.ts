// The built-in sample files.
//
//   GET  /api/samples                    what samples exist
//   GET  /api/samples/:id/file?seed=     the sample's bytes, to inspect or download
//   POST /api/samples/:id/compress       run it through the engine, like an upload
//
// A sample run goes through measureAndSave, the same path as an uploaded
// file; the only difference is where the bytes came from.

import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Router, type NextFunction, type Request, type Response } from 'express';

import { EngineMissingError } from '../lib/engine.js';
import { getSample, isSampleId, materialiseSample, newSampleSeed, SAMPLES } from '../lib/samples.js';
import { measureAndSave } from './compress.js';

export const samplesRouter = Router();

/** The seed in the query string, or a fresh one for the random sample. */
function seedFrom(request: Request): number | null {
  const raw = request.query.seed;
  if (raw === undefined) return newSampleSeed();
  const seed = Number(raw);
  return Number.isInteger(seed) && seed > 0 && seed < 2 ** 31 ? seed : null;
}

samplesRouter.get('/samples', (_request: Request, response: Response) => {
  response.json({ samples: SAMPLES });
});

samplesRouter.get('/samples/:id/file', async (request: Request, response: Response, next: NextFunction) => {
  const { id } = request.params;
  if (!isSampleId(id)) {
    response.status(404).json({ error: 'There is no sample with that name.' });
    return;
  }
  const seed = seedFrom(request);
  if (seed === null) {
    response.status(400).json({ error: 'The seed must be a whole number between 1 and 2147483647.' });
    return;
  }
  try {
    const bytes = await materialiseSample(id, seed);
    const sample = getSample(id);
    response.setHeader('Content-Type', 'application/octet-stream');
    response.setHeader('Content-Disposition', `attachment; filename="${sample.fileName}"`);
    response.setHeader('X-Sample-Seed', String(seed));
    response.send(bytes);
  } catch (failure) {
    if (failure instanceof EngineMissingError) {
      response.status(503).json({ error: failure.message });
      return;
    }
    next(failure);
  }
});

samplesRouter.post(
  '/samples/:id/compress',
  async (request: Request, response: Response, next: NextFunction) => {
    const { id } = request.params;
    if (!isSampleId(id)) {
      response.status(404).json({ error: 'There is no sample with that name.' });
      return;
    }
    const sample = getSample(id);
    // Only the random sample changes with its seed; the others are fixed.
    const seed = sample.freshEachTime ? newSampleSeed() : 1;
    const path = join(tmpdir(), `compression-lab-${randomUUID()}`);
    try {
      await writeFile(path, await materialiseSample(id, seed));
      const run = await measureAndSave(path, sample.fileName, 'application/octet-stream', {
        kind: 'sample',
        sampleId: id,
        seed,
      });
      response.status(201).json(run);
    } catch (failure) {
      if (failure instanceof EngineMissingError) {
        response.status(503).json({ error: failure.message });
        return;
      }
      next(failure);
    } finally {
      await rm(path, { force: true }).catch(() => undefined);
    }
  },
);
