#include "trace.hpp"

#include <algorithm>
#include <array>
#include <map>
#include <stdexcept>
#include <unordered_map>

#include "bit_io.hpp"
#include "codecs.hpp"
#include "container.hpp"
#include "json_writer.hpp"

namespace clab {
namespace {

using ull = unsigned long long;

void writeBytes(JsonWriter& json, const std::string& name, const std::vector<uint8_t>& bytes) {
    json.key(name);
    json.beginArray();
    for (const uint8_t byte : bytes) json.value(static_cast<ull>(byte));
    json.endArray();
}

void writeVerification(JsonWriter& json, const std::vector<uint8_t>& rebuilt,
                       const std::vector<uint8_t>& engineOutput, bool roundTrip) {
    json.field("compressedBytes", static_cast<ull>(engineOutput.size()));
    json.field("rebuiltBytes", static_cast<ull>(rebuilt.size()));
    json.field("engineMatch", rebuilt == engineOutput);
    json.field("roundTrip", roundTrip);
}

// ---------------------------------------------------------------------------
// Huffman: the same greedy merge as huffman.cpp, with every step recorded.

struct TraceNode {
    uint64_t weight = 0;
    int left = -1;
    int right = -1;
    uint8_t symbol = 0;
    bool isLeaf = false;
};

void serialiseTree(const std::vector<TraceNode>& nodes, int index, BitWriter& writer) {
    const TraceNode& node = nodes[static_cast<size_t>(index)];
    if (node.isLeaf) {
        writer.writeBit(true);
        writer.writeByte(node.symbol);
        return;
    }
    writer.writeBit(false);
    serialiseTree(nodes, node.left, writer);
    serialiseTree(nodes, node.right, writer);
}

void collectCodes(const std::vector<TraceNode>& nodes, int index, std::string& path,
                  std::array<std::string, 256>& codes) {
    const TraceNode& node = nodes[static_cast<size_t>(index)];
    if (node.isLeaf) {
        // The engine gives a lone symbol the one-bit code "0".
        codes[node.symbol] = path.empty() ? "0" : path;
        return;
    }
    path.push_back('0');
    collectCodes(nodes, node.left, path, codes);
    path.back() = '1';
    collectCodes(nodes, node.right, path, codes);
    path.pop_back();
}

std::string traceHuffman(const std::vector<uint8_t>& input) {
    std::array<uint64_t, 256> frequencies{};
    for (const uint8_t byte : input) ++frequencies[byte];

    std::vector<TraceNode> nodes;
    // The priority queue, kept sorted by (weight, creation index): the same
    // total order huffman.cpp's priority queue pops in.
    std::vector<int> queue;
    for (int symbol = 0; symbol < 256; ++symbol) {
        if (frequencies[static_cast<size_t>(symbol)] == 0) continue;
        TraceNode leaf;
        leaf.weight = frequencies[static_cast<size_t>(symbol)];
        leaf.symbol = static_cast<uint8_t>(symbol);
        leaf.isLeaf = true;
        nodes.push_back(leaf);
        queue.push_back(static_cast<int>(nodes.size()) - 1);
    }
    const auto byPriority = [&](int a, int b) {
        const uint64_t wa = nodes[static_cast<size_t>(a)].weight;
        const uint64_t wb = nodes[static_cast<size_t>(b)].weight;
        return wa != wb ? wa < wb : a < b;
    };

    JsonWriter json;
    json.beginObject();
    json.field("algorithm", std::string("huffman"));
    writeBytes(json, "input", input);

    json.key("frequencies");
    json.beginArray();
    for (int symbol = 0; symbol < 256; ++symbol) {
        if (frequencies[static_cast<size_t>(symbol)] == 0) continue;
        json.beginObject();
        json.field("symbol", static_cast<ull>(symbol));
        json.field("count", static_cast<ull>(frequencies[static_cast<size_t>(symbol)]));
        json.endObject();
    }
    json.endArray();

    json.key("merges");
    json.beginArray();
    while (queue.size() > 1) {
        std::sort(queue.begin(), queue.end(), byPriority);
        json.beginObject();
        json.key("queue");
        json.beginArray();
        for (const int id : queue) json.value(static_cast<ull>(id));
        json.endArray();
        const int first = queue[0];
        const int second = queue[1];
        queue.erase(queue.begin(), queue.begin() + 2);
        TraceNode parent;
        parent.weight = nodes[static_cast<size_t>(first)].weight + nodes[static_cast<size_t>(second)].weight;
        parent.left = first;
        parent.right = second;
        nodes.push_back(parent);
        const int parentId = static_cast<int>(nodes.size()) - 1;
        queue.push_back(parentId);
        json.field("first", static_cast<ull>(first));
        json.field("second", static_cast<ull>(second));
        json.field("parent", static_cast<ull>(parentId));
        json.endObject();
    }
    json.endArray();
    const int root = queue.empty() ? -1 : queue[0];

    json.key("nodes");
    json.beginArray();
    for (size_t id = 0; id < nodes.size(); ++id) {
        const TraceNode& node = nodes[id];
        json.beginObject();
        json.field("id", static_cast<ull>(id));
        json.field("weight", static_cast<ull>(node.weight));
        json.field("leaf", node.isLeaf);
        if (node.isLeaf) {
            json.field("symbol", static_cast<ull>(node.symbol));
        } else {
            json.field("left", static_cast<ull>(node.left));
            json.field("right", static_cast<ull>(node.right));
        }
        json.endObject();
    }
    json.endArray();
    if (root >= 0) json.field("root", static_cast<ull>(root));

    // Rebuild the whole stream from the recorded tree.
    std::vector<uint8_t> rebuilt;
    writeHeader(rebuilt, "HUF1", input.size());
    std::array<std::string, 256> codes;
    uint64_t treeBits = 0;
    uint64_t payloadBits = 0;
    if (root >= 0) {
        BitWriter writer(rebuilt);
        serialiseTree(nodes, root, writer);
        for (const TraceNode& node : nodes) treeBits += node.isLeaf ? 9 : 1;
        writer.alignToByte();
        std::string path;
        collectCodes(nodes, root, path, codes);
        for (const uint8_t byte : input) {
            for (const char bit : codes[byte]) writer.writeBit(bit == '1');
            payloadBits += codes[byte].size();
        }
    }

    json.key("codes");
    json.beginArray();
    for (int symbol = 0; symbol < 256; ++symbol) {
        if (codes[static_cast<size_t>(symbol)].empty()) continue;
        json.beginObject();
        json.field("symbol", static_cast<ull>(symbol));
        json.field("code", codes[static_cast<size_t>(symbol)]);
        json.endObject();
    }
    json.endArray();
    json.field("treeBits", static_cast<ull>(treeBits));
    json.field("payloadBits", static_cast<ull>(payloadBits));

    const std::vector<uint8_t> engineOutput = huffmanCompress(input);
    writeVerification(json, rebuilt, engineOutput, huffmanDecompress(engineOutput) == input);
    json.endObject();
    return json.str();
}

// ---------------------------------------------------------------------------
// LZW: the same loop as lzw.cpp, with every step recorded.

constexpr uint32_t kLzwClear = 256;
constexpr uint32_t kLzwFirstFree = 257;
constexpr uint32_t kLzwMaxCode = (1u << 16) - 1;

unsigned lzwWidthFor(uint32_t dictionarySize) {
    unsigned bits = 9;
    const uint32_t largestCode = dictionarySize - 1;
    while (bits < 16 && (1u << bits) <= largestCode) ++bits;
    return bits;
}

std::string traceLzw(const std::vector<uint8_t>& input) {
    JsonWriter json;
    json.beginObject();
    json.field("algorithm", std::string("lzw"));
    writeBytes(json, "input", input);

    std::vector<uint8_t> rebuilt;
    writeHeader(rebuilt, "LZW1", input.size());
    uint64_t payloadBits = 0;

    json.key("steps");
    json.beginArray();
    if (!input.empty()) {
        BitWriter writer(rebuilt);
        std::unordered_map<uint32_t, uint32_t> dictionary;
        std::map<uint32_t, std::vector<uint8_t>> strings;  // code -> bytes, for display
        uint32_t nextCode = kLzwFirstFree;
        const auto bytesOf = [&](uint32_t code) {
            return code < 256 ? std::vector<uint8_t>{static_cast<uint8_t>(code)} : strings[code];
        };
        const auto emit = [&](uint32_t code) {
            const unsigned width = lzwWidthFor(nextCode);
            writer.writeBits(code, width);
            payloadBits += width;
            return width;
        };

        uint32_t current = input[0];
        json.beginObject();
        json.field("position", 0ull);
        json.field("byte", static_cast<ull>(input[0]));
        json.field("action", std::string("start"));
        json.field("currentCode", static_cast<ull>(current));
        writeBytes(json, "current", bytesOf(current));
        json.endObject();

        for (size_t position = 1; position < input.size(); ++position) {
            const uint8_t byte = input[position];
            const uint32_t key = (current << 8) | byte;
            std::vector<uint8_t> candidate = bytesOf(current);
            candidate.push_back(byte);

            json.beginObject();
            json.field("position", static_cast<ull>(position));
            json.field("byte", static_cast<ull>(byte));
            writeBytes(json, "candidate", candidate);

            const auto found = dictionary.find(key);
            if (found != dictionary.end()) {
                current = found->second;
                json.field("action", std::string("extend"));
                json.field("currentCode", static_cast<ull>(current));
                writeBytes(json, "current", candidate);
                json.endObject();
                continue;
            }

            json.field("action", std::string("emit"));
            json.field("emittedCode", static_cast<ull>(current));
            writeBytes(json, "emitted", bytesOf(current));
            json.field("width", static_cast<ull>(emit(current)));
            if (nextCode <= kLzwMaxCode) {
                dictionary.emplace(key, nextCode);
                strings[nextCode] = candidate;
                json.field("addedCode", static_cast<ull>(nextCode));
                writeBytes(json, "added", candidate);
                ++nextCode;
            } else {
                json.field("clearWidth", static_cast<ull>(emit(kLzwClear)));
                dictionary.clear();
                strings.clear();
                nextCode = kLzwFirstFree;
                json.field("reset", true);
            }
            current = byte;
            json.field("currentCode", static_cast<ull>(current));
            writeBytes(json, "current", bytesOf(current));
            json.endObject();
        }

        json.beginObject();
        json.field("position", static_cast<ull>(input.size()));
        json.field("action", std::string("finish"));
        json.field("emittedCode", static_cast<ull>(current));
        writeBytes(json, "emitted", bytesOf(current));
        json.field("width", static_cast<ull>(emit(current)));
        json.endObject();
    }
    json.endArray();
    json.field("payloadBits", static_cast<ull>(payloadBits));

    const std::vector<uint8_t> engineOutput = lzwCompress(input);
    writeVerification(json, rebuilt, engineOutput, lzwDecompress(engineOutput) == input);
    json.endObject();
    return json.str();
}

// ---------------------------------------------------------------------------
// LZ77: the tokens the real encoder wrote, read back out of its stream.

/** Longest match for `position` anywhere in the window, by exhaustive search. */
std::pair<size_t, size_t> longestAvailableMatch(const std::vector<uint8_t>& input, size_t position) {
    constexpr size_t kWindow = 32768;
    constexpr size_t kMaxMatch = 258;
    const size_t start = position > kWindow ? position - kWindow : 0;
    size_t bestLength = 0;
    size_t bestDistance = 0;
    for (size_t candidate = start; candidate < position; ++candidate) {
        size_t length = 0;
        while (position + length < input.size() && length < kMaxMatch &&
               input[candidate + length] == input[position + length]) {
            ++length;
        }
        // Prefer the nearest of equally long matches, as the encoder's hash
        // chain (newest first) does.
        if (length >= bestLength && length > 0) {
            bestLength = length;
            bestDistance = position - candidate;
        }
    }
    return {bestLength, bestDistance};
}

std::string traceLz77(const std::vector<uint8_t>& input) {
    const std::vector<uint8_t> engineOutput = lz77Compress(input);
    const std::vector<Lz77Token> tokens = lz77ReadTokens(engineOutput);

    JsonWriter json;
    json.beginObject();
    json.field("algorithm", std::string("lz77"));
    writeBytes(json, "input", input);
    json.field("windowBytes", 32768ull);
    json.field("minMatch", 3ull);
    json.field("maxMatch", 258ull);

    std::vector<uint8_t> rebuilt;
    writeHeader(rebuilt, "L771", input.size());
    BitWriter writer(rebuilt);
    uint64_t payloadBits = 0;
    size_t position = 0;

    json.key("tokens");
    json.beginArray();
    for (const Lz77Token& token : tokens) {
        const std::pair<size_t, size_t> available = longestAvailableMatch(input, position);
        json.beginObject();
        json.field("position", static_cast<ull>(position));
        json.field("longestAvailable", static_cast<ull>(available.first));
        json.field("longestAvailableDistance", static_cast<ull>(available.second));
        if (token.length == 0) {
            writer.writeBit(true);
            writer.writeByte(token.literal);
            json.field("kind", std::string("literal"));
            json.field("byte", static_cast<ull>(token.literal));
            json.field("bits", 9ull);
            payloadBits += 9;
            position += 1;
        } else {
            writer.writeBit(false);
            writer.writeBits(token.distance - 1u, 15);
            writer.writeBits(token.length - 3u, 8);
            json.field("kind", std::string("match"));
            json.field("distance", static_cast<ull>(token.distance));
            json.field("length", static_cast<ull>(token.length));
            json.field("bits", 24ull);
            payloadBits += 24;
            position += token.length;
        }
        json.endObject();
    }
    json.endArray();
    json.field("payloadBits", static_cast<ull>(payloadBits));

    writeVerification(json, rebuilt, engineOutput, lz77Decompress(engineOutput) == input);
    json.endObject();
    return json.str();
}

}  // namespace

std::string traceAlgorithm(const std::string& algorithm, const std::vector<uint8_t>& input) {
    if (input.size() > kMaxTraceBytes) {
        throw std::runtime_error("trace input is longer than " + std::to_string(kMaxTraceBytes) + " bytes");
    }
    if (algorithm == "huffman") return traceHuffman(input);
    if (algorithm == "lzw") return traceLzw(input);
    if (algorithm == "lz77") return traceLz77(input);
    throw std::runtime_error("no trace for algorithm: " + algorithm + " (expected huffman, lzw or lz77)");
}

}  // namespace clab
