// Block-adaptive compression: a different method for each part of the file.
//
// The other four codecs each apply one method to the whole file, so a file
// that is part text and part already-compressed image gets the same treatment
// throughout. This codec cuts the input into fixed 64 KB blocks, compresses
// every block with each of the four methods, and keeps whichever output is
// smallest. A block that no method can shrink is stored as it is, so an
// incompressible region costs a few bytes of framing instead of the 1-40%
// expansion the other codecs add to it.
//
// The choice is made by really compressing each block four times, not by
// guessing, which makes this the slowest codec here by design: the point is
// to measure how much a per-block choice can gain, and what it costs.
//
// Each block is compressed on its own, so matches cannot reach back into the
// previous block. That is a real loss on files that are the same kind of data
// throughout, and the measured results show it.
//
// Format:
//
//     prologue ("ADP1" + original size)
//     4 bytes   block size in bytes, little-endian
//     per block, in order:
//       1 byte  method: 0 stored, 1 Huffman, 2 LZW, 3 LZ77, 4 LZ77 + Huffman
//       4 bytes length of the block's payload, little-endian
//       payload: the raw bytes when stored, else that codec's complete stream
//
// The number of blocks follows from the original size and the block size, and
// each codec stream carries its own size and magic, so every block is checked
// as it is decoded.

#include "codecs.hpp"

#include <algorithm>
#include <cstddef>
#include <stdexcept>
#include <string>

#include "container.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'A', 'D', 'P', '1'};
constexpr size_t kBlockBytes = 64 * 1024;
constexpr size_t kBlockFramingBytes = 5;

enum BlockMethod : uint8_t { kStored = 0, kHuffman = 1, kLzw = 2, kLz77 = 3, kHybrid = 4 };

std::vector<uint8_t> compressBlock(uint8_t method, const std::vector<uint8_t>& block) {
    switch (method) {
        case kHuffman: return huffmanCompress(block);
        case kLzw: return lzwCompress(block);
        case kLz77: return lz77Compress(block);
        case kHybrid: return hybridCompress(block);
        default: return block;
    }
}

std::vector<uint8_t> decompressBlock(uint8_t method, const std::vector<uint8_t>& payload) {
    switch (method) {
        case kStored: return payload;
        case kHuffman: return huffmanDecompress(payload);
        case kLzw: return lzwDecompress(payload);
        case kLz77: return lz77Decompress(payload);
        case kHybrid: return hybridDecompress(payload);
        default: throw std::runtime_error("adaptive stream names an unknown block method");
    }
}

void writeLittleEndian(std::vector<uint8_t>& output, uint64_t value, int bytes) {
    for (int i = 0; i < bytes; ++i) {
        output.push_back(static_cast<uint8_t>((value >> (8 * i)) & 0xFFu));
    }
}

uint64_t readLittleEndian(const std::vector<uint8_t>& input, size_t& offset, int bytes) {
    if (offset + static_cast<size_t>(bytes) > input.size()) {
        throw std::runtime_error("adaptive stream ends in the middle of a block header");
    }
    uint64_t value = 0;
    for (int i = 0; i < bytes; ++i) {
        value |= static_cast<uint64_t>(input[offset + static_cast<size_t>(i)]) << (8 * i);
    }
    offset += static_cast<size_t>(bytes);
    return value;
}

}  // namespace

const char* adaptiveBlockMethodId(uint8_t method) {
    switch (method) {
        case kStored: return "stored";
        case kHuffman: return "huffman";
        case kLzw: return "lzw";
        case kLz77: return "lz77";
        case kHybrid: return "hybrid";
        default: return "unknown";
    }
}

std::vector<uint8_t> adaptiveCompress(const std::vector<uint8_t>& input, AdaptiveStats* stats) {
    std::vector<uint8_t> output;
    writeHeader(output, kMagic, input.size());
    writeLittleEndian(output, kBlockBytes, 4);

    if (stats != nullptr) {
        *stats = AdaptiveStats{};
        stats->blockBytes = kBlockBytes;
    }

    for (size_t start = 0; start < input.size(); start += kBlockBytes) {
        const size_t length = std::min(kBlockBytes, input.size() - start);
        const std::vector<uint8_t> block(input.begin() + static_cast<std::ptrdiff_t>(start),
                                         input.begin() + static_cast<std::ptrdiff_t>(start + length));

        // Stored is the baseline every method has to beat. Ties go to the
        // earlier method, so the choice is the same on every run.
        uint8_t bestMethod = kStored;
        std::vector<uint8_t> best = block;
        for (uint8_t method : {kHuffman, kLzw, kLz77, kHybrid}) {
            std::vector<uint8_t> candidate = compressBlock(method, block);
            if (candidate.size() < best.size()) {
                best = std::move(candidate);
                bestMethod = method;
            }
        }

        output.push_back(bestMethod);
        writeLittleEndian(output, best.size(), 4);
        output.insert(output.end(), best.begin(), best.end());

        if (stats != nullptr) {
            ++stats->blocks;
            ++stats->blocksByMethod[bestMethod];
            stats->blockMap.push_back({bestMethod, length, best.size() + kBlockFramingBytes});
        }
    }

    if (stats != nullptr) {
        stats->framingBytes = kHeaderBytes + 4 + stats->blocks * kBlockFramingBytes;
    }
    return output;
}

std::vector<uint8_t> adaptiveDecompress(const std::vector<uint8_t>& input) {
    const uint64_t originalSize = readHeader(input, kMagic);
    size_t offset = kHeaderBytes;
    const uint64_t blockBytes = readLittleEndian(input, offset, 4);
    if (blockBytes == 0 && originalSize > 0) {
        throw std::runtime_error("adaptive stream declares a block size of zero");
    }

    std::vector<uint8_t> output;
    output.reserve(static_cast<size_t>(originalSize));
    while (output.size() < originalSize) {
        const uint8_t method = static_cast<uint8_t>(readLittleEndian(input, offset, 1));
        const uint64_t payloadBytes = readLittleEndian(input, offset, 4);
        if (offset + payloadBytes > input.size()) {
            throw std::runtime_error("adaptive stream ends in the middle of a block");
        }
        const std::vector<uint8_t> payload(input.begin() + static_cast<std::ptrdiff_t>(offset),
                                           input.begin() + static_cast<std::ptrdiff_t>(offset + payloadBytes));
        offset += static_cast<size_t>(payloadBytes);

        const std::vector<uint8_t> block = decompressBlock(method, payload);
        const uint64_t expected = std::min<uint64_t>(blockBytes, originalSize - output.size());
        if (block.size() != expected) {
            throw std::runtime_error("an adaptive block decoded to " + std::to_string(block.size()) +
                                     " bytes instead of " + std::to_string(expected));
        }
        output.insert(output.end(), block.begin(), block.end());
    }
    if (offset != input.size()) {
        throw std::runtime_error("adaptive stream has extra bytes after its last block");
    }
    return output;
}

}  // namespace clab
