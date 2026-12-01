// Compiles the C++ engine into engine/bin/.
//
// This is the only build step the project has that is not npm, and it is kept
// deliberately plain: find a C++ compiler, hand it the five source files, done.
// No CMake, no generator, nothing to install beyond the compiler itself. The
// API server calls this script automatically when the binary is missing, so in
// practice nobody has to run it by hand.
//
// When the build fails, this script's job is to say why. A compiler that
// exits without printing anything (which on Windows usually means part of
// the toolchain could not load a DLL) is otherwise indistinguishable from a
// problem in this project's code, so on failure it reports the exit code in a
// readable form and compiles a three-line test program to tell the two apart.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const engineDirectory = join(repositoryRoot, 'engine');
const outputDirectory = join(engineDirectory, 'bin');

const isWindows = process.platform === 'win32';
export const enginePath = join(outputDirectory, isWindows ? 'compression-engine.exe' : 'compression-engine');

const sourceFiles = [
  'main.cpp',
  'analysis.cpp',
  'huffman.cpp',
  'lzw.cpp',
  'lz77.cpp',
  'hybrid.cpp',
  'adaptive.cpp',
  'smart.cpp',
  'predict.cpp',
  'registry.cpp',
  'archive.cpp',
  'generate.cpp',
  'trace.cpp',
].map(
  (name) => join(engineDirectory, 'src', name),
);

const candidateCompilers = ['g++', 'clang++', 'c++'];

/** Windows reports a crashed or unloadable process as an NTSTATUS exit code. */
const WINDOWS_EXIT_CODES = {
  0xc0000135:
    'a DLL the compiler needs could not be found (STATUS_DLL_NOT_FOUND). The compiler\'s own ' +
    '"bin" folder is probably missing from PATH, or only part of the toolchain is installed.',
  0xc0000139:
    'the compiler loaded a DLL with the wrong version (STATUS_ENTRYPOINT_NOT_FOUND). Another ' +
    'program on PATH, often Git, Anaconda or an older MinGW, ships its own copy of the GCC ' +
    'runtime DLLs. Put your compiler\'s "bin" folder first on PATH.',
  0xc0000005: 'the compiler crashed (STATUS_ACCESS_VIOLATION).',
  0xc000007b:
    'a 32-bit and a 64-bit part of the toolchain were mixed (STATUS_INVALID_IMAGE_FORMAT).',
};

function quoteForShell(argument) {
  return /[\s"]/.test(argument) ? `"${argument.replace(/"/g, '\\"')}"` : argument;
}

function locateOnPath(command) {
  const extensions = isWindows ? ['.exe', ''] : [''];
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    const cleaned = directory.replace(/"/g, '');
    if (!cleaned) continue;
    for (const extension of extensions) {
      const candidate = join(cleaned, command + extension);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * The environment a compiler runs in. On Windows, GCC's internal programs
 * (cc1plus.exe, as.exe, ld.exe) load DLLs such as libgcc_s_seh-1.dll,
 * libstdc++-6.dll, zlib1.dll and libzstd.dll from PATH, and many unrelated
 * programs (Git, Tesseract, Anaconda, Wireshark...) put their own, older
 * copies of those DLLs on PATH. Whichever comes first wins, and a mismatched
 * one makes cc1plus exit silently with STATUS_ENTRYPOINT_NOT_FOUND, which the
 * g++ driver reports only as "exit code 1". Putting the compiler's own folder
 * first on PATH, for the compiler process only, makes it load its own DLLs.
 */
const compilerEnvironments = new Map();
function compilerEnvironment(compiler) {
  if (!isWindows) return process.env;
  if (!compilerEnvironments.has(compiler)) {
    const location = locateOnPath(compiler);
    let environment = process.env;
    if (location) {
      const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
      environment = {
        ...process.env,
        [pathKey]: `${dirname(location)}${delimiter}${process.env[pathKey] ?? ''}`,
      };
    }
    compilerEnvironments.set(compiler, environment);
  }
  return compilerEnvironments.get(compiler);
}

/**
 * Runs a compiler. Compilers are ordinary executables, so no shell is needed
 * and none is used: going through cmd.exe adds a layer of quoting that can
 * break on unusual paths and hides what was actually run. The shell is only a
 * fallback for a compiler installed as a .cmd or .bat wrapper, which Windows
 * cannot start directly.
 */
function runCompiler(compiler, args, stdio) {
  const env = compilerEnvironment(compiler);
  const direct = spawnSync(compiler, args, { stdio, env });
  const needsShell =
    isWindows && direct.error && ['ENOENT', 'EINVAL'].includes(direct.error.code);
  if (!needsShell) return direct;
  return spawnSync([compiler, ...args].map(quoteForShell).join(' '), { stdio, env, shell: true });
}

function findCompiler() {
  for (const compiler of candidateCompilers) {
    const probe = runCompiler(compiler, ['--version'], 'ignore');
    if (probe.status === 0) return compiler;
  }
  return null;
}

/** Turns a spawn result into a sentence a person can act on. */
function describeExit(result) {
  if (result.error) return `it could not be started: ${result.error.message}`;
  if (result.signal) return `it was stopped by signal ${result.signal}`;

  const status = result.status ?? -1;
  const unsigned = status >>> 0;
  const hex = `0x${unsigned.toString(16).toUpperCase()}`;
  if (isWindows && WINDOWS_EXIT_CODES[unsigned]) {
    return `it exited with code ${hex}: ${WINDOWS_EXIT_CODES[unsigned]}`;
  }
  return unsigned > 0xffff ? `it exited with code ${status} (${hex})` : `it exited with code ${status}`;
}

/**
 * Compiles a trivial program. If even this fails, the toolchain is broken and
 * nothing in this repository can fix it; if it succeeds, the problem is
 * specific to the engine's sources.
 */
function compilerCanBuildHelloWorld(compiler) {
  const scratch = mkdtempSync(join(tmpdir(), 'compression-lab-probe-'));
  try {
    const source = join(scratch, 'probe.cpp');
    writeFileSync(source, '#include <iostream>\nint main() { std::cout << "ok"; return 0; }\n');
    const result = runCompiler(
      compiler,
      ['-std=c++17', source, '-o', join(scratch, isWindows ? 'probe.exe' : 'probe')],
      'pipe',
    );
    return result.status === 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function compilerArguments(compiler) {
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
  // MinGW links the C++ runtime as DLLs by default, and the engine is started
  // by Node rather than from the compiler's own terminal, so those DLLs may
  // not be found at run time, or a different program's copy of them may be
  // found first. Linking them in makes the .exe self-contained.
  if (isWindows && compiler === 'g++') args.unshift('-static');
  // On Vercel the engine is built in one machine image and run in another
  // (the function runtime), which need not ship the same C++ runtime library.
  // Linking it in removes that dependency. Elsewhere the default is kept.
  if (process.env.VERCEL && !isWindows) args.unshift('-static-libstdc++', '-static-libgcc');
  return args;
}

export function buildEngine({ quiet = false } = {}) {
  const compiler = findCompiler();
  if (!compiler) {
    throw new Error(
      'No C++ compiler found. The compression algorithms are written in C++ and have to be ' +
        'compiled once before the API server can run them.\n' +
        '  Windows: install MSYS2 (https://www.msys2.org) and run "pacman -S mingw-w64-ucrt-x86_64-gcc", ' +
        'then add C:\\msys64\\ucrt64\\bin to PATH. Or install "Desktop development with C++" from ' +
        'the Visual Studio Installer.\n' +
        '  macOS:   run "xcode-select --install".\n' +
        '  Linux:   install the g++ package, e.g. "sudo apt install g++".\n' +
        'Then run "npm run build:engine" again.',
    );
  }

  mkdirSync(outputDirectory, { recursive: true });
  const args = compilerArguments(compiler);

  if (!quiet) {
    console.log(`Building the compression engine with ${compiler}...`);
  }

  const build = runCompiler(compiler, args, quiet ? 'pipe' : 'inherit');

  if (build.status !== 0) {
    const compilerOutput = quiet && build.stderr ? `\n${build.stderr.toString()}` : '';
    const commandLine = [compiler, ...args].map(quoteForShell).join(' ');
    const diagnosis = compilerCanBuildHelloWorld(compiler)
      ? 'The same compiler builds a simple test program, so the problem is in the engine ' +
        'sources. The compiler output above has the details; please report it.'
      : `The same compiler cannot build even a three-line test program either, so the ` +
        `compiler installation itself is broken rather than anything in this project. Running ` +
        `"${compiler} --version" in a new terminal, and checking which "${compiler}" is found ` +
        `first ("where ${compiler}" on Windows, "which ${compiler}" elsewhere), is the place to start.`;

    throw new Error(
      `${compiler} failed to build the compression engine: ${describeExit(build)}${compilerOutput}\n\n` +
        `${diagnosis}\n\nThe command was:\n  ${commandLine}`,
    );
  }

  if (!quiet) {
    console.log(`Built ${enginePath}`);
  }
  return enginePath;
}

/**
 * True when the binary is missing or older than any engine source or header.
 * After a `git pull` that changes the engine, the old binary would otherwise
 * keep running and lack whatever the new sources added.
 */
export function engineIsStale() {
  if (!existsSync(enginePath)) return true;
  const builtAt = statSync(enginePath).mtimeMs;
  for (const folder of ['src', 'include']) {
    const directory = join(engineDirectory, folder);
    for (const name of readdirSync(directory)) {
      if (statSync(join(directory, name)).mtimeMs > builtAt) return true;
    }
  }
  return false;
}

export function ensureEngine(options = {}) {
  if (!engineIsStale()) return enginePath;
  return buildEngine(options);
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  // `npm install` runs this with --optional. A missing compiler then prints
  // instructions but does not fail the install, because everything except the
  // compression itself still works and the server retries the build on start.
  // The server runs it with --if-stale, which does nothing when the binary is
  // newer than every source file.
  const optional = process.argv.includes('--optional');
  try {
    if (process.argv.includes('--if-stale')) {
      ensureEngine();
    } else {
      buildEngine();
    }
  } catch (failure) {
    console.error(failure.message);
    process.exit(optional ? 0 : 1);
  }
}
