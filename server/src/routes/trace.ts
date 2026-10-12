// POST /api/trace — every step one algorithm takes on a short input.
//
// The engine records the steps and then proves they are the real algorithm by
// rebuilding the compressed stream from them and comparing it, byte for byte,
// with what its own encoder wrote. The response carries that result as
// `engineMatch`.

import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Router, type NextFunction, type Request, type Response } from 'express';

import { EngineMissingError, traceFile } from '../lib/engine.js';

/** Longest input, in bytes once encoded as UTF-8. Long enough to show repetition, short enough to watch. */
export const MAX_TRACE_BYTES = 200;

const TRACEABLE = ['huffman', 'lzw', 'lz77'];

export const traceRouter = Router();

traceRouter.post('/trace', async (request: Request, response: Response, next: NextFunction) => {
  const { algorithm, text } = (request.body ?? {}) as { algorithm?: unknown; text?: unknown };
  if (typeof algorithm !== 'string' || !TRACEABLE.includes(algorithm)) {
    response.status(400).json({ error: `algorithm must be one of ${TRACEABLE.join(', ')}.` });
    return;
  }
  if (typeof text !== 'string' || text.length === 0) {
    response.status(400).json({ error: 'Type something to trace, for example ABRACADABRA.' });
    return;
  }
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > MAX_TRACE_BYTES) {
    response.status(400).json({
      error: `That is ${bytes.length} bytes; the visualizer takes up to ${MAX_TRACE_BYTES}, so that every step stays readable.`,
    });
    return;
  }

  const path = join(tmpdir(), `compression-lab-${randomUUID()}`);
  try {
    await writeFile(path, bytes);
    response.json(await traceFile(algorithm, path));
  } catch (failure) {
    if (failure instanceof EngineMissingError) {
      response.status(503).json({ error: failure.message });
      return;
    }
    next(failure);
  } finally {
    await rm(path, { force: true }).catch(() => undefined);
  }
});
