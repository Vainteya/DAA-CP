#include "analysis.hpp"

#include <chrono>
#include <cmath>
#include <functional>
#include <stdexcept>

#include "codecs.hpp"
#include "json_writer.hpp"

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

}  // namespace

const std::vector<std::string>& algorithmIds() {
    static const std::vector<std::string> ids = {"huffman", "lzw", "lz77", "hybrid"};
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
        } else {
            restored = hybridDecompress(compressed);
            decompressTiming = timeRepeatedly([&] { hybridDecompress(compressed); });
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
