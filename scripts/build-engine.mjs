// Compiles the C++ engine into engine/bin/.
//
// This is the only build step the project has that is not npm, and it is kept
// deliberately plain: find a C++ compiler, hand it the five source files, done.
// No CMake, no generator, nothing to install beyond the compiler itself. The
// API server calls this script automatically when the binary is missing, so in
// practice nobody has to run it by hand.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const engineDirectory = join(repositoryRoot, 'engine');
const outputDirectory = join(engineDirectory, 'bin');

const isWindows = process.platform === 'win32';
export const enginePath = join(outputDirectory, isWindows ? 'compression-engine.exe' : 'compression-engine');

const sourceFiles = ['main.cpp', 'analysis.cpp', 'huffman.cpp', 'lzw.cpp', 'lz77.cpp'].map(
  (name) => join(engineDirectory, 'src', name),
);

const candidateCompilers = isWindows ? ['g++', 'clang++', 'c++'] : ['g++', 'clang++', 'c++'];

function findCompiler() {
  for (const compiler of candidateCompilers) {
    const probe = spawnSync(compiler, ['--version'], { stdio: 'ignore', shell: isWindows });
    if (probe.status === 0) return compiler;
  }
  return null;
}

export function buildEngine({ quiet = false } = {}) {
  const compiler = findCompiler();
  if (!compiler) {
    throw new Error(
      'No C++ compiler found. The compression algorithms are written in C++ and have to be ' +
        'compiled once before the API server can run them.\n' +
        '  Windows: install MSYS2 (https://www.msys2.org) and run "pacman -S mingw-w64-ucrt-x86_64-gcc", ' +
        'or install "Desktop development with C++" from the Visual Studio Installer.\n' +
        '  macOS:   run "xcode-select --install".\n' +
        '  Linux:   install the g++ package, e.g. "sudo apt install g++".\n' +
        'Then run "npm run build:engine" again.',
    );
  }

  mkdirSync(outputDirectory, { recursive: true });

  const args = [
    '-std=c++17',
    '-O2',
    '-Wall',
    '-Wextra',
    `-I${join(engineDirectory, 'include')}`,
    ...sourceFiles,
    '-o',
    enginePath,
  ];

  if (!quiet) {
    console.log(`Building the compression engine with ${compiler}...`);
  }

  const build = spawnSync(compiler, args, {
    stdio: quiet ? 'pipe' : 'inherit',
    shell: isWindows,
  });

  if (build.status !== 0) {
    const details = quiet && build.stderr ? `\n${build.stderr.toString()}` : '';
    throw new Error(`${compiler} failed to build the compression engine.${details}`);
  }

  if (!quiet) {
    console.log(`Built ${enginePath}`);
  }
  return enginePath;
}

export function ensureEngine(options = {}) {
  if (existsSync(enginePath)) return enginePath;
  return buildEngine(options);
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  // `npm install` runs this with --optional. A missing compiler then prints
  // instructions but does not fail the install, because everything except the
  // compression itself still works and the server retries the build on start.
  const optional = process.argv.includes('--optional');
  try {
    buildEngine();
  } catch (failure) {
    console.error(failure.message);
    process.exit(optional ? 0 : 1);
  }
}
