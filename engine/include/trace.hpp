// Step-by-step traces of each algorithm on a short input, for the visualiser.
//
// A trace records every decision the algorithm makes. To prove the trace is
// the real algorithm and not an illustration of it, each one also rebuilds
// the complete compressed stream from the steps it recorded and compares it,
// byte for byte, with what the engine's own encoder produced for the same
// input. `engineMatch` in the output is the result of that comparison, and
// `roundTrip` says whether the engine's decoder restored the input.
//
// The LZ77 trace goes further: its tokens are read out of the stream the real
// encoder wrote, so it cannot differ from it.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace clab {

// Longest input a trace accepts. The point is to watch each step, and past a
// few hundred bytes nobody can.
constexpr size_t kMaxTraceBytes = 1024;

// Returns the trace as a JSON object. `algorithm` is "huffman", "lzw" or "lz77".
std::string traceAlgorithm(const std::string& algorithm, const std::vector<uint8_t>& input);

}  // namespace clab
