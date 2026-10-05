// Runs the engine's built-in round-trip suite and fails the npm script if any
// codec did not reproduce its input exactly.

import { spawnSync } from 'node:child_process';

import { enginePath, ensureEngine } from './build-engine.mjs';

try {
  ensureEngine({ quiet: true });
} catch (failure) {
  console.error(failure.message);
  process.exit(1);
}

const result = spawnSync(enginePath, ['selftest'], { stdio: 'inherit' });
process.exit(result.status ?? 1);
