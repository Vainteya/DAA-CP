// Deterministic test data, shared by the benchmark and the sample files.
//
// The benchmark needs the same *kind* of data at every size, so it generates
// one buffer of the largest size and measures its prefixes: a 2 MB input is
// the first 2 MB of the 8 MB one, never a different file. Generating rather
// than tiling a fixed file matters for a compressor benchmark, because a
// tiled file repeats itself exactly at the tile length and hands LZ77 and LZW
// matches that real data of that size would not contain.
//
// Every generator is seeded, so the same seed always produces the same bytes
// on every platform.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace clab {

// "text": English-like prose, words drawn from a fixed vocabulary with a
//         Zipf-like frequency, so byte and word statistics resemble real text.
// "repetitive": a server log built from a handful of line templates.
// "random": uniformly random bytes, which no lossless coder can shrink.
bool isKnownDataKind(const std::string& kind);

std::vector<uint8_t> generateData(const std::string& kind, size_t bytes, uint64_t seed);

}  // namespace clab
