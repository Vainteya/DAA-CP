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
  "engineVersion": "1.0.0",
  "maxUploadBytes": 20971520,
  "algorithms": ["huffman", "lzw", "lz77"],
  "rankingWeights": { "ratio": 0.7, "speed": 0.3 }
}
```

`status` is `engine-not-built` when the C++ binary is missing. Uploads will fail with `503`
until `npm run build:engine` has been run.

---

## `POST /api/compress`

Compresses an uploaded file with all three algorithms and saves the run.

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
