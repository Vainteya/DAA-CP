// Public interface of the lossless codecs compared by this project: the three
// classic ones, a hybrid that chains two of them, and a block-adaptive codec
// that picks among the other four for each 64 KB block.
//
// Every codec exposes the same shape: compress a byte buffer, decompress a
// byte buffer, and optionally report statistics that are interesting to look
// at in the dashboard (how many Huffman codes were needed, how often the LZW
// dictionary filled up, how many LZ77 tokens were matches rather than
// literals). The statistics are a by-product of compression, never a second
// pass over the data, so collecting them does not distort the timings.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <vector>

#include "predict.hpp"
#include "predictor_model.hpp"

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

struct HybridStats {
    size_t tokens = 0;
    size_t matchTokens = 0;
    size_t literalTokens = 0;
    size_t lz77StageBytes = 0;       // What LZ77 alone produced, before Huffman coding it.
    size_t literalLengthSymbols = 0;  // Distinct literal/length symbols the Huffman stage saw.
    size_t distanceSymbols = 0;       // Distinct distance-bucket symbols.
    double averageTokenBits = 0.0;    // Payload bits per token, against LZ77's fixed 9 or 24.
    size_t headerBytes = 0;           // Container prologue plus both serialised trees.
};

/** What the adaptive codec chose for one block, for the block map on the Results page. */
struct AdaptiveBlock {
    uint8_t method = 0;          // 0 stored, 1 Huffman, 2 LZW, 3 LZ77, 4 LZ77 + Huffman
    size_t originalBytes = 0;
    size_t compressedBytes = 0;  // Payload plus the block's 5 framing bytes.
};

struct AdaptiveStats {
    size_t blockBytes = 0;
    size_t blocks = 0;
    std::array<size_t, 5> blocksByMethod{};  // Indexed by the method numbers above.
    size_t framingBytes = 0;                 // Prologue, block size, and 5 bytes per block.
    std::vector<AdaptiveBlock> blockMap;
};

/** One part of a file as the smart codec cut it, for the part map on the Results page. */
struct SmartPart {
    size_t start = 0;
    size_t originalBytes = 0;
    size_t compressedBytes = 0;  // Payload plus the part's 9 framing bytes.
    uint8_t predicted = 0;       // What the trained tree picked (1 Huffman ... 4 LZ77 + Huffman).
    uint8_t method = 0;          // What was written: the prediction, or 0 when storing was smaller.
    WindowFeatures features;     // The part's four features, which the tree looked at.
};

struct SmartStats {
    size_t windowBytes = 0;
    double splitSavingBytes = 0.0;
    size_t minPartBytes = 0;
    size_t parts = 0;
    size_t compressionsRun = 0;           // One per part: the predicted method only.
    std::array<size_t, 5> partsByMethod{};  // Indexed by the method numbers above.
    size_t framingBytes = 0;              // Prologue plus 9 bytes per part.
    std::vector<SmartPart> partMap;
};

// The smart codec looks at the file in windows of this size when deciding
// where to cut, and starts a new part where giving a window its own byte
// statistics is estimated to save at least the trained number of bytes.
constexpr size_t kSmartWindowBytes = 16 * 1024;
constexpr double kDefaultSplitSavingBytes = kTrainedSplitSavingBytes;
constexpr size_t kDefaultMinPartBytes = kTrainedMinPartBytes;

/** One LZ77 token as it appears in an LZ77 stream: a literal when `length` is 0. */
struct Lz77Token {
    uint16_t distance = 0;
    uint16_t length = 0;
    uint8_t literal = 0;
};

std::vector<uint8_t> huffmanCompress(const std::vector<uint8_t>& input, HuffmanStats* stats = nullptr);
std::vector<uint8_t> huffmanDecompress(const std::vector<uint8_t>& input);

std::vector<uint8_t> lzwCompress(const std::vector<uint8_t>& input, LzwStats* stats = nullptr);
std::vector<uint8_t> lzwDecompress(const std::vector<uint8_t>& input);

std::vector<uint8_t> lz77Compress(const std::vector<uint8_t>& input, Lz77Stats* stats = nullptr);
std::vector<uint8_t> lz77Decompress(const std::vector<uint8_t>& input);

// Reads the tokens back out of a stream lz77Compress wrote, without
// reconstructing the data. The hybrid codec and the visualiser both use it, so
// what they show is exactly what the LZ77 encoder decided, not a re-derivation.
std::vector<Lz77Token> lz77ReadTokens(const std::vector<uint8_t>& compressed);

// LZ77 followed by Huffman coding of its tokens: the idea behind DEFLATE, the
// format inside ZIP, gzip and PNG.
std::vector<uint8_t> hybridCompress(const std::vector<uint8_t>& input, HybridStats* stats = nullptr);
std::vector<uint8_t> hybridDecompress(const std::vector<uint8_t>& input);

// Each 64 KB block compressed with whichever of the four methods makes it
// smallest, or stored as it is when none of them shrinks it.
std::vector<uint8_t> adaptiveCompress(const std::vector<uint8_t>& input, AdaptiveStats* stats = nullptr);
std::vector<uint8_t> adaptiveDecompress(const std::vector<uint8_t>& input);

// Cuts the file where its byte statistics change and compresses each part with
// only the method the trained predictor picks for it; see smart.cpp.
std::vector<uint8_t> smartCompress(const std::vector<uint8_t>& input, SmartStats* stats = nullptr,
                                   double splitSavingBytes = kDefaultSplitSavingBytes,
                                   size_t minPartBytes = kDefaultMinPartBytes);
std::vector<uint8_t> smartDecompress(const std::vector<uint8_t>& input);

// Where the smart codec would cut, and what it would predict for each part,
// without compressing anything.
std::vector<SmartPart> planSmartParts(const std::vector<uint8_t>& input, double splitSavingBytes,
                                      size_t minPartBytes);

/** "stored", "huffman", "lzw", "lz77" or "hybrid", for a block method number. */
const char* adaptiveBlockMethodId(uint8_t method);

}  // namespace clab
