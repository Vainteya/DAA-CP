// Measurement harness: runs each codec over a buffer and records what it did.
//
// Everything here is measured, never assumed. Sizes come from the actual
// compressed buffers, timings come from a monotonic clock around real calls,
// and `lossless` is the result of decompressing the output and comparing it
// byte for byte with the input. If a codec ever stops round-tripping, the
// dashboard shows it instead of quietly reporting a good ratio.
#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace clab {

struct FileProfile {
    size_t bytes = 0;
    size_t distinctByteValues = 0;
    double shannonEntropyBitsPerByte = 0.0;
    // Smallest size any order-0 coder could reach for this byte distribution.
    // Huffman gets close to it; a dictionary coder can beat it, because it
    // exploits repetition that a per-byte entropy figure cannot see.
    size_t entropyFloorBytes = 0;
    std::array<uint64_t, 256> histogram{};
};

struct AlgorithmMeasurement {
    std::string id;
    std::string name;
    size_t originalBytes = 0;
    size_t compressedBytes = 0;
    double compressionRatio = 0.0;      // original / compressed
    double spaceSavingPercent = 0.0;    // 100 * (1 - compressed / original)
    double compressMs = 0.0;
    double decompressMs = 0.0;
    double compressThroughputMBps = 0.0;
    double decompressThroughputMBps = 0.0;
    bool lossless = false;
    int compressRuns = 0;    // How many timed repetitions were averaged.
    int decompressRuns = 0;
    std::string detailsJson;  // Codec-specific object, already serialised.
    std::string error;        // Empty unless the codec threw.
};

FileProfile profileBuffer(const std::vector<uint8_t>& input);

// Runs one codec end to end. `id` is one of "huffman", "lzw", "lz77", "hybrid".
AlgorithmMeasurement measureAlgorithm(const std::string& id, const std::vector<uint8_t>& input);

const std::vector<std::string>& algorithmIds();

}  // namespace clab
