// Shared framing for every compressed file this engine produces.
//
// Each codec writes the same 12-byte prologue before its own payload:
//
//     offset 0  : 4-byte magic identifying the codec ("HUF1", "LZW1", "L771")
//     offset 4  : original size in bytes, 64-bit little-endian
//     offset 12 : codec payload
//
// Storing the original size keeps every decoder simple: it knows exactly how
// many bytes to produce and never has to rely on an end-of-stream marker.
#pragma once

#include <array>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace clab {

constexpr size_t kHeaderBytes = 12;

inline void writeHeader(std::vector<uint8_t>& output, const char magic[4], uint64_t originalSize) {
    for (int i = 0; i < 4; ++i) {
        output.push_back(static_cast<uint8_t>(magic[i]));
    }
    for (int i = 0; i < 8; ++i) {
        output.push_back(static_cast<uint8_t>((originalSize >> (8 * i)) & 0xFFu));
    }
}

inline uint64_t readHeader(const std::vector<uint8_t>& input, const char magic[4]) {
    if (input.size() < kHeaderBytes) {
        throw std::runtime_error("compressed stream is too short to contain a header");
    }
    for (int i = 0; i < 4; ++i) {
        if (input[i] != static_cast<uint8_t>(magic[i])) {
            throw std::runtime_error(std::string("compressed stream is not in the ") +
                                     std::string(magic, 4) + " format");
        }
    }
    uint64_t originalSize = 0;
    for (int i = 0; i < 8; ++i) {
        originalSize |= static_cast<uint64_t>(input[4 + i]) << (8 * i);
    }
    return originalSize;
}

}  // namespace clab
