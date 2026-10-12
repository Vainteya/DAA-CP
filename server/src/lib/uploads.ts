// File uploads, shared by every endpoint that accepts one.
//
// Uploads go to the system temporary directory under a random name, never
// the client's own file name, and every handler deletes its file when it is
// done. The one thing that outlives the request is the copy POST /api/compress
// keeps with the run it creates; see lib/store.ts.

import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';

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

/**
 * Accepts one file in the `file` field, then hands over to `handler`. A file
 * over the limit is answered with a 413 that says what the limit is.
 */
export function withSingleFile(
  handler: (request: Request, response: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
  return (request, response, next) => {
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
      void handler(request, response, next);
    });
  };
}
