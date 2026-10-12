// Huffman coding: a static, order-0 entropy coder.
//
// Pass 1 counts how often each of the 256 possible byte values occurs. Those
// counts drive a greedy merge of the two least frequent subtrees until one
// tree remains, which is the textbook Huffman construction and provably gives
// the shortest possible prefix code for those symbol frequencies. Pass 2
// replaces each input byte with its code.
//
// The tree is stored in the compressed file so the decoder can rebuild it. It
// is serialised as a pre-order bit walk: a 0 bit introduces an internal node
// (followed by its two children), a 1 bit introduces a leaf (followed by the
// 8 bits of its symbol). That costs about 10 bits per distinct symbol, so at
// most ~320 bytes, and it avoids the arithmetic overflow that canonical code
// tables run into when a pathological frequency distribution pushes a code
// past 64 bits.

#include "codecs.hpp"

#include <array>
#include <queue>
#include <stdexcept>
#include <string>
#include <vector>

#include "bit_io.hpp"
#include "container.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'H', 'U', 'F', '1'};

struct Node {
    uint64_t weight = 0;
    int left = -1;
    int right = -1;
    uint8_t symbol = 0;
    bool isLeaf = false;
};

// Orders the priority queue by weight, breaking ties on insertion index so the
// tree is identical for identical input on every platform and run.
struct QueueEntry {
    uint64_t weight;
    int index;
};

struct CompareEntry {
    bool operator()(const QueueEntry& a, const QueueEntry& b) const {
        if (a.weight != b.weight) return a.weight > b.weight;
        return a.index > b.index;
    }
};

int buildTree(const std::array<uint64_t, 256>& frequencies, std::vector<Node>& nodes) {
    std::priority_queue<QueueEntry, std::vector<QueueEntry>, CompareEntry> queue;
    for (int symbol = 0; symbol < 256; ++symbol) {
        if (frequencies[static_cast<size_t>(symbol)] == 0) continue;
        Node leaf;
        leaf.weight = frequencies[static_cast<size_t>(symbol)];
        leaf.symbol = static_cast<uint8_t>(symbol);
        leaf.isLeaf = true;
        nodes.push_back(leaf);
        queue.push({leaf.weight, static_cast<int>(nodes.size()) - 1});
    }
    if (queue.empty()) return -1;

    while (queue.size() > 1) {
        const QueueEntry first = queue.top();
        queue.pop();
        const QueueEntry second = queue.top();
        queue.pop();

        Node parent;
        parent.weight = first.weight + second.weight;
        parent.left = first.index;
        parent.right = second.index;
        nodes.push_back(parent);
        queue.push({parent.weight, static_cast<int>(nodes.size()) - 1});
    }
    return queue.top().index;
}

void serialiseTree(const std::vector<Node>& nodes, int index, BitWriter& writer) {
    const Node& node = nodes[static_cast<size_t>(index)];
    if (node.isLeaf) {
        writer.writeBit(true);
        writer.writeByte(node.symbol);
        return;
    }
    writer.writeBit(false);
    serialiseTree(nodes, node.left, writer);
    serialiseTree(nodes, node.right, writer);
}

int deserialiseTree(std::vector<Node>& nodes, BitReader& reader, int depth = 0) {
    // A valid tree holds at most 256 leaves, so it can never be deeper than
    // that. The guard turns a corrupt stream into an error instead of a crash.
    if (depth > 256) {
        throw std::runtime_error("Huffman tree in the stream is implausibly deep");
    }
    if (reader.readBit()) {
        Node leaf;
        leaf.symbol = reader.readByte();
        leaf.isLeaf = true;
        nodes.push_back(leaf);
        return static_cast<int>(nodes.size()) - 1;
    }
    const int left = deserialiseTree(nodes, reader, depth + 1);
    const int right = deserialiseTree(nodes, reader, depth + 1);
    Node parent;
    parent.left = left;
    parent.right = right;
    nodes.push_back(parent);
    return static_cast<int>(nodes.size()) - 1;
}

// Walks the tree once and records the bit path to every leaf.
void collectCodes(const std::vector<Node>& nodes, int index, std::vector<bool>& path,
                  std::array<std::vector<bool>, 256>& codes) {
    const Node& node = nodes[static_cast<size_t>(index)];
    if (node.isLeaf) {
        // A tree with a single distinct symbol has no branches at all. Give it
        // a one-bit code so the encoder still produces a decodable stream.
        codes[node.symbol] = path.empty() ? std::vector<bool>{false} : path;
        return;
    }
    path.push_back(false);
    collectCodes(nodes, node.left, path, codes);
    path.back() = true;
    collectCodes(nodes, node.right, path, codes);
    path.pop_back();
}

}  // namespace

std::vector<uint8_t> huffmanCompress(const std::vector<uint8_t>& input, HuffmanStats* stats) {
    std::vector<uint8_t> output;
    output.reserve(input.size() / 2 + kHeaderBytes + 320);
    writeHeader(output, kMagic, input.size());

    if (input.empty()) {
        if (stats != nullptr) {
            *stats = HuffmanStats{};
            stats->headerBytes = output.size();
        }
        return output;
    }

    std::array<uint64_t, 256> frequencies{};
    for (const uint8_t byte : input) {
        ++frequencies[byte];
    }

    std::vector<Node> nodes;
    nodes.reserve(512);
    const int root = buildTree(frequencies, nodes);

    BitWriter writer(output);
    serialiseTree(nodes, root, writer);
    writer.alignToByte();
    const size_t headerBytes = output.size();

    std::array<std::vector<bool>, 256> codes;
    std::vector<bool> path;
    collectCodes(nodes, root, path, codes);

    for (const uint8_t byte : input) {
        for (const bool bit : codes[byte]) {
            writer.writeBit(bit);
        }
    }

    if (stats != nullptr) {
        HuffmanStats collected;
        collected.headerBytes = headerBytes;
        uint64_t totalBits = 0;
        unsigned shortest = 0;
        unsigned longest = 0;
        for (int symbol = 0; symbol < 256; ++symbol) {
            const size_t length = codes[static_cast<size_t>(symbol)].size();
            if (length == 0) continue;
            ++collected.distinctSymbols;
            totalBits += frequencies[static_cast<size_t>(symbol)] * length;
            const unsigned bits = static_cast<unsigned>(length);
            if (shortest == 0 || bits < shortest) shortest = bits;
            if (bits > longest) longest = bits;
        }
        collected.shortestCodeBits = shortest;
        collected.longestCodeBits = longest;
        collected.averageCodeBits = static_cast<double>(totalBits) / static_cast<double>(input.size());
        *stats = collected;
    }

    return output;
}

std::vector<uint8_t> huffmanDecompress(const std::vector<uint8_t>& input) {
    const uint64_t originalSize = readHeader(input, kMagic);
    std::vector<uint8_t> output;
    if (originalSize == 0) return output;

    output.reserve(static_cast<size_t>(originalSize));
    BitReader reader(input.data() + kHeaderBytes, input.size() - kHeaderBytes);

    std::vector<Node> nodes;
    nodes.reserve(512);
    const int root = deserialiseTree(nodes, reader);

    // Single-symbol files carry no payload bits: the tree alone says what to
    // emit, and the stored length says how many times.
    if (nodes[static_cast<size_t>(root)].isLeaf) {
        output.assign(static_cast<size_t>(originalSize), nodes[static_cast<size_t>(root)].symbol);
        return output;
    }

    // The encoder padded the tree out to a byte boundary before writing codes.
    reader.alignToByte();

    while (output.size() < originalSize) {
        int index = root;
        while (!nodes[static_cast<size_t>(index)].isLeaf) {
            index = reader.readBit() ? nodes[static_cast<size_t>(index)].right
                                     : nodes[static_cast<size_t>(index)].left;
        }
        output.push_back(nodes[static_cast<size_t>(index)].symbol);
    }

    return output;
}

size_t huffmanBuildTreeOnly(const std::array<uint64_t, 256>& frequencies) {
    std::vector<Node> nodes;
    nodes.reserve(512);
    buildTree(frequencies, nodes);
    return nodes.size();
}

}  // namespace clab
