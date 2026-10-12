# Implementation notes

What the C++ engine actually does, the file format each codec writes, and the decisions that
would otherwise be invisible in the measurements. The "How it works" page in the application
covers the algorithms themselves; this document covers this particular implementation of them.

Source: `engine/src/`, with the shared bit reader and writer in `engine/include/bit_io.hpp`.

---

## Shared framing

Every compressed file starts with the same 12-byte prologue:

```
offset 0   4 bytes   magic: "HUF1", "LZW1", "L771" or "HYB1"
offset 4   8 bytes   original size, 64-bit little-endian
offset 12  ...       codec payload
```

Storing the original length keeps all four decoders simple: each one knows exactly how many
bytes to produce and never needs an end-of-stream marker or a padding convention. It also means
a 12-byte floor on output size, which is why compressing a one-byte file produces 14 or 15
bytes. On anything larger than a few hundred bytes it is noise.

Bits are written most-significant-first within each byte.

---

## Huffman coding

**Format**

```
prologue
tree, as a pre-order bit walk     0 = internal node, then its two children
                                  1 = leaf, followed by 8 bits of symbol
padding to the next byte boundary
codes, one per input byte
```

**The tree is serialised, not a canonical code table.** The usual alternative is to store a code
length per symbol and have both sides derive canonical codes from them. That is more compact,
but assigning canonical codes means doing arithmetic on code *values*, and with 256 symbols a
pathological frequency distribution can produce a code up to 255 bits long, which overflows any
fixed-width integer. Walking a serialised tree has no such failure mode. The cost is about 10
bits per distinct byte value — at most around 320 bytes, and `headerBytes` in the API response
reports what it actually came to.

**Determinism.** The priority queue breaks weight ties on insertion index, so the same input
always produces byte-identical output, on any platform and in any run. Without that, two
equally frequent symbols could swap places and change the file.

**Edge cases.** An empty file is the prologue alone. A file containing one repeated byte has a
single-leaf tree and *no payload bits at all*: the tree says which byte and the stored length
says how many. The decoder checks for that case explicitly, because a single-leaf tree would
otherwise consume zero bits per symbol and never terminate.

---

## LZW

**Format**

```
prologue
variable-width codes, 9 to 16 bits
```

Code 256 is reserved to mean "clear the dictionary". Real entries start at 257.

**Code width is the delicate part.** Codes start at 9 bits and widen as the dictionary grows.
Both sides must agree on the width of every single code, and the decoder's dictionary always
lags the encoder's by one entry — it only learns an entry after reading the code that follows
it. Deriving the width from its own dictionary size would therefore put the decoder one step
behind at every power-of-two boundary and desynchronise the stream.

This implementation sidesteps that. The encoder inserts exactly one entry after each code it
emits, so before emitting its k-th code since the last reset its dictionary holds `256 + k`
entries. The decoder does not consult its own dictionary for the width at all: it counts the
codes it has read and uses the same `256 + k`. Both call the same `codeWidthFor()`.

The one place the invariant does not hold is the moment the dictionary fills, when the encoder
emits a code without inserting anything. The clamp at 16 bits absorbs it: the decoder's count
has run one ahead, but both `65536` and `65537` clamp to 16, so the widths still agree for the
clear code that follows.

**Full dictionary resets rather than freezes.** Freezing keeps a dictionary learned from the
start of the file and applies it to the end, which on a large file whose content changes partway
through is worse than starting again. `dictionaryResets` in the API response reports how often
it happened.

**The one-step-ahead case.** When the decoder reads a code it has not defined yet, the encoder
used an entry one step before the decoder could learn it. The string is always the previous
string plus its own first byte. `engine/src/main.cpp` includes a self-test case that triggers
this deliberately.

---

## LZ77

**Format**

```
prologue
tokens:
  1 + 8 bits                 literal byte
  0 + 15 bits + 8 bits       match: (distance - 1), (length - 3)
```

A literal costs 9 bits. A match costs 24 bits and covers 3 to 258 bytes, looking back up to
32,768.

**This is LZSS, which is what "LZ77" means in practice.** The 1977 formulation emits a
(distance, length, next byte) triple at *every* position, including positions with no match,
which inflates data with little repetition badly. The one-bit flag that chooses between a
literal and a match is Bell's 1986 refinement, and every practical LZ77 implementation — zlib,
gzip, PNG — uses it. Measuring the original formulation would not tell you anything about LZ77
as it is actually deployed.

**Match finding is a bounded hash chain.** Scanning the full window at every position would be
O(window x n). Instead `head[]` records the most recent position for each three-byte hash and
`chain[]` links back through older positions with the same hash. The walk stops after 128
candidates.

That cut-off is a deliberate trade. Without it, a file like 2 MB of one repeated byte makes
every position a chain of every previous position and compression becomes quadratic. With it,
compression stays effectively linear at the cost of occasionally missing a longer match. zlib
makes the same trade, and varying this bound is what its compression levels mostly do.

**Memory.** The hash chain is one 4-byte entry per input byte, so peak memory is several times
the file size. That is the reason for the 20 MB upload limit.

**Overlapping matches.** The decoder copies one byte at a time rather than with a block move,
because a match may overlap itself: a 5,000-byte run of the same value is encoded as a short
literal followed by matches with distance 1, and copying byte by byte is what makes that work.

---

## LZ77 + Huffman

`engine/src/hybrid.cpp`. The two-stage design behind DEFLATE.

**Stage 1** is this project's LZ77 encoder, unchanged. Its tokens are read back out of the
stream it wrote (`lz77ReadTokens`), so the hybrid always sees exactly what plain LZ77 produced.

**Stage 2** Huffman-codes those tokens over two alphabets, each with its own tree:

```
literal/length  512 symbols: 0-255 literal bytes, 256 + (length - 3) for a match of length 3-258
distance        30 bucket symbols: 1-4 have one each; every power-of-two range beyond is split
                in two, and the offset inside the bucket follows as raw extra bits
```

**Format** after the 12-byte prologue: one bit saying whether a distance tree follows (a file with
no matches has none), the literal/length tree pre-order (`0` internal, `1` + 9-bit symbol leaf),
the distance tree (`1` + 5-bit symbol leaf), padding to a byte, then the tokens. A tree with one
symbol gives that symbol an empty code, so it costs no bits per token.

**Differences from DEFLATE.** The trees are stored directly rather than as canonical code
lengths, and the whole file is one block. Both cost a little ratio and keep the format easy to
follow. Codes are limited to 57 bits, far beyond what any accepted input can need.

**Where it loses.** The two stored trees cost a few hundred bytes, so on very short files plain
LZ77 or Huffman can beat it; and it inherits LZ77's 32 KB window, so LZW, whose dictionary keeps
growing, can beat it on long, regular text. The application shows these cases as they are.

---

## The `.clab` archive

`engine/include/archive.hpp`. What the download buttons produce:

```
offset    size  field
0         4     magic "CLAB"
4         1     format version, 1
5         1     length L of the method id
6         L     method id: "huffman", "lzw", "lz77" or "hybrid"
6+L       2     length N of the original file name, little-endian
8+L       N     original file name, UTF-8 (at most 1024 bytes)
8+L+N     4     CRC-32 of the original, little-endian
12+L+N    8     payload length, little-endian
20+L+N    ...   the codec's own output, prologue included
```

Restoring checks the method against the payload's own magic, checks the payload's declared
original size against a limit **before** decoding (a tampered size could otherwise make a
decoder produce terabytes), decodes, and then checks the CRC-32. A restore therefore either
reproduces the original exactly or fails with a reason.

---

## Complexity benchmark

`engine/src/benchmark.cpp` measures; `server/src/lib/complexity.ts` analyses.

**Inputs.** One buffer of generated data (English-like text, log lines or random bytes, from a
fixed seed) of the maximum size; every size is a prefix of it, so only n changes. Sizes double
from 1 KB; a power of two within 1.5x of the maximum is replaced by the maximum, so a 10 MB run
measures 1 KB ... 4 MB and 10 MB.

**Timing.** For each method and size: one untimed pass compresses, decompresses and checks the
round trip, and its duration calibrates how many passes make a trial last at least 20 ms. Then
three to five trials are timed (fewer once a point has used 600 ms) and the median of the
per-pass time is reported, with the minimum and maximum. The median ignores a trial slowed by
something else on the machine.

**Tree experiment.** `huffmanBuildTreeOnly` builds the tree from k pseudo-random counts for k
from 2 to 256, isolating the O(k log k) part that is invisible in whole-file timings.

**Analysis.** Fits use sizes from 64 KB up, where fixed per-call costs no longer dominate. The
log-log slope gives a model-free exponent. Each model time = a f(n) + b is fitted by least squares
weighted by 1/time², i.e. on relative error, so small and large sizes count equally; a negative
intercept is refitted through the origin. A best fit is only called decisive if its error is at
most 0.8x the runner-up's and at least a percentage point lower. Because n and n log n are hard
to separate by fit error over this range, the classification also looks at time per byte: flat
is linear, and n log n would raise it by log2(n_max) / log2(n_min).

---

## Visualizer traces

`engine/src/trace.cpp`. Runs the real algorithm on a short input (the API allows 200 bytes) and
records every step. It then rebuilds the compressed stream from the recorded steps alone and
compares it byte for byte with the encoder's own output (`engineMatch`), and decodes it
(`roundTrip`). The self-test runs this check on a set of inputs, so a visualizer that drifted
from the engine would fail the build.

---

## Measurement

`engine/src/analysis.cpp`.

**Timing.** A monotonic clock wraps the real compression and decompression calls. A warm-up pass
runs first, both to produce the output being measured and to avoid timing a cold cache. Then the
work is repeated until at least 40 ms have accumulated or 50 repetitions have run, and the
average of one pass is reported along with the repetition count.

Without the repetition, a 10 KB file compresses in tens of microseconds, which is close enough
to the clock's resolution that a single measurement is mostly noise. Large files reach the
budget on the first pass and are measured exactly once; `compressRuns` says which happened.

**Verification.** Every measurement decompresses the output and compares it with the input byte
for byte. `lossless` in the API response is the result of that comparison, not an assumption.
The ranking never recommends an algorithm whose verification failed.

**Statistics are a by-product.** The counters each codec reports are accumulated during the
compression pass that was going to happen anyway, never in a second pass, so collecting them
does not distort the timings. The timed repetitions pass `nullptr` for the statistics pointer,
so the timed path does not even do the accumulation.

**File profile.** Shannon entropy over the byte histogram, and the byte count that entropy
implies. The entropy floor is the smallest size any order-0 coder could reach. Huffman gets
close to it. The dictionary coders routinely beat it, which is not a contradiction: entropy over
single byte values is blind to repeated *sequences*, and that is exactly what they exploit.
