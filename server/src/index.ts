// Server entry point.
//
// Builds the C++ engine first if it is missing or older than its sources, so
// a fresh clone needs only `npm install` and `npm run dev`, and a `git pull`
// that changes the engine needs only a restart.

import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from './app.js';
import { engineIsBuilt, getEnginePath } from './lib/engine.js';
import { getHistoryFilePath } from './lib/store.js';

const port = Number(process.env.PORT ?? 4000);
const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function ensureEngineIsBuilt(): void {
  if (!engineIsBuilt()) {
    console.log('The compression engine is not built yet. Building it now...');
  }
  const build = spawnSync(
    process.execPath,
    [join(repositoryRoot, 'scripts', 'build-engine.mjs'), '--if-stale'],
    { stdio: 'inherit' },
  );

  if (build.status !== 0) {
    console.error(
      '\nThe engine could not be built, so uploads will fail until it is. ' +
        'See the message above, then run "npm run build:engine".\n',
    );
  }
}

ensureEngineIsBuilt();

createApp().listen(port, () => {
  console.log(`Compression Lab API listening on http://localhost:${port}`);
  console.log(`  engine:  ${getEnginePath()}`);
  console.log(`  history: ${getHistoryFilePath()}`);
});
