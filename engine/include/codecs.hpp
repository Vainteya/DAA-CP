// Public interface of the three lossless codecs compared by this project.
//
// Every codec exposes the same shape: compress a byte buffer, decompress a
// byte buffer, and optionally report statistics that are interesting to look
// at in the dashboard (how many Huffman codes were needed, how often the LZW
// dictionary filled up, how many LZ77 tokens were matches rather than
// literals). The statistics are a by-product of compression, never a second
// pass over the data, so collecting them does not distort the timings.
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

namespace clab {

struct HuffmanStats {
    size_t distinctSymbols = 0;
    unsigned shortestCodeBits = 0;
    unsigned longestCodeBits = 0;
    double averageCodeBits = 0.0;  // Weighted by symbol frequency.
    size_t headerBytes = 0;        // Container prologue plus the serialised tree.
};

struct LzwStats {
    size_t codesEmitted = 0;
    size_t dictionaryEntries = 0;  // Entries present when the last code was written.
    unsigned widestCodeBits = 0;
    size_t dictionaryResets = 0;
};

struct Lz77Stats {
    size_t tokens = 0;
    size_t matchTokens = 0;
    size_t literalTokens = 0;
    double averageMatchLength = 0.0;
    size_t longestMatch = 0;
    size_t windowBytes = 0;
};

std::vector<uint8_t> huffmanCompress(const std::vector<uint8_t>& input, HuffmanStats* stats = nullptr);
std::vector<uint8_t> huffmanDecompress(const std::vector<uint8_t>& input);

std::vector<uint8_t> lzwCompress(const std::vector<uint8_t>& input, LzwStats* stats = nullptr);
std::vector<uint8_t> lzwDecompress(const std::vector<uint8_t>& input);

std::vector<uint8_t> lz77Compress(const std::vector<uint8_t>& input, Lz77Stats* stats = nullptr);
std::vector<uint8_t> lz77Decompress(const std::vector<uint8_t>& input);

}  // namespace clab
