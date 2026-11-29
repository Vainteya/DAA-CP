#include "analysis.hpp"

#include <chrono>
#include <cmath>
#include <functional>
#include <stdexcept>

#include "codecs.hpp"
#include "json_writer.hpp"
#include "predict.hpp"

namespace clab {
namespace {

using Clock = std::chrono::steady_clock;

// A single pass over a small file finishes in microseconds, which is close
// enough to the clock's resolution that one measurement is mostly noise. The
// harness therefore repeats the work until it has accumulated a sensible
// amount of time, then reports the average of one pass. Large files reach the
// budget on the first pass and are measured exactly once.
constexpr double kTimingBudgetMs = 40.0;
constexpr int kMaxRepetitions = 50;

struct Timing {
    double averageMs = 0.0;
    int runs = 0;
};

Timing timeRepeatedly(const std::function<void()>& work) {
    const Clock::time_point start = Clock::now();
    int runs = 0;
    double elapsedMs = 0.0;
    do {
        work();
        ++runs;
        elapsedMs = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    } while (elapsedMs < kTimingBudgetMs && runs < kMaxRepetitions);

    Timing timing;
    timing.runs = runs;
    timing.averageMs = elapsedMs / runs;
    return timing;
}

double throughputMBps(size_t bytes, double milliseconds) {
    if (milliseconds <= 0.0) return 0.0;
    const double megabytes = static_cast<double>(bytes) / (1024.0 * 1024.0);
    return megabytes / (milliseconds / 1000.0);
}

std::string huffmanDetails(const HuffmanStats& stats) {
    JsonWriter json;
    json.beginObject();
    json.field("distinctSymbols", static_cast<unsigned long long>(stats.distinctSymbols));
    json.field("shortestCodeBits", static_cast<unsigned long long>(stats.shortestCodeBits));
    json.field("longestCodeBits", static_cast<unsigned long long>(stats.longestCodeBits));
    json.field("averageCodeBits", stats.averageCodeBits);
    json.field("headerBytes", static_cast<unsigned long long>(stats.headerBytes));
    json.endObject();
    return json.str();
}

std::string lzwDetails(const LzwStats& stats) {
    JsonWriter json;
    json.beginObject();
    json.field("codesEmitted", static_cast<unsigned long long>(stats.codesEmitted));
    json.field("dictionaryEntries", static_cast<unsigned long long>(stats.dictionaryEntries));
    json.field("widestCodeBits", static_cast<unsigned long long>(stats.widestCodeBits));
    json.field("dictionaryResets", static_cast<unsigned long long>(stats.dictionaryResets));
    json.endObject();
    return json.str();
}

std::string lz77Details(const Lz77Stats& stats) {
    JsonWriter json;
    json.beginObject();
    json.field("tokens", static_cast<unsigned long long>(stats.tokens));
    json.field("matchTokens", static_cast<unsigned long long>(stats.matchTokens));
    json.field("literalTokens", static_cast<unsigned long long>(stats.literalTokens));
    json.field("averageMatchLength", stats.averageMatchLength);
    json.field("longestMatch", static_cast<unsigned long long>(stats.longestMatch));
    json.field("windowBytes", static_cast<unsigned long long>(stats.windowBytes));
    json.endObject();
    return json.str();
}

std::string hybridDetails(const HybridStats& stats) {
    JsonWriter json;
    json.beginObject();
    json.field("tokens", static_cast<unsigned long long>(stats.tokens));
    json.field("matchTokens", static_cast<unsigned long long>(stats.matchTokens));
    json.field("literalTokens", static_cast<unsigned long long>(stats.literalTokens));
    json.field("lz77StageBytes", static_cast<unsigned long long>(stats.lz77StageBytes));
    json.field("literalLengthSymbols", static_cast<unsigned long long>(stats.literalLengthSymbols));
    json.field("distanceSymbols", static_cast<unsigned long long>(stats.distanceSymbols));
    json.field("averageTokenBits", stats.averageTokenBits);
    json.field("headerBytes", static_cast<unsigned long long>(stats.headerBytes));
    json.endObject();
    return json.str();
}

std::string adaptiveDetails(const AdaptiveStats& stats) {
    JsonWriter json;
    json.beginObject();
    json.field("blockBytes", static_cast<unsigned long long>(stats.blockBytes));
    json.field("blocks", static_cast<unsigned long long>(stats.blocks));
    json.field("storedBlocks", static_cast<unsigned long long>(stats.blocksByMethod[0]));
    json.field("huffmanBlocks", static_cast<unsigned long long>(stats.blocksByMethod[1]));
    json.field("lzwBlocks", static_cast<unsigned long long>(stats.blocksByMethod[2]));
    json.field("lz77Blocks", static_cast<unsigned long long>(stats.blocksByMethod[3]));
    json.field("hybridBlocks", static_cast<unsigned long long>(stats.blocksByMethod[4]));
    json.field("framingBytes", static_cast<unsigned long long>(stats.framingBytes));
    json.endObject();
    return json.str();
}

std::string adaptiveBlocks(const AdaptiveStats& stats) {
    JsonWriter json;
    json.beginArray();
    for (const AdaptiveBlock& block : stats.blockMap) {
        json.beginObject();
        json.field("method", std::string(adaptiveBlockMethodId(block.method)));
        json.field("originalBytes", static_cast<unsigned long long>(block.originalBytes));
        json.field("compressedBytes", static_cast<unsigned long long>(block.compressedBytes));
        json.endObject();
    }
    json.endArray();
    return json.str();
}

std::string smartDetails(const SmartStats& stats) {
    JsonWriter json;
    json.beginObject();
    json.field("windowBytes", static_cast<unsigned long long>(stats.windowBytes));
    json.field("splitSavingBytes", stats.splitSavingBytes);
    json.field("minPartBytes", static_cast<unsigned long long>(stats.minPartBytes));
    json.field("parts", static_cast<unsigned long long>(stats.parts));
    json.field("compressionsRun", static_cast<unsigned long long>(stats.compressionsRun));
    json.field("storedParts", static_cast<unsigned long long>(stats.partsByMethod[0]));
    json.field("huffmanParts", static_cast<unsigned long long>(stats.partsByMethod[1]));
    json.field("lzwParts", static_cast<unsigned long long>(stats.partsByMethod[2]));
    json.field("lz77Parts", static_cast<unsigned long long>(stats.partsByMethod[3]));
    json.field("hybridParts", static_cast<unsigned long long>(stats.partsByMethod[4]));
    json.field("framingBytes", static_cast<unsigned long long>(stats.framingBytes));
    json.endObject();
    return json.str();
}

// The smart codec's parts, each with an after-the-fact check: the part is
// compressed with all four methods (outside the timed work) to see whether the
// predicted method really was the best one, and how many bytes it lost if not.
std::string smartParts(const std::vector<uint8_t>& input, const SmartStats& stats) {
    JsonWriter json;
    json.beginArray();
    for (const SmartPart& part : stats.partMap) {
        const std::vector<uint8_t> bytes(input.begin() + static_cast<std::ptrdiff_t>(part.start),
                                         input.begin() + static_cast<std::ptrdiff_t>(part.start + part.originalBytes));
        uint8_t bestMethod = 0;
        size_t bestBytes = bytes.size();
        const size_t sizes[] = {bytes.size(), huffmanCompress(bytes).size(), lzwCompress(bytes).size(),
                                lz77Compress(bytes).size(), hybridCompress(bytes).size()};
        for (uint8_t method = 1; method <= 4; ++method) {
            if (sizes[method] < bestBytes) {
                bestBytes = sizes[method];
                bestMethod = method;
            }
        }
        json.beginObject();
        json.field("start", static_cast<unsigned long long>(part.start));
        json.field("originalBytes", static_cast<unsigned long long>(part.originalBytes));
        json.field("compressedBytes", static_cast<unsigned long long>(part.compressedBytes));
        json.field("predicted", std::string(adaptiveBlockMethodId(part.predicted)));
        json.field("method", std::string(adaptiveBlockMethodId(part.method)));
        json.field("bestMethod", std::string(adaptiveBlockMethodId(bestMethod)));
        json.field("bestBytes", static_cast<unsigned long long>(bestBytes + 9));
        json.field("entropy", part.features.entropy);
        json.field("repeatRate", part.features.repeatRate);
        json.field("textShare", part.features.textShare);
        json.field("zeroShare", part.features.zeroShare);
        json.field("reason", explainWindowMethod(part.features));
        json.endObject();
    }
    json.endArray();
    return json.str();
}

// Size of the file under an adaptive order-`order` context model: the bits
// an arithmetic coder would spend if it predicted each byte from the `order`
// bytes before it, using only what it had seen so far. Probabilities use the
// Krichevsky-Trofimov estimator, (count + 1/2) / (context total + 128), so an
// unseen byte still gets a share. The first `order` bytes have no full
// context and are counted at 8 bits each.
//
// Because the model learns as it goes, this is a size a real coder can reach
// (an arithmetic coder lands within a couple of bytes of it), not a
// theoretical limit. That matters: the plain conditional entropy of a file
// can be far lower than anything achievable, because it assumes the model is
// known for free. On 128 KB of random bytes the order-2 conditional entropy
// is about 1.4 bits per byte, while this figure correctly comes out above 8.
size_t contextModelBytes(const std::vector<uint8_t>& input, unsigned order) {
    if (input.size() <= order) return input.size();
    const size_t contexts = size_t{1} << (8 * order);
    std::vector<uint32_t> counts(contexts * 256, 0);
    std::vector<uint32_t> totals(contexts, 0);

    double bits = 8.0 * order;
    for (size_t i = order; i < input.size(); ++i) {
        size_t context = 0;
        for (unsigned back = order; back > 0; --back) context = (context << 8) | input[i - back];
        uint32_t& count = counts[(context << 8) | input[i]];
        uint32_t& total = totals[context];
        bits -= std::log2((static_cast<double>(count) + 0.5) / (static_cast<double>(total) + 128.0));
        ++count;
        ++total;
    }
    return static_cast<size_t>(std::ceil(bits / 8.0));
}

}  // namespace

const std::vector<std::string>& algorithmIds() {
    static const std::vector<std::string> ids = {"huffman", "lzw", "lz77", "hybrid", "adaptive", "smart"};
    return ids;
}

FileProfile profileBuffer(const std::vector<uint8_t>& input) {
    FileProfile profile;
    profile.bytes = input.size();
    for (const uint8_t byte : input) {
        ++profile.histogram[byte];
    }
    if (input.empty()) return profile;

    double entropy = 0.0;
    const double total = static_cast<double>(input.size());
    for (const uint64_t count : profile.histogram) {
        if (count == 0) continue;
        ++profile.distinctByteValues;
        const double probability = static_cast<double>(count) / total;
        entropy -= probability * std::log2(probability);
    }
    profile.shannonEntropyBitsPerByte = entropy;
    profile.entropyFloorBytes = static_cast<size_t>(std::ceil(total * entropy / 8.0));
    profile.order1ModelBytes = contextModelBytes(input, 1);
    profile.order2ModelBytes = contextModelBytes(input, 2);
    return profile;
}

AlgorithmMeasurement measureAlgorithm(const std::string& id, const std::vector<uint8_t>& input) {
    AlgorithmMeasurement measurement;
    measurement.id = id;
    measurement.originalBytes = input.size();

    try {
        std::vector<uint8_t> compressed;
        Timing compressTiming;

        if (id == "huffman") {
            measurement.name = "Huffman coding";
            HuffmanStats stats;
            compressed = huffmanCompress(input, &stats);
            measurement.detailsJson = huffmanDetails(stats);
            compressTiming = timeRepeatedly([&] { huffmanCompress(input, nullptr); });
        } else if (id == "lzw") {
            measurement.name = "LZW";
            LzwStats stats;
            compressed = lzwCompress(input, &stats);
            measurement.detailsJson = lzwDetails(stats);
            compressTiming = timeRepeatedly([&] { lzwCompress(input, nullptr); });
        } else if (id == "lz77") {
            measurement.name = "LZ77";
            Lz77Stats stats;
            compressed = lz77Compress(input, &stats);
            measurement.detailsJson = lz77Details(stats);
            compressTiming = timeRepeatedly([&] { lz77Compress(input, nullptr); });
        } else if (id == "hybrid") {
            measurement.name = "LZ77 + Huffman";
            HybridStats stats;
            compressed = hybridCompress(input, &stats);
            measurement.detailsJson = hybridDetails(stats);
            compressTiming = timeRepeatedly([&] { hybridCompress(input, nullptr); });
        } else if (id == "adaptive") {
            measurement.name = "Adaptive";
            AdaptiveStats stats;
            compressed = adaptiveCompress(input, &stats);
            measurement.detailsJson = adaptiveDetails(stats);
            measurement.blocksJson = adaptiveBlocks(stats);
            compressTiming = timeRepeatedly([&] { adaptiveCompress(input, nullptr); });
        } else if (id == "smart") {
            measurement.name = "Smart";
            SmartStats stats;
            compressed = smartCompress(input, &stats);
            measurement.detailsJson = smartDetails(stats);
            measurement.partsJson = smartParts(input, stats);
            compressTiming = timeRepeatedly([&] { smartCompress(input, nullptr); });
        } else {
            throw std::runtime_error("unknown algorithm id: " + id);
        }

        Timing decompressTiming;
        std::vector<uint8_t> restored;
        if (id == "huffman") {
            restored = huffmanDecompress(compressed);
            decompressTiming = timeRepeatedly([&] { huffmanDecompress(compressed); });
        } else if (id == "lzw") {
            restored = lzwDecompress(compressed);
            decompressTiming = timeRepeatedly([&] { lzwDecompress(compressed); });
        } else if (id == "lz77") {
            restored = lz77Decompress(compressed);
            decompressTiming = timeRepeatedly([&] { lz77Decompress(compressed); });
        } else if (id == "hybrid") {
            restored = hybridDecompress(compressed);
            decompressTiming = timeRepeatedly([&] { hybridDecompress(compressed); });
        } else if (id == "adaptive") {
            restored = adaptiveDecompress(compressed);
            decompressTiming = timeRepeatedly([&] { adaptiveDecompress(compressed); });
        } else {
            restored = smartDecompress(compressed);
            decompressTiming = timeRepeatedly([&] { smartDecompress(compressed); });
        }

        measurement.compressedBytes = compressed.size();
        measurement.lossless = (restored == input);
        measurement.compressMs = compressTiming.averageMs;
        measurement.compressRuns = compressTiming.runs;
        measurement.decompressMs = decompressTiming.averageMs;
        measurement.decompressRuns = decompressTiming.runs;
        measurement.compressThroughputMBps = throughputMBps(input.size(), compressTiming.averageMs);
        measurement.decompressThroughputMBps =
            throughputMBps(input.size(), decompressTiming.averageMs);

        if (compressed.empty() || input.empty()) {
            measurement.compressionRatio = 0.0;
            measurement.spaceSavingPercent = 0.0;
        } else {
            measurement.compressionRatio = static_cast<double>(input.size()) /
                                           static_cast<double>(compressed.size());
            measurement.spaceSavingPercent =
                100.0 * (1.0 - static_cast<double>(compressed.size()) /
                                   static_cast<double>(input.size()));
        }
    } catch (const std::exception& failure) {
        measurement.error = failure.what();
        measurement.lossless = false;
    }

    return measurement;
}

}  // namespace clab
