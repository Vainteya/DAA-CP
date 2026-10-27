// The best-method predictor. See predict.hpp for what it is for.
//
// Rule 1, which single method wins. Dictionary coders (LZW, LZ77) only gain
// where the data repeats; Huffman only gains where some byte values are more
// common than others. So the deciding fact is how much of the file repeats.
// It is estimated with one greedy pass of a single-candidate hash search, the
// cheapest possible LZ77: at each position, look up the last place the same
// four bytes occurred, and if it is within 32 KB, count the match and skip
// past it. Where under 10% of the bytes are covered, the dictionary stage
// has too little to find and costs more in token overhead than it saves, so
// Huffman is predicted. Otherwise LZ77 + Huffman is predicted, because it
// takes the repeats out first and then entropy-codes what is left, which is
// both of the other ideas at once. LZ77 alone is never predicted, because
// the hybrid codes LZ77's own tokens more tightly. LZW is not predicted
// either: it exploits the same repetition as the hybrid, and these rules have
// no cheap fact that tells the two apart. Whenever LZW or LZ77 does win, the
// prediction is counted as wrong.
//
// Rule 2, whether a per-block choice should help. The adaptive codec gains in
// two ways. Different parts of a file can want different methods, and a cheap
// sign of that is the order-0 entropy changing a lot from one 64 KB block to
// another (text next to compressed data, say): a spread of 2 bits per byte or
// more is taken as "should help". And a block that looks random (7.9 bits per
// byte or more) can be stored for 5 bytes of framing, where every method adds
// hundreds of bytes of tables or token overhead to it, so any such block also
// counts as "should help", even in a one-block file.
//
// The thresholds (10% repeats, 2 bits of spread, 7.9 bits) come from reasoning
// about the methods, not from fitting numbers to results, but the rules were
// checked against the built-in samples while they were written (the random-
// block rule was added after those runs showed storing pays off). So the fair
// test of them is files that played no part in writing them, which is what
// the dashboard's "your uploads only" accuracy counts.

#include "predict.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <vector>

namespace clab {
namespace {

constexpr size_t kWindowBytes = 32 * 1024;
constexpr size_t kMinRepeat = 4;
constexpr size_t kMaxRepeat = 258;
constexpr unsigned kHashBits = 16;
constexpr double kRepeatThreshold = 0.10;
constexpr size_t kBlockBytes = 64 * 1024;
constexpr double kSpreadThreshold = 2.0;
constexpr double kRandomLooking = 7.9;

double entropyOf(const std::vector<uint8_t>& input, size_t start, size_t end) {
    std::array<uint64_t, 256> counts{};
    for (size_t i = start; i < end; ++i) ++counts[input[i]];
    const double total = static_cast<double>(end - start);
    double entropy = 0.0;
    for (const uint64_t count : counts) {
        if (count == 0) continue;
        const double probability = static_cast<double>(count) / total;
        entropy -= probability * std::log2(probability);
    }
    return entropy;
}

double repeatRateOf(const std::vector<uint8_t>& input) {
    const size_t n = input.size();
    if (n < kMinRepeat) return 0.0;
    std::vector<int64_t> lastSeen(size_t{1} << kHashBits, -1);
    size_t covered = 0;
    size_t i = 0;
    while (i + kMinRepeat <= n) {
        const uint32_t key = static_cast<uint32_t>(input[i]) | (static_cast<uint32_t>(input[i + 1]) << 8) |
                             (static_cast<uint32_t>(input[i + 2]) << 16) |
                             (static_cast<uint32_t>(input[i + 3]) << 24);
        const uint32_t hash = (key * 2654435761u) >> (32 - kHashBits);
        const int64_t candidate = lastSeen[hash];
        lastSeen[hash] = static_cast<int64_t>(i);

        size_t length = 0;
        if (candidate >= 0 && i - static_cast<size_t>(candidate) <= kWindowBytes) {
            const size_t from = static_cast<size_t>(candidate);
            while (length < kMaxRepeat && i + length < n && input[from + length] == input[i + length]) {
                ++length;
            }
        }
        if (length >= kMinRepeat) {
            covered += length;
            i += length;
        } else {
            ++i;
        }
    }
    return static_cast<double>(covered) / static_cast<double>(n);
}

std::string percent(double fraction) {
    char text[32];
    std::snprintf(text, sizeof(text), "%.1f%%", fraction * 100.0);
    return text;
}

std::string bits(double value) {
    char text[32];
    std::snprintf(text, sizeof(text), "%.2f", value);
    return text;
}

}  // namespace

Prediction predictBestMethod(const std::vector<uint8_t>& input) {
    const auto started = std::chrono::steady_clock::now();
    Prediction prediction;

    prediction.entropyBitsPerByte = input.empty() ? 0.0 : entropyOf(input, 0, input.size());
    prediction.repeatRate = repeatRateOf(input);

    if (prediction.repeatRate < kRepeatThreshold) {
        prediction.predicted = "huffman";
        prediction.rule = "Only " + percent(prediction.repeatRate) +
                          " of the file repeats within 32 KB (under 10%), so a dictionary stage has "
                          "little to find; Huffman coding alone is predicted to win.";
    } else {
        prediction.predicted = "hybrid";
        prediction.rule = percent(prediction.repeatRate) +
                          " of the file repeats within 32 KB (10% or more), so removing repeats pays "
                          "off, and Huffman-coding what LZ77 leaves is predicted to beat either alone.";
    }

    prediction.blocks = (input.size() + kBlockBytes - 1) / kBlockBytes;
    if (prediction.blocks > 0) {
        prediction.blockEntropyMin = 8.0;
        prediction.blockEntropyMax = 0.0;
        for (size_t start = 0; start < input.size(); start += kBlockBytes) {
            const double entropy = entropyOf(input, start, std::min(input.size(), start + kBlockBytes));
            prediction.blockEntropyMin = std::min(prediction.blockEntropyMin, entropy);
            prediction.blockEntropyMax = std::max(prediction.blockEntropyMax, entropy);
        }
    }
    const double spread = prediction.blockEntropyMax - prediction.blockEntropyMin;
    if (prediction.blocks > 0 && prediction.blockEntropyMax >= kRandomLooking) {
        prediction.adaptiveExpectedToHelp = true;
        prediction.adaptiveRule = "At least one block looks random (" + bits(prediction.blockEntropyMax) +
                                  " bits per byte, 7.9 or more). Storing it as it is costs 5 bytes, "
                                  "less than any method adds to random data, so a per-block choice is "
                                  "expected to help.";
    } else if (prediction.blocks < 2) {
        prediction.adaptiveExpectedToHelp = false;
        prediction.adaptiveRule =
            "The file is a single 64 KB block that does not look random, so a per-block choice is "
            "the same as one choice for the whole file plus 5 bytes of framing; it is not expected "
            "to help.";
    } else if (spread >= kSpreadThreshold) {
        prediction.adaptiveExpectedToHelp = true;
        prediction.adaptiveRule = "Block entropy ranges from " + bits(prediction.blockEntropyMin) + " to " +
                                  bits(prediction.blockEntropyMax) +
                                  " bits per byte (2 or more apart), so different parts look like "
                                  "different kinds of data; a per-block choice is expected to help.";
    } else {
        prediction.adaptiveExpectedToHelp = false;
        prediction.adaptiveRule = "Block entropy only ranges from " + bits(prediction.blockEntropyMin) +
                                  " to " + bits(prediction.blockEntropyMax) +
                                  " bits per byte (under 2 apart), and no block looks random, so the "
                                  "file looks like one kind of data throughout; a per-block choice is "
                                  "not expected to help.";
    }

    prediction.predictMs =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
    return prediction;
}

}  // namespace clab
