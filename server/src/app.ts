// Express application: routes, static assets and error handling.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import express, { type NextFunction, type Request, type Response } from 'express';

import { engineIsBuilt, getEngineVersion, REQUIRED_ENGINE_VERSION } from './lib/engine.js';
import { RANKING_WEIGHTS } from './lib/ranking.js';
import { ALGORITHM_IDS } from './lib/types.js';
import { archiveRouter, maxRestoreBytes } from './routes/archive.js';
import { benchmarksRouter } from './routes/benchmarks.js';
import { compressRouter, maxUploadBytes } from './routes/compress.js';
import { runsRouter } from './routes/runs.js';
import { samplesRouter } from './routes/samples.js';
import { MAX_TRACE_BYTES, traceRouter } from './routes/trace.js';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const builtFrontend = join(repositoryRoot, 'web', 'dist');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();

  // Tells the dashboard whether the engine is ready and what limits apply, so
  // the upload page can warn before a file is chosen rather than after.
  api.get('/health', async (_request: Request, response: Response) => {
    const built = engineIsBuilt();
    const engineVersion = built ? await getEngineVersion().catch(() => null) : null;
    // A binary left over from before an update lacks the newer commands.
    const outdated = built && engineVersion !== REQUIRED_ENGINE_VERSION;
    response.json({
      status: !built ? 'engine-not-built' : outdated ? 'engine-outdated' : 'ok',
      engineBuilt: built,
      engineVersion,
      requiredEngineVersion: REQUIRED_ENGINE_VERSION,
      maxUploadBytes,
      maxRestoreBytes,
      maxTraceBytes: MAX_TRACE_BYTES,
      algorithms: ALGORITHM_IDS,
      rankingWeights: RANKING_WEIGHTS,
    });
  });

  api.use(compressRouter);
  api.use(samplesRouter);
  api.use(archiveRouter);
  api.use(benchmarksRouter);
  api.use(traceRouter);
  api.use(runsRouter);
  app.use('/api', api);

  app.use('/api', (_request: Request, response: Response) => {
    response.status(404).json({ error: 'No such API endpoint.' });
  });

  // In development the dashboard is served by Vite on its own port and
  // proxies /api here. After `npm run build` the compiled dashboard lives in
  // web/dist and this server serves it too, so the whole app is one process.
  if (existsSync(builtFrontend)) {
    app.use(express.static(builtFrontend));
    app.get('*', (_request: Request, response: Response) => {
      response.sendFile(join(builtFrontend, 'index.html'));
    });
  }

  app.use((failure: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const message = failure instanceof Error ? failure.message : 'Unexpected server error.';
    console.error('Request failed:', failure);
    if (response.headersSent) return;
    response.status(500).json({ error: message });
  });

  return app;
}
