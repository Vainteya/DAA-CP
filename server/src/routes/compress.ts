// POST /api/compress — the one endpoint that does real work.
//
// Takes an uploaded file, hands it to the C++ engine, ranks the three
// algorithms on the measurements that came back, saves the run to the history
// and returns it. The uploaded bytes are deleted before the response is sent.

import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';

import { analyzeFile, EngineMissingError } from '../lib/engine.js';
import { rankAlgorithms } from '../lib/ranking.js';
import { addRun } from '../lib/store.js';
import type { CompressionRun } from '../lib/types.js';

/**
 * LZ77 holds a four-byte index per input byte while searching for matches, so
 * peak memory is several times the file size. 20 MB keeps that comfortable and
 * is far more than a course demonstration needs.
 */
export const maxUploadBytes = Number(process.env.MAX_UPLOAD_BYTES ?? 20 * 1024 * 1024);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_request, _file, done) => done(null, tmpdir()),
    filename: (_request, _file, done) => done(null, `compression-lab-${randomUUID()}`),
  }),
  limits: { fileSize: maxUploadBytes, files: 1 },
});

const uploadSingleFile = upload.single('file');

export const compressRouter = Router();

compressRouter.post('/compress', (request: Request, response: Response, next: NextFunction) => {
  uploadSingleFile(request, response, (uploadFailure: unknown) => {
    if (uploadFailure) {
      if (uploadFailure instanceof multer.MulterError && uploadFailure.code === 'LIMIT_FILE_SIZE') {
        response.status(413).json({
          error:
            `That file is larger than the ${Math.round(maxUploadBytes / (1024 * 1024))} MB ` +
            'limit. Try a smaller one.',
        });
        return;
      }
      next(uploadFailure);
      return;
    }
    void handleUpload(request, response, next);
  });
});

async function handleUpload(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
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

    const report = await analyzeFile(uploaded.path);

    const run: CompressionRun = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      fileName: uploaded.originalname,
      fileType: uploaded.mimetype || 'application/octet-stream',
      engineVersion: report.engineVersion,
      file: report.file,
      algorithms: report.algorithms,
      verdict: rankAlgorithms(report.algorithms),
    };

    await addRun(run);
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
}
