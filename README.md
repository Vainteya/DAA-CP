# Lossless Compression Lab

**Comparative Design and Analysis of Lossless File Compression Algorithms Using Huffman, LZW and LZ77**

Design and Analysis of Algorithms course project · Vainteya Patole

Upload a file and this application compresses it four times — once with Huffman coding, once
with LZW, once with LZ77, and once with LZ77 followed by Huffman coding (the combination inside
ZIP and gzip) — then reports what each one actually achieved: compressed size, compression ratio,
space saved, time taken, and whether decompressing the output reproduced the original file byte
for byte. It then says which method won for that file, and why.

All of it is implemented from scratch in C++. No compression library is involved,
and no result anywhere in the application is a sample, a placeholder or an estimate: every
number comes from compressing a file you chose.

![The three algorithms compared on one file](docs/images/results-page.png)

---

## What it does

**Real compression, verified.** Each algorithm compresses the uploaded file, then decompresses
its own output and compares the result with the input. A result that does not round-trip
exactly is reported as failed rather than counted, so a ratio on screen is always a ratio that
was actually achieved losslessly.

**Measured timings.** Compression and decompression are timed with a monotonic clock around the
real calls. Files small enough to finish in microseconds are repeated until the measurement is
meaningful, and the number of repetitions averaged is shown next to each timing.

**An explained verdict.** After each run the application names the best algorithm for that file.
Compression ratio and speed are each scored as a fraction of the best of the four and combined,
weighting ratio 70% and speed 30%. The weights and the per-algorithm scores are shown on the
Results page, so the recommendation can be checked rather than taken on trust.

**LZ77 + Huffman.** A fourth method runs this project's LZ77 encoder and then Huffman-codes its
output, with separate trees for literals and match lengths and for match distances, as DEFLATE
does. It goes everywhere the other three go, and its results are shown as they are: it usually
wins on text and logs, and it loses on very short files and on data with nothing to remove.

**One-click samples.** Four built-in files, one per kind of data that behaves differently:
ordinary text, highly repetitive data, random data and already-compressed (gzip) data. Each is
generated on the server and run through the engine every time it is chosen; the random one gets
new bytes every time.

**Download and restore.** Any result can be downloaded as a compressed `.clab` file, which
records the method, the original name and a CRC-32 of the original. The Restore page turns it
back into the original, verifies the checksum, and can compare the result byte for byte with
the original file.

**Export.** Results, the history and benchmarks export as CSV, and a single result or a
benchmark exports as a PDF report with tables and charts.

**Complexity benchmark.** Runs every method at sizes doubling from 1 KB to 10 MB, times each one
properly, fits O(n), O(n log n) and O(n²) to the measurements, and explains how closely they
follow the theory. A separate experiment times the Huffman tree build against the number of
distinct symbols, to show its O(k log k).

**Step-by-step visualizer.** Type a short string and step through the Huffman tree being built,
the LZW dictionary growing, or LZ77 finding its matches, with an explanation of each step. The
steps are recorded by the engine as it runs, and checked by rebuilding its exact output from them.

**Nine pages.**

| Page | What is on it |
|---|---|
| Home | What the project is and how it works |
| Compress | Upload a file, or pick a built-in sample, and run it through every method |
| Results | Every measurement for one file, with charts, the verdict, downloads and exports |
| Restore | Turn a downloaded `.clab` file back into the original, verified |
| Comparison | The methods side by side, plus aggregate charts across every file you have measured |
| Benchmark | Measured running time against theoretical complexity, from 1 KB to 10 MB |
| Visualizer | Each algorithm working through a short string, one step at a time |
| How it works | How each algorithm works, what it is good at, where it fails, and how this project implements it |
| History | Every file measured so far, with the trend across them |

---

## Running it

You need **Node.js 20.11 or newer** and a **C++ compiler**. The algorithms are C++, so they have
to be compiled once; everything else is handled by npm.

```bash
git clone https://github.com/Vainteya/lossless-compression-lab.git
cd lossless-compression-lab
npm install        # installs dependencies and compiles the C++ engine
npm run dev        # starts the API and the dashboard together
```

Then open **http://localhost:5173**.

`npm install` compiles the engine as its last step. If no compiler is found it prints
instructions and carries on rather than failing the install, and the server tries again when it
starts.

### Getting a C++ compiler

| System | How |
|---|---|
| Windows | Install [MSYS2](https://www.msys2.org), run `pacman -S mingw-w64-ucrt-x86_64-gcc` in the MSYS2 UCRT64 terminal, then add `C:\msys64\ucrt64\bin` to your PATH and open a new terminal |
| macOS | `xcode-select --install` |
| Linux | `sudo apt install g++` (or your distribution's equivalent) |

Afterwards, `npm run build:engine` compiles the engine on its own.

If the build fails, the script says why: it prints the compiler's exit code in plain words,
checks whether the same compiler can build a three-line test program (which separates a broken
compiler installation from a problem in this project), and prints the exact command it ran so you
can run it yourself. On Windows, a compiler that fails without printing any error almost always
means another program on PATH (often Git, Anaconda or an older MinGW) is supplying mismatched
GCC DLLs; putting your compiler's `bin` folder first on PATH fixes it.

### Running it as one process

```bash
npm run build      # compiles the engine, the API and the dashboard
npm start          # serves everything from http://localhost:4000
```

In this mode the Express server also serves the built dashboard, so there is only one port.

---

## How it is put together

```
engine/      The algorithms, archive format, benchmark and traces, in C++. Compiles to one binary.
server/      Express API: uploads, samples, downloads, benchmarks, ranking, history.
web/         React dashboard: nine pages, charts, tables, CSV and PDF export.
scripts/     Builds the engine, runs its self-test.
docs/        API reference and algorithm notes.
```

The engine is a **separate process**, not a library bound into Node. That keeps the timings
honest — nothing in the JavaScript event loop can interfere with them — and it means the
algorithms can be exercised from a terminal without starting a server:

```bash
./engine/bin/compression-engine analyze somefile.txt    # measure every method, as JSON
./engine/bin/compression-engine compress hybrid in.txt out.hyb
./engine/bin/compression-engine decompress hybrid out.hyb restored.txt
./engine/bin/compression-engine pack lz77 in.txt in.txt.lz77.clab   # self-contained archive
./engine/bin/compression-engine unpack in.txt.lz77.clab restored.txt
./engine/bin/compression-engine benchmark text 1048576  # timings as JSON lines
./engine/bin/compression-engine trace huffman word.txt  # every step, as JSON
./engine/bin/compression-engine selftest                # round-trip every codec
```

The API server shells out to `analyze`, ranks what comes back, saves the run, and returns it.
Uploaded files are deleted as soon as they have been measured; only the resulting numbers are
stored, in `server/data/history.json`.

See [docs/API.md](docs/API.md) for the endpoints and [docs/ALGORITHMS.md](docs/ALGORITHMS.md)
for the file formats and implementation notes.

---

## Testing

```bash
npm test
```

Two suites run:

- **`npm run test:engine`** round-trips every codec, and the `.clab` archive around it, over nine inputs chosen to hit the awkward
  cases: an empty file, a single byte, one byte value repeated five thousand times, every byte
  value exactly once, a run pattern that triggers LZW's one-step-ahead dictionary case, 400 KB
  of incompressible noise, and 2 MB of mixed runs that fills LZW's dictionary and forces it to
  reset. It also checks that a corrupted archive is refused and that every visualizer trace
  rebuilds the encoder's exact output. A codec that does not reproduce its input exactly fails
  the build.
- **`npm run test:api`** drives the real API over HTTP with real files through the real engine —
  nothing is stubbed. It checks that measurements are internally consistent, that incompressible
  data is reported honestly rather than flattered, that empty and oversized uploads are refused
  with an explanation, that the history survives concurrent uploads, and that the ranking logic
  behaves at its edges. It downloads every sample with every method and restores it byte for
  byte; round-trips empty input, a single character, every byte value, random binary, UTF-8 and
  a repeat at the edge of the LZ77 window through the `.clab` format for all four methods; checks
  that damaged, truncated and tampered archives are refused; checks the visualizer traces against
  the engine; runs a small benchmark end to end; and tests the curve fitting on timings of known
  shape.

---

## What the results actually show

A few findings that come out of running real files through it:

**Huffman tracks the file's entropy almost exactly.** On a 156 KB word list, Huffman's average
code length came out at 4.68 bits per byte against a Shannon entropy of 4.66 — within three
hundredths of a bit of the theoretical floor for any per-byte code. That is the source coding
theorem showing up in a measurement.

**Entropy does not predict compressibility.** A file of sampled sine values measured 7.60 bits
per byte, nearly as unpredictable as random data by that measure, and Huffman managed 1.04x on
it. LZ77 got 15.56x. Order-0 entropy only counts how often each byte value occurs; it is blind
to the fact that the values repeat in a pattern, which is exactly what a dictionary coder
exploits.

**Dictionary coders are not always ahead.** On a list of unrelated words, Huffman won at 1.71x
while LZ77 managed 1.02x — there were no repeated sequences long enough to pay for a 24-bit
reference, so LZ77 wrote almost everything as literals and spent an extra bit on each one.

**Nothing compresses random data.** 150 KB from `/dev/urandom` came out larger under all three:
Huffman by 0.2%, LZ77 by 12.4%, LZW by 39.6%. This is not a shortcoming of the implementations but
the counting argument — there are more files of a given length than there are shorter files to
map them onto, so no lossless scheme can shrink every input. Compressing a JPEG or a ZIP
demonstrates the same thing.

---

## Configuration

The defaults need no configuration. These environment variables change them:

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | Port the API listens on |
| `MAX_UPLOAD_BYTES` | `20971520` (20 MB) | Largest file accepted |
| `MAX_HISTORY` | `200` | Runs kept before the oldest are dropped |
| `DATA_DIR` | `server/data` | Where the history file is written |
| `ENGINE_TIMEOUT_MS` | `120000` | How long one analysis may take |
| `MAX_RESTORE_BYTES` | `67108864` (64 MB) | Largest file a `.clab` restore may produce |

---

## Dependencies

Runtime: Express and multer on the server; React, React Router, Recharts and
[jsPDF](https://github.com/parallax/jsPDF) on the dashboard. jsPDF draws the PDF exports and is
loaded only when someone asks for a PDF. Everything to do with compression is this project's own
C++.

---

## License

MIT. See [LICENSE](LICENSE).
