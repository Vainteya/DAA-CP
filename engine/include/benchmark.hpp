// The complexity benchmark: every codec on the same kind of data at doubling
// input sizes, timed, so measured growth can be compared with the theory.
//
// Results stream out as one JSON object per line while the run is going, so
// the dashboard can show progress on a run that takes a while at 10 MB rather
// than waiting for the whole thing.
#pragma once

#include <cstdint>
#include <ostream>
#include <string>
#include <vector>

namespace clab {

struct BenchmarkOptions {
    std::string dataKind = "text";
    size_t maxBytes = 10u * 1024u * 1024u;
    std::vector<std::string> algorithms;
    uint64_t seed = 20261012;
    // Also time Huffman tree construction against alphabet size, which is the
    // part of Huffman coding whose cost is O(k log k).
    bool includeTreeExperiment = true;
};

// Sizes measured: 1 KB, 2 KB, 4 KB ... doubling up to maxBytes, ending at
// maxBytes itself.
std::vector<size_t> benchmarkSizes(size_t maxBytes);

void runBenchmark(const BenchmarkOptions& options, std::ostream& out);

}  // namespace clab
