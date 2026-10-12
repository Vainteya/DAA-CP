// LZ77: replace repeated byte sequences with a reference to an earlier copy.
//
// At each position the encoder looks back over a 32 KB window for the longest
// sequence that matches what comes next. A match of three bytes or more is
// written as a (distance, length) pair; anything shorter is written as a
// literal byte, because a reference would cost more than the bytes it saves.
// That literal-or-match choice with a one-bit flag is the LZSS refinement of
// LZ77, and it is what every practical LZ77 implementation uses — the
// original formulation emitted a (distance, length, next byte) triple even
// when there was no match, which inflates files with little repetition.
//
// Token layout, written as a bit stream:
//
//     1 + 8 bits                 literal byte
//     0 + 15 bits + 8 bits       match: (distance - 1), (length - 3)
//
// So a literal costs 9 bits and a match costs 24 bits but can stand in for up
// to 258 bytes.
//
// Finding matches
// ---------------
// Scanning the whole window at every position would be O(window x n). Instead
// the encoder keeps a hash table over three-byte sequences: head[] gives the
// most recent position with a given three-byte hash and chain[] links back
// through older positions with the same hash. Walking that chain visits only
// plausible candidates, and the walk is cut off after a bounded number of
// steps so that a highly repetitive file cannot make compression quadratic.
// The cut-off can cost a little compression ratio on such files, which is an
// honest trade and the same one zlib makes.

#include "codecs.hpp"

#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <vector>

#include "bit_io.hpp"
#include "container.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'L', '7', '7', '1'};

constexpr size_t kWindowBytes = 32768;  // Distances are stored in 15 bits.
constexpr size_t kMinMatch = 3;
constexpr size_t kMaxMatch = 258;  // Lengths are stored in 8 bits as length - kMinMatch.
constexpr unsigned kDistanceBits = 15;
constexpr unsigned kLengthBits = 8;
constexpr size_t kMaxChainSteps = 128;

constexpr unsigned kHashBits = 15;
constexpr size_t kHashSize = 1u << kHashBits;

inline uint32_t hashAt(const uint8_t* data, size_t position) {
    const uint32_t triple = (static_cast<uint32_t>(data[position]) << 16) |
                            (static_cast<uint32_t>(data[position + 1]) << 8) |
                            static_cast<uint32_t>(data[position + 2]);
    return (triple * 2654435761u) >> (32 - kHashBits);
}

}  // namespace

std::vector<uint8_t> lz77Compress(const std::vector<uint8_t>& input, Lz77Stats* stats) {
    std::vector<uint8_t> output;
    output.reserve(input.size() / 2 + kHeaderBytes);
    writeHeader(output, kMagic, input.size());

    Lz77Stats collected;
    collected.windowBytes = kWindowBytes;
    if (input.empty()) {
        if (stats != nullptr) *stats = collected;
        return output;
    }

    BitWriter writer(output);
    const uint8_t* data = input.data();
    const size_t size = input.size();

    std::vector<int32_t> head(kHashSize, -1);
    std::vector<int32_t> chain(size, -1);

    const auto insertPosition = [&](size_t position) {
        if (position + kMinMatch > size) return;
        const uint32_t bucket = hashAt(data, position);
        chain[position] = head[bucket];
        head[bucket] = static_cast<int32_t>(position);
    };

    uint64_t totalMatchLength = 0;
    size_t position = 0;

    while (position < size) {
        size_t bestLength = 0;
        size_t bestDistance = 0;

        if (position + kMinMatch <= size) {
            const size_t maxLength = std::min(kMaxMatch, size - position);
            const size_t windowStart = position > kWindowBytes ? position - kWindowBytes : 0;
            int32_t candidate = head[hashAt(data, position)];
            size_t steps = 0;

            while (candidate >= 0 && static_cast<size_t>(candidate) >= windowStart &&
                   steps < kMaxChainSteps) {
                ++steps;
                const size_t start = static_cast<size_t>(candidate);
                // Cheap rejection: a candidate can only beat the current best
                // if it also matches at the position one past that best.
                if (bestLength == 0 || data[start + bestLength] == data[position + bestLength]) {
                    size_t length = 0;
                    while (length < maxLength && data[start + length] == data[position + length]) {
                        ++length;
                    }
                    if (length > bestLength) {
                        bestLength = length;
                        bestDistance = position - start;
                        if (bestLength == maxLength) break;
                    }
                }
                candidate = chain[start];
            }
        }

        if (bestLength >= kMinMatch) {
            writer.writeBit(false);
            writer.writeBits(static_cast<uint32_t>(bestDistance - 1), kDistanceBits);
            writer.writeBits(static_cast<uint32_t>(bestLength - kMinMatch), kLengthBits);
            ++collected.matchTokens;
            totalMatchLength += bestLength;
            if (bestLength > collected.longestMatch) collected.longestMatch = bestLength;

            // Every position covered by the match still belongs in the hash
            // chains, otherwise later positions cannot match against it.
            for (size_t covered = position; covered < position + bestLength; ++covered) {
                insertPosition(covered);
            }
            position += bestLength;
        } else {
            writer.writeBit(true);
            writer.writeByte(data[position]);
            ++collected.literalTokens;
            insertPosition(position);
            ++position;
        }
    }

    collected.tokens = collected.matchTokens + collected.literalTokens;
    collected.averageMatchLength =
        collected.matchTokens == 0
            ? 0.0
            : static_cast<double>(totalMatchLength) / static_cast<double>(collected.matchTokens);
    if (stats != nullptr) *stats = collected;
    return output;
}

std::vector<uint8_t> lz77Decompress(const std::vector<uint8_t>& input) {
    const uint64_t originalSize = readHeader(input, kMagic);
    std::vector<uint8_t> output;
    if (originalSize == 0) return output;

    output.reserve(static_cast<size_t>(originalSize));
    BitReader reader(input.data() + kHeaderBytes, input.size() - kHeaderBytes);

    while (output.size() < originalSize) {
        if (reader.readBit()) {
            output.push_back(reader.readByte());
            continue;
        }
        const size_t distance = static_cast<size_t>(reader.readBits(kDistanceBits)) + 1;
        const size_t length = static_cast<size_t>(reader.readBits(kLengthBits)) + kMinMatch;
        if (distance > output.size()) {
            throw std::runtime_error("LZ77 stream points further back than the data decoded so far");
        }
        // Copied one byte at a time on purpose: a match may overlap itself,
        // which is how a long run is encoded as a single short token.
        size_t source = output.size() - distance;
        for (size_t i = 0; i < length && output.size() < originalSize; ++i) {
            output.push_back(output[source + i]);
        }
    }

    return output;
}

std::vector<Lz77Token> lz77ReadTokens(const std::vector<uint8_t>& compressed) {
    const uint64_t originalSize = readHeader(compressed, kMagic);
    std::vector<Lz77Token> tokens;
    if (originalSize == 0) return tokens;

    BitReader reader(compressed.data() + kHeaderBytes, compressed.size() - kHeaderBytes);
    uint64_t covered = 0;
    while (covered < originalSize) {
        Lz77Token token;
        if (reader.readBit()) {
            token.literal = reader.readByte();
            covered += 1;
        } else {
            token.distance = static_cast<uint16_t>(reader.readBits(kDistanceBits) + 1);
            token.length = static_cast<uint16_t>(reader.readBits(kLengthBits) + kMinMatch);
            if (token.distance > covered) {
                throw std::runtime_error(
                    "LZ77 stream points further back than the data decoded so far");
            }
            covered += token.length;
        }
        tokens.push_back(token);
    }
    return tokens;
}

}  // namespace clab
