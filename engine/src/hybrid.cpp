// LZ77 + Huffman: the two-stage design behind DEFLATE (ZIP, gzip, PNG).
//
// Stage 1 runs this project's LZ77 encoder, unchanged, and reads its tokens
// back out of the stream it wrote. Stage 2 Huffman-codes those tokens instead
// of writing them with LZ77's fixed widths, which is where the gain comes
// from: plain LZ77 spends 9 bits on every literal and 24 on every match, while
// a Huffman code spends fewer bits on the literals and match lengths that
// occur often and more on the rare ones.
//
// Two alphabets, each with its own Huffman tree, as in DEFLATE:
//
//   literal/length  512 symbols: 0-255 are literal bytes, 256 + (length - 3)
//                   is a match of that length (3 to 258)
//   distance        30 bucket symbols. Distances 1-4 have a symbol each;
//                   beyond that each power-of-two range is split into two
//                   buckets, and the offset inside the bucket follows as raw
//                   "extra" bits. Coding a 15-bit distance directly would need
//                   32,768 symbols, far too many to be worth a stored tree.
//
// Format:
//
//     prologue ("HYB1" + original size)
//     1 bit     whether a distance tree follows (no matches means none)
//     literal/length tree, pre-order: 0 = internal node, 1 + 9-bit symbol = leaf
//     distance tree, pre-order:       0 = internal node, 1 + 5-bit symbol = leaf
//     padding to a byte boundary
//     tokens: literal/length code, then for a match its distance code and
//             that bucket's extra bits
//
// A tree with a single symbol needs no bits per token at all, so its code is
// empty and the decoder reads nothing for it; the stored original size is
// what tells it when to stop.
//
// The decoder rebuilds bytes straight from the tokens, which is exactly what
// the LZ77 decoder does with the same tokens, without re-packing them into an
// LZ77 stream first.

#include "codecs.hpp"

#include <queue>
#include <stdexcept>
#include <vector>

#include "bit_io.hpp"
#include "container.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'H', 'Y', 'B', '1'};

constexpr unsigned kLiteralLengthSymbols = 512;
constexpr unsigned kLiteralLengthSymbolBits = 9;
constexpr unsigned kFirstLengthSymbol = 256;
constexpr unsigned kMinMatch = 3;
constexpr unsigned kDistanceSymbols = 30;
constexpr unsigned kDistanceSymbolBits = 5;

// Code lengths are bounded by the token count: a Huffman code needs more than
// 57 bits only when some symbol is outnumbered roughly 2^39 to 1, far beyond
// any input this engine accepts. The bound keeps every code in one uint64_t.
constexpr unsigned kMaxCodeBits = 57;

struct Node {
    uint64_t weight = 0;
    int left = -1;
    int right = -1;
    uint16_t symbol = 0;
    bool isLeaf = false;
};

struct QueueEntry {
    uint64_t weight;
    int index;
};

// Same ordering as the byte-level Huffman coder: weight, then insertion index,
// so identical input always gives an identical tree.
struct CompareEntry {
    bool operator()(const QueueEntry& a, const QueueEntry& b) const {
        if (a.weight != b.weight) return a.weight > b.weight;
        return a.index > b.index;
    }
};

struct Code {
    uint64_t bits = 0;
    unsigned length = 0;
};

/** A Huffman code over an alphabet of up to 512 symbols. */
class HuffmanTable {
public:
    explicit HuffmanTable(unsigned alphabetSize) : codes_(alphabetSize) {}

    void build(const std::vector<uint64_t>& frequencies) {
        nodes_.clear();
        std::priority_queue<QueueEntry, std::vector<QueueEntry>, CompareEntry> queue;
        for (unsigned symbol = 0; symbol < frequencies.size(); ++symbol) {
            if (frequencies[symbol] == 0) continue;
            Node leaf;
            leaf.weight = frequencies[symbol];
            leaf.symbol = static_cast<uint16_t>(symbol);
            leaf.isLeaf = true;
            nodes_.push_back(leaf);
            queue.push({leaf.weight, static_cast<int>(nodes_.size()) - 1});
        }
        if (queue.empty()) {
            root_ = -1;
            return;
        }
        while (queue.size() > 1) {
            const QueueEntry first = queue.top();
            queue.pop();
            const QueueEntry second = queue.top();
            queue.pop();
            Node parent;
            parent.weight = first.weight + second.weight;
            parent.left = first.index;
            parent.right = second.index;
            nodes_.push_back(parent);
            queue.push({parent.weight, static_cast<int>(nodes_.size()) - 1});
        }
        root_ = queue.top().index;
        assignCodes(root_, 0, 0);
    }

    bool empty() const { return root_ < 0; }

    size_t distinctSymbols() const {
        size_t count = 0;
        for (const Node& node : nodes_) {
            if (node.isLeaf) ++count;
        }
        return count;
    }

    void write(BitWriter& writer, unsigned symbol) const {
        const Code& code = codes_[symbol];
        for (unsigned shift = code.length; shift-- > 0;) {
            writer.writeBit(((code.bits >> shift) & 1u) != 0);
        }
    }

    unsigned codeLength(unsigned symbol) const { return codes_[symbol].length; }

    void serialise(BitWriter& writer, unsigned symbolBits) const { serialiseFrom(root_, writer, symbolBits); }

    void deserialise(BitReader& reader, unsigned symbolBits, unsigned alphabetSize) {
        nodes_.clear();
        root_ = deserialiseFrom(reader, symbolBits, alphabetSize, 0);
    }

    unsigned read(BitReader& reader) const {
        int index = root_;
        while (!nodes_[static_cast<size_t>(index)].isLeaf) {
            index = reader.readBit() ? nodes_[static_cast<size_t>(index)].right
                                     : nodes_[static_cast<size_t>(index)].left;
        }
        return nodes_[static_cast<size_t>(index)].symbol;
    }

private:
    void assignCodes(int index, uint64_t bits, unsigned length) {
        const Node& node = nodes_[static_cast<size_t>(index)];
        if (node.isLeaf) {
            // A lone symbol (index == root) keeps the empty code.
            codes_[node.symbol] = Code{bits, length};
            return;
        }
        if (length >= kMaxCodeBits) {
            throw std::runtime_error("Huffman code grew longer than the hybrid format allows");
        }
        assignCodes(node.left, bits << 1, length + 1);
        assignCodes(node.right, (bits << 1) | 1u, length + 1);
    }

    void serialiseFrom(int index, BitWriter& writer, unsigned symbolBits) const {
        const Node& node = nodes_[static_cast<size_t>(index)];
        if (node.isLeaf) {
            writer.writeBit(true);
            writer.writeBits(node.symbol, symbolBits);
            return;
        }
        writer.writeBit(false);
        serialiseFrom(node.left, writer, symbolBits);
        serialiseFrom(node.right, writer, symbolBits);
    }

    int deserialiseFrom(BitReader& reader, unsigned symbolBits, unsigned alphabetSize, int depth) {
        // An alphabet of 512 symbols gives a tree at most 511 levels deep.
        if (depth > static_cast<int>(alphabetSize)) {
            throw std::runtime_error("Huffman tree in the hybrid stream is implausibly deep");
        }
        if (reader.readBit()) {
            Node leaf;
            leaf.symbol = static_cast<uint16_t>(reader.readBits(symbolBits));
            if (leaf.symbol >= alphabetSize) {
                throw std::runtime_error("Huffman tree in the hybrid stream names an unknown symbol");
            }
            leaf.isLeaf = true;
            nodes_.push_back(leaf);
            return static_cast<int>(nodes_.size()) - 1;
        }
        const int left = deserialiseFrom(reader, symbolBits, alphabetSize, depth + 1);
        const int right = deserialiseFrom(reader, symbolBits, alphabetSize, depth + 1);
        Node parent;
        parent.left = left;
        parent.right = right;
        nodes_.push_back(parent);
        return static_cast<int>(nodes_.size()) - 1;
    }

    std::vector<Node> nodes_;
    std::vector<Code> codes_;
    int root_ = -1;
};

struct DistanceBucket {
    unsigned symbol;
    unsigned extraBits;
    uint32_t extraValue;
};

// DEFLATE's distance buckets. With v = distance - 1: values 0-3 are symbols
// 0-3; beyond that, a value whose top bit is bit b falls in symbol 2b or
// 2b + 1 depending on the bit below it, and the remaining b - 1 bits follow.
DistanceBucket bucketFor(uint32_t distance) {
    const uint32_t value = distance - 1;
    if (value < 4) return {value, 0, 0};
    unsigned topBit = 31;
    while (((value >> topBit) & 1u) == 0) --topBit;
    const unsigned extraBits = topBit - 1;
    const uint32_t half = (value >> extraBits) & 1u;
    const uint32_t base = (2u | half) << extraBits;
    return {2 * topBit + half, extraBits, value - base};
}

uint32_t distanceFrom(unsigned symbol, BitReader& reader) {
    if (symbol < 4) return symbol + 1;
    const unsigned topBit = symbol / 2;
    const unsigned extraBits = topBit - 1;
    const uint32_t base = (2u | (symbol & 1u)) << extraBits;
    return base + reader.readBits(extraBits) + 1;
}

unsigned literalLengthSymbol(const Lz77Token& token) {
    return token.length == 0 ? token.literal : kFirstLengthSymbol + (token.length - kMinMatch);
}

}  // namespace

std::vector<uint8_t> hybridCompress(const std::vector<uint8_t>& input, HybridStats* stats) {
    std::vector<uint8_t> output;
    writeHeader(output, kMagic, input.size());

    HybridStats collected;
    if (input.empty()) {
        collected.lz77StageBytes = lz77Compress(input).size();
        collected.headerBytes = output.size();
        if (stats != nullptr) *stats = collected;
        return output;
    }

    // Stage 1: the real LZ77 encoder, and the tokens it actually chose.
    const std::vector<uint8_t> lz77Stream = lz77Compress(input);
    const std::vector<Lz77Token> tokens = lz77ReadTokens(lz77Stream);

    // Stage 2: count both alphabets, build a Huffman code for each.
    std::vector<uint64_t> literalLengthCounts(kLiteralLengthSymbols, 0);
    std::vector<uint64_t> distanceCounts(kDistanceSymbols, 0);
    for (const Lz77Token& token : tokens) {
        ++literalLengthCounts[literalLengthSymbol(token)];
        if (token.length != 0) ++distanceCounts[bucketFor(token.distance).symbol];
    }

    HuffmanTable literalLengths(kLiteralLengthSymbols);
    HuffmanTable distances(kDistanceSymbols);
    literalLengths.build(literalLengthCounts);
    distances.build(distanceCounts);

    output.reserve(lz77Stream.size() + 128);
    BitWriter writer(output);
    writer.writeBit(!distances.empty());
    literalLengths.serialise(writer, kLiteralLengthSymbolBits);
    if (!distances.empty()) distances.serialise(writer, kDistanceSymbolBits);
    writer.alignToByte();
    const size_t headerBytes = output.size();

    uint64_t payloadBits = 0;
    for (const Lz77Token& token : tokens) {
        const unsigned symbol = literalLengthSymbol(token);
        literalLengths.write(writer, symbol);
        payloadBits += literalLengths.codeLength(symbol);
        if (token.length != 0) {
            const DistanceBucket bucket = bucketFor(token.distance);
            distances.write(writer, bucket.symbol);
            writer.writeBits(bucket.extraValue, bucket.extraBits);
            payloadBits += distances.codeLength(bucket.symbol) + bucket.extraBits;
        }
    }

    if (stats != nullptr) {
        collected.tokens = tokens.size();
        for (const Lz77Token& token : tokens) {
            if (token.length == 0) {
                ++collected.literalTokens;
            } else {
                ++collected.matchTokens;
            }
        }
        collected.lz77StageBytes = lz77Stream.size();
        collected.literalLengthSymbols = literalLengths.distinctSymbols();
        collected.distanceSymbols = distances.empty() ? 0 : distances.distinctSymbols();
        collected.averageTokenBits =
            static_cast<double>(payloadBits) / static_cast<double>(tokens.size());
        collected.headerBytes = headerBytes;
        *stats = collected;
    }
    return output;
}

std::vector<uint8_t> hybridDecompress(const std::vector<uint8_t>& input) {
    const uint64_t originalSize = readHeader(input, kMagic);
    std::vector<uint8_t> output;
    if (originalSize == 0) return output;

    output.reserve(static_cast<size_t>(originalSize));
    BitReader reader(input.data() + kHeaderBytes, input.size() - kHeaderBytes);

    const bool hasDistances = reader.readBit();
    HuffmanTable literalLengths(kLiteralLengthSymbols);
    HuffmanTable distances(kDistanceSymbols);
    literalLengths.deserialise(reader, kLiteralLengthSymbolBits, kLiteralLengthSymbols);
    if (hasDistances) distances.deserialise(reader, kDistanceSymbolBits, kDistanceSymbols);
    reader.alignToByte();

    while (output.size() < originalSize) {
        const unsigned symbol = literalLengths.read(reader);
        if (symbol < kFirstLengthSymbol) {
            output.push_back(static_cast<uint8_t>(symbol));
            continue;
        }
        if (!hasDistances) {
            throw std::runtime_error("hybrid stream has a match but no distance tree");
        }
        const size_t length = symbol - kFirstLengthSymbol + kMinMatch;
        const unsigned distanceSymbol = distances.read(reader);
        if (distanceSymbol >= kDistanceSymbols) {
            throw std::runtime_error("hybrid stream has an unknown distance symbol");
        }
        const size_t distance = distanceFrom(distanceSymbol, reader);
        if (distance > output.size()) {
            throw std::runtime_error("hybrid stream points further back than the data decoded so far");
        }
        // Byte by byte for the same reason as LZ77: a match may overlap itself.
        const size_t source = output.size() - distance;
        for (size_t i = 0; i < length && output.size() < originalSize; ++i) {
            output.push_back(output[source + i]);
        }
    }
    return output;
}

}  // namespace clab
