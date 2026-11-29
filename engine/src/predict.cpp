// The best-method predictor. See predict.hpp for what it is for.
//
// Rule 1, which single method wins. Four cheap facts about the file (byte
// entropy, how much of it repeats within 32 KB, how much of it is text, how
// much is zero bytes) go through a small decision tree trained by
// scripts/train-predictor.mjs on public test files (the Silesia corpus and a
// set of everyday files: images, archives, fonts, code, JSON). The tree is
// built to lose as few bytes as possible, and it was tested on files it had
// not seen; docs/PREDICTOR_TRAINING.md has the numbers. It replaced a
// hand-written rule (under 10% repeats means Huffman, otherwise LZ77 +
// Huffman), which did worse on those unseen files.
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
// The thresholds of rule 2 (2 bits of spread, 7.9 bits) come from reasoning
// about the methods, not from fitting numbers to results, but the rules were
// checked against the built-in samples while they were written (the random-
// block rule was added after those runs showed storing pays off). So the fair
// test of them is files that played no part in writing them, which is what
// the dashboard's "your uploads only" accuracy counts.

#include "predict.hpp"

#include "predictor_model.hpp"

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

const char* adaptiveMethodId(uint8_t method) {
    switch (method) {
        case 0: return "stored";
        case 1: return "huffman";
        case 2: return "lzw";
        case 3: return "lz77";
        default: return "hybrid";
    }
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

    WindowFeatures whole;
    if (!input.empty()) whole = windowFeatures(input, input.size()).front();
    prediction.entropyBitsPerByte = whole.entropy;
    prediction.repeatRate = whole.repeatRate;
    prediction.textShare = whole.textShare;
    prediction.zeroShare = whole.zeroShare;
    prediction.predicted = adaptiveMethodId(predictWindowMethod(whole));
    prediction.rule = explainWindowMethod(whole);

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

std::vector<WindowFeatures> windowFeatures(const std::vector<uint8_t>& input, size_t windowBytes) {
    std::vector<WindowFeatures> windows;
    if (windowBytes == 0) return windows;
    const size_t n = input.size();
    for (size_t start = 0; start < n; start += windowBytes) {
        WindowFeatures window;
        window.start = start;
        window.bytes = std::min(windowBytes, n - start);
        windows.push_back(window);
    }

    // Byte statistics, one window at a time.
    for (WindowFeatures& window : windows) {
        std::array<uint64_t, 256> counts{};
        for (size_t i = window.start; i < window.start + window.bytes; ++i) ++counts[input[i]];
        const double total = static_cast<double>(window.bytes);
        uint64_t text = counts['\t'] + counts['\n'] + counts['\r'];
        for (int value = 32; value < 127; ++value) text += counts[static_cast<size_t>(value)];
        double entropy = 0.0;
        for (const uint64_t count : counts) {
            if (count == 0) continue;
            const double probability = static_cast<double>(count) / total;
            entropy -= probability * std::log2(probability);
        }
        window.entropy = entropy;
        window.textShare = static_cast<double>(text) / total;
        window.zeroShare = static_cast<double>(counts[0]) / total;
    }

    // Repeats: the same greedy scan as repeatRateOf, over the whole input, with
    // each covered byte credited to the window it lies in.
    std::vector<size_t> covered(windows.size(), 0);
    std::vector<int64_t> lastSeen(size_t{1} << kHashBits, -1);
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
            for (size_t at = i; at < i + length;) {
                const size_t window = at / windowBytes;
                const size_t end = std::min(i + length, (window + 1) * windowBytes);
                covered[window] += end - at;
                at = end;
            }
            i += length;
        } else {
            ++i;
        }
    }
    for (size_t w = 0; w < windows.size(); ++w) {
        windows[w].repeatRate = static_cast<double>(covered[w]) / static_cast<double>(windows[w].bytes);
    }
    return windows;
}

namespace {

double featureValue(const WindowFeatures& features, int feature) {
    switch (feature) {
        case 0: return features.entropy;
        case 1: return features.repeatRate;
        case 2: return features.textShare;
        default: return features.zeroShare;
    }
}

const char* methodName(uint8_t method) {
    switch (method) {
        case 0: return "storing it as it is";
        case 1: return "Huffman coding";
        case 2: return "LZW";
        case 3: return "LZ77";
        default: return "LZ77 + Huffman";
    }
}

std::string describeTest(int feature, double value, double threshold, bool below) {
    char text[160];
    switch (feature) {
        case 0:
            std::snprintf(text, sizeof(text), "entropy %.2f bits per byte is %s %.2f", value,
                          below ? "under" : "at least", threshold);
            break;
        case 1:
            std::snprintf(text, sizeof(text), "%.1f%% of it repeats, %s %.1f%%", value * 100.0,
                          below ? "under" : "at least", threshold * 100.0);
            break;
        case 2:
            std::snprintf(text, sizeof(text), "%.1f%% of it is text, %s %.1f%%", value * 100.0,
                          below ? "under" : "at least", threshold * 100.0);
            break;
        default:
            std::snprintf(text, sizeof(text), "%.1f%% of it is zero bytes, %s %.1f%%", value * 100.0,
                          below ? "under" : "at least", threshold * 100.0);
            break;
    }
    return text;
}

}  // namespace

uint8_t predictWindowMethod(const WindowFeatures& features) {
    int16_t node = 0;
    while (kPredictorTree[node].feature >= 0) {
        const PredictorNode& test = kPredictorTree[node];
        node = featureValue(features, test.feature) < test.threshold ? test.left : test.right;
    }
    return kPredictorTree[node].method;
}

std::string explainWindowMethod(const WindowFeatures& features) {
    std::string because;
    int16_t node = 0;
    while (kPredictorTree[node].feature >= 0) {
        const PredictorNode& test = kPredictorTree[node];
        const double value = featureValue(features, test.feature);
        const bool below = value < test.threshold;
        because += (because.empty() ? "" : ", and ") + describeTest(test.feature, value, test.threshold, below);
        node = below ? test.left : test.right;
    }
    const std::string choice = methodName(kPredictorTree[node].method);
    if (because.empty()) {
        return std::string("Trained on ") + kPredictorTrainedOn +
               ", the tree asks no questions: on those files none of the four facts picked out a "
               "better choice than " + choice + ", so it always picks it.";
    }
    return "Because " + because + ", the trained tree picks " + choice + ".";
}

}  // namespace clab
