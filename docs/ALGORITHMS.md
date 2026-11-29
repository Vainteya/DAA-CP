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

Storing the original length keeps every decoder simple: each one knows exactly how many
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

## Adaptive (per block)

`engine/src/adaptive.cpp`. Cuts the input into fixed 64 KB blocks, compresses each block with all
four methods above, and keeps the smallest output. A block that no method shrinks is stored as it
is. Ties go to the earlier method, so the choice is the same on every run.

**Format** after the 12-byte prologue (`ADP1`): the block size as 4 bytes little-endian, then per
block a 1-byte method (`0` stored, `1` Huffman, `2` LZW, `3` LZ77, `4` LZ77 + Huffman), a 4-byte
payload length, and the payload, which is the raw bytes or that codec's complete stream with its
own prologue. The block count follows from the original size and the block size, and every
block's decoded length is checked.

**What it costs.** About the time of all four methods together, since every block really is
compressed four ways. Framing is 16 bytes plus 5 per block, plus each block's own codec prologue.
Each block starts with no history, so LZ77 matches cannot reach into the previous block and LZW
rebuilds its dictionary. On a file that is one kind of data throughout, that makes it tie or lose
slightly against the best single method; on a file whose parts differ, it wins. Both outcomes
are reported as measured.

---

## Best-method prediction

`engine/src/predict.cpp`. Runs before any codec, and its guess is scored by the server against
the measured sizes (`server/src/lib/prediction.ts`).

**Which single method wins.** Four cheap facts about the file, each from one pass: order-0
entropy, the share covered by repeats (one greedy pass of a single-candidate hash search: 4-byte
minimum, 32 KB window, matches up to 258 bytes), the share of printable text and the share of
zero bytes. They go through a small decision tree in `engine/include/predictor_model.hpp`, which
`scripts/train-predictor.mjs` writes.

**How the tree was trained.** The engine measured 1,108 regions of 256 KB from 86 files: the 12
files of the Silesia corpus and 74 everyday files (images, archives, fonts, code, JSON, shared
libraries, WebAssembly). The tree may ask up to three questions. It is built to lose as few bytes
as possible against the best method on each region, not just to be right most often, and every
file counts equally. It is tested with grouped six-fold cross-validation, so every score is for
files the tree never saw. `docs/PREDICTOR_TRAINING.md` is the report.

**What it found.** No question was worth asking: LZ77 + Huffman was the best of the four on
1,102 of the 1,108 regions, and the six exceptions saved too little for any feature to separate
them. So the trained tree always answers LZ77 + Huffman. On unseen whole files it was right on 82
of 86, against 74 of 86 for the hand-written rule it replaced (under 10% repeats means Huffman).
The samples here include random bytes, where Huffman does win among the single methods, so the
prediction is wrong on that sample. That is the honest cost of training on real files.

**Whether adaptive helps.** Predicted yes when any 64 KB block has an order-0 entropy of 7.9 bits
per byte or more (it can be stored for 5 bytes, where every method adds overhead), or when the
block entropies differ by 2 bits per byte or more (the parts want different methods). These
thresholds come from reasoning about the methods and were checked against the built-in samples
while they were written, so their accuracy on the samples flatters them; the History page can
count uploads only.

---

## Smart (cut where the data changes)

`engine/src/smart.cpp`. Answers the two weaknesses of the adaptive codec: it is slow, and its
fixed 64 KB cuts make files that are one kind of data come out larger.

**Where to cut.** The input is read in 16 KB windows. Each window's byte counts are compared with
those of the part built so far:

```
saving = bits(part + window) - bits(part) - bits(window)
bits(counts) = sum over byte values of count * log2(total / count)
```

That is how many bits a byte-frequency code would save by giving the window its own statistics.
A new part starts when the saving is at least 1,024 bytes. A file that is text throughout stays
one part; text, then an image, then text again becomes three.

**Which method.** Each part's four features go through the trained tree, and only that method
runs. If its output is not smaller than the part, the part is stored as it is, at no extra cost.

**Format** after the 12-byte prologue (`SMT1`): per part a 1-byte method (`0` stored, `1` Huffman,
`2` LZW, `3` LZ77, `4` LZ77 + Huffman), the part's original length (4 bytes), its payload length
(4 bytes), and the payload. Every part's decoded length is checked.

**How the setting was chosen.** `scripts/train-predictor.mjs` measured real sizes for 16 pairs of
settings (saving needed 512 to 4,096 bytes, smallest part 0 to 128 KB) on the Silesia corpus
only, picked the smallest total, and then reported the same settings on the 74 everyday files,
which played no part in choosing:

| On | Best single method | Adaptive (64 KB, all four) | Smart |
|---|---|---|---|
| Silesia corpus (tuning) | 100% | 103.3% | 98.5% |
| Everyday files (test) | 100% | 103.2% | 99.1% |

Sizes are totals relative to the best single method on each whole file. Smart ran one
compression per part instead of four per 64 KB block. It is not always better: on 3 of the 74
everyday files it came out more than 1% larger than the best single method, once because a cut
threw away LZ77 history the byte counts could not see, and twice because LZW was the best method
for a table of numbers and the tree picked LZ77 + Huffman.

**The check on the Results page.** After the timed run, every part is also compressed with all
four methods, so the page can show whether each pick was really the best. That check is not part
of the measured time.

---

## Context-model sizes

`contextModelBytes` in `engine/src/analysis.cpp`. The order-0 entropy floor says what any code
that treats each byte on its own could reach. The order-1 and order-2 figures say what an
arithmetic coder could reach if it predicted each byte from the one or two bytes before it, using
the Krichevsky-Trofimov estimator, `(count + 1/2) / (context total + 128)`, and learning as it
goes. The first `order` bytes are counted at 8 bits each.

These are **calculated sizes, not measurements**: no method in this project produces them. They
are reachable, unlike the plain conditional entropy, which assumes the model is known for free
and comes out absurdly low on short files (about 1.4 bits per byte at order 2 on 128 KB of
random bytes, where this figure correctly comes out above 8).

---

## The `.clab` archive

`engine/include/archive.hpp`. What the download buttons produce:

```
offset    size  field
0         4     magic "CLAB"
4         1     format version, 1
5         1     length L of the method id
6         L     method id: "huffman", "lzw", "lz77", "hybrid", "adaptive" or "smart"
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
