// Read and manage the saved compression history.

import { Router, type Request, type Response } from 'express';

import { clearRuns, deleteRun, getRun, listRuns } from '../lib/store.js';

export const runsRouter = Router();

runsRouter.get('/runs', async (_request: Request, response: Response) => {
  response.json({ runs: await listRuns() });
});

runsRouter.get('/runs/:id', async (request: Request, response: Response) => {
  const run = await getRun(request.params.id);
  if (!run) {
    response.status(404).json({ error: 'No compression run with that id is in the history.' });
    return;
  }
  response.json(run);
});

runsRouter.delete('/runs/:id', async (request: Request, response: Response) => {
  const removed = await deleteRun(request.params.id);
  if (!removed) {
    response.status(404).json({ error: 'No compression run with that id is in the history.' });
    return;
  }
  response.status(204).end();
});

runsRouter.delete('/runs', async (_request: Request, response: Response) => {
  const removedCount = await clearRuns();
  response.json({ removedCount });
});
