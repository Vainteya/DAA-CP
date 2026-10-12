# API reference

The dashboard talks to the server over these endpoints. They are also usable directly, which is
the quickest way to check a number the dashboard shows.

Base URL in development is `http://localhost:4000`. The dashboard calls them with relative
paths, so nothing is configured on either side.

---

## `GET /api/health`

Whether the engine is built and what limits apply. The upload page uses it to warn before a file
is chosen rather than after.

```json
{
  "status": "ok",
  "engineBuilt": true,
  "engineVersion": "1.1.0",
  "requiredEngineVersion": "1.1.0",
  "maxUploadBytes": 20971520,
  "maxRestoreBytes": 67108864,
  "maxTraceBytes": 200,
  "algorithms": ["huffman", "lzw", "lz77", "hybrid"],
  "rankingWeights": { "ratio": 0.7, "speed": 0.3 }
}
```

`status` is `engine-outdated` when the binary predates the server (restarting the server rebuilds
it), and `engine-not-built` when the C++ binary is missing. Uploads will fail with `503`
until `npm run build:engine` has been run.

---

## `POST /api/compress`

Compresses an uploaded file with all four methods and saves the run.

Request: `multipart/form-data` with one field, `file`.

```bash
curl -X POST -F "file=@notes.txt" http://localhost:4000/api/compress
```

Response: `201` with the complete run (see [Run object](#run-object)).

| Status | When |
|---|---|
| `400` | No file, or an empty file |
| `413` | Larger than `maxUploadBytes` |
| `503` | The engine has not been built |
| `500` | The engine failed or returned something unreadable |

Error responses carry a `error` field written for a reader, not a log:

```json
{ "error": "That file is empty, so there is nothing to compress. Try a file with content in it." }
```

The uploaded file is deleted as soon as it has been measured, before the response is sent. Only
the measurements are stored.

---

## `GET /api/runs`

Every saved run, newest first.

```json
{ "runs": [ /* Run objects */ ] }
```

## `GET /api/runs/:id`

One run, or `404` if it is not in the history.

## `DELETE /api/runs/:id`

Removes one run. `204` on success, `404` if there was nothing to remove.

## `DELETE /api/runs`

Clears the history.

```json
{ "removedCount": 12 }
```

---

## Run object

```jsonc
{
  "id": "6f1c...",                     // uuid
  "createdAt": "2026-10-05T12:00:00Z",
  "fileName": "notes.txt",
  "fileType": "text/plain",
  "engineVersion": "1.0.0",

  "file": {
    "bytes": 160042,
    "distinctByteValues": 65,          // of the 256 possible
    "shannonEntropyBitsPerByte": 4.656,
    "entropyFloorBytes": 93145,        // smallest any per-byte code could reach
    "histogram": [0, 0, 0, /* ...256 counts, indexed by byte value... */]
  },

  "algorithms": [
    {
      "id": "huffman",                 // "huffman" | "lzw" | "lz77"
      "name": "Huffman coding",
      "originalBytes": 160042,
      "compressedBytes": 93693,
      "compressionRatio": 1.708,       // original / compressed; above 1 means smaller
      "spaceSavingPercent": 41.5,      // negative when the file grew
      "compressMs": 5.661,
      "decompressMs": 2.104,
      "compressThroughputMBps": 26.9,
      "decompressThroughputMBps": 72.5,
      "lossless": true,                // decompressed output matched the input exactly
      "compressRuns": 8,               // timed repetitions averaged
      "decompressRuns": 19,
      "details": { /* codec-specific, see below */ }
    }
    // ... one per algorithm
  ],

  "verdict": {
    "bestByRatio": "huffman",
    "bestBySpeed": "huffman",
    "recommended": "huffman",
    "weights": { "ratio": 0.7, "speed": 0.3 },
    "scores": [
      { "id": "huffman", "ratioScore": 1, "speedScore": 1, "overallScore": 1 }
      // ... one per algorithm
    ],
    "summary": "Huffman coding wins on both counts for this file: 1.71x smaller and ..."
  }
}
```

An algorithm that threw carries an `error` string instead of usable numbers, and `lossless` is
`false`. Such a result is never recommended.

### `details`, by algorithm

| Algorithm | Fields |
|---|---|
| `huffman` | `distinctSymbols`, `shortestCodeBits`, `longestCodeBits`, `averageCodeBits`, `headerBytes` |
| `lzw` | `codesEmitted`, `dictionaryEntries`, `widestCodeBits`, `dictionaryResets` |
| `lz77` | `tokens`, `matchTokens`, `literalTokens`, `averageMatchLength`, `longestMatch`, `windowBytes` |
| `hybrid` | `tokens`, `matchTokens`, `literalTokens`, `lz77StageBytes` (what plain LZ77 produced), `literalLengthSymbols`, `distanceSymbols`, `averageTokenBits`, `headerBytes` (the two stored trees) |

---

## How `verdict` is decided

Only results that round-tripped exactly are considered. Among those:

- `bestByRatio` is the highest `compressionRatio`.
- `bestBySpeed` is the highest `compressThroughputMBps`.
- `recommended` maximises `0.7 x ratioScore + 0.3 x speedScore`.

Each score is the algorithm's value **as a fraction of the best value** among the candidates, so
the leader scores 1 and an algorithm reaching four fifths of the best ratio scores 0.8.

Scoring against the best, rather than stretching the worst-to-best range onto 0-1, is deliberate.
Range-stretching would turn three nearly identical ratios into scores of 0, 0.5 and 1, letting a
half-percent difference in ratio outvote an algorithm that was twenty times faster. Measuring
against the best keeps a small difference small. `server/test/ranking.test.mjs` pins this
behaviour.

If no algorithm round-tripped, all three are ranked anyway so the dashboard still shows
something, and `summary` says the results cannot be trusted.

---

## Sample files

### `GET /api/samples`

The four built-in samples: `{ "samples": [{ id, name, fileName, description, expectation, approximateBytes, freshEachTime }] }`.
`id` is `text`, `repetitive`, `random` or `compressed`.

### `POST /api/samples/:id/compress`

Generates the sample and measures it exactly as `POST /api/compress` measures an upload. Returns
`201` with a run whose `source` is `{ "kind": "sample", "sampleId": "...", "seed": 123 }`. The
random sample gets a new seed every time; the others always have the same bytes.

### `GET /api/samples/:id/file?seed=`

The sample's bytes. With the `seed` from a run's `source`, these are exactly the bytes that run
measured.

---

## Compressed files

A `.clab` file is one method's compressed output plus a header naming the method, the original
file name and a CRC-32 of the original; see `docs/ALGORITHMS.md`. Responses that carry one, or
restore one, describe it in headers:

| Header | Meaning |
|---|---|
| `X-Clab-Method` | `huffman`, `lzw`, `lz77` or `hybrid` |
| `X-Clab-Original-Bytes` | Size of the original |
| `X-Clab-Archive-Bytes` | Size of the `.clab` file |
| `X-Clab-Crc32` | CRC-32 of the original, as 8 hex digits |
| `X-Clab-Verified` | Restore only: `true` once the restored bytes matched the CRC-32 |
| `X-Clab-Original-Name` | Restore only: the stored file name, URI-encoded |

### `POST /api/archive`

`multipart/form-data` with `file` and `method`. Returns the `.clab` file as a download. Empty files
are accepted.

### `POST /api/runs/:id/archive?method=`

The same for a sample run, whose bytes the server can regenerate. Uploads are not kept, so for an
upload run this is `409` and the dashboard sends the file to `POST /api/archive` instead.

### `POST /api/restore`

`multipart/form-data` with `file`, a `.clab` file. Returns the original bytes, with the original
name in `Content-Disposition`. A file that is not a `.clab` archive, is damaged, fails its CRC-32
or would restore to more than `MAX_RESTORE_BYTES` is refused with `422` and the reason:

```json
{ "error": "That file could not be restored. The restored bytes do not match the checksum stored in the file, so it is corrupt." }
```

---

## Complexity benchmark

A benchmark runs as a background job, because a full run takes far longer than a request should.
Only one runs at a time.

### `POST /api/benchmarks`

`{ "dataKind": "text" | "repetitive" | "random", "maxBytes": 10485760, "algorithms": [...] }`.
`maxBytes` is 16 KB to 10 MB; `algorithms` defaults to all four. Returns `202` with the job, or
`409` with `runningId` if another benchmark is running.

### `GET /api/benchmarks/jobs/:id`

The job: `status` (`running`, `finished`, `failed`, `cancelled`), `completedSteps` of
`totalSteps`, the `points` measured so far and, once finished, `result`, the saved benchmark.

### `GET /api/benchmarks/jobs/current`

`{ "job": ... }`, the running job or `null`.

### `DELETE /api/benchmarks/jobs/:id`

Cancels a running job. `204`.

### `GET /api/benchmarks`, `GET /api/benchmarks/:id`, `DELETE /api/benchmarks/:id`

Saved results, newest first (the last 20 are kept), one result, or remove one.

### Benchmark object

| Field | Meaning |
|---|---|
| `sizes` | Input sizes measured, doubling from 1 KB, with the last step going to the maximum |
| `points[]` | Per method and size: `bytes`, `compressedBytes`, `lossless`, and `compress` / `decompress` timings, each `{ medianUs, minUs, maxUs, trials, passesPerTrial }` in microseconds |
| `treePoints[]` | Huffman tree construction alone: `symbols` (k), `nodes`, `build` timing |
| `analysis[]` | Per method and direction: `theory`, `exponent` (log-log slope over the fitted range), `fits` (O(n), O(n log n), O(n²): `slope`, `intercept`, `rSquared`, `relativeError`), `bestModel`, `decisiveFit`, `classification`, `nanosecondsPerByte`, `perByteGrowth`, `nLogNPerByteGrowth`, `interpretation` |
| `treeAnalysis` | The same for the tree build against k |

---

## `POST /api/trace`

`{ "algorithm": "huffman" | "lzw" | "lz77", "text": "ABRACADABRA" }`, at most 200 bytes of UTF-8.
Returns every step the engine took, plus `engineMatch` (the compressed stream rebuilt from the
steps equals the encoder's own output, byte for byte) and `roundTrip` (decoding it gave the input
back).

- Huffman: `frequencies`, `merges[]` (the queue before each merge and the two nodes taken),
  `nodes[]`, `root`, `codes[]`, `treeBits`, `payloadBits`.
- LZW: `steps[]`, each with `action` (`start`, `extend`, `emit`, `finish`), the current match, and
  for an emit the code written, its width and the dictionary entry added.
- LZ77: `tokens[]`, each a literal or a match with its bit cost, plus `longestAvailable`: the
  longest match a brute-force search of the window finds at that position.
