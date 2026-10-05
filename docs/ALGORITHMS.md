# Implementation notes

What the C++ engine actually does, the file format each codec writes, and the decisions that
would otherwise be invisible in the measurements. The "How it works" page in the application
covers the algorithms themselves; this document covers this particular implementation of them.

Source: `engine/src/`, with the shared bit reader and writer in `engine/include/bit_io.hpp`.

---

## Shared framing

Every compressed file starts with the same 12-byte prologue:

```
offset 0   4 bytes   magic: "HUF1", "LZW1" or "L771"
offset 4   8 bytes   original size, 64-bit little-endian
offset 12  ...       codec payload
```

Storing the original length keeps all three decoders simple: each one knows exactly how many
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
