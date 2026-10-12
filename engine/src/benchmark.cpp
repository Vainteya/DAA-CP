#include "benchmark.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <functional>
#include <stdexcept>

#include "codecs.hpp"
#include "generate.hpp"
#include "json_writer.hpp"
#include "registry.hpp"

namespace clab {
namespace {

using Clock = std::chrono::steady_clock;

// One trial repeats the work until it has run for at least this long, so a
// 1 KB input (microseconds per pass) is not timed against the clock's
// resolution. Several trials are taken per point and the median reported,
// which is robust to the odd trial that an interrupt or a page fault slowed.
constexpr double kTrialBudgetMs = 20.0;
constexpr int kMaxPassesPerTrial = 2000;
constexpr int kMinTrials = 3;
constexpr int kMaxTrials = 5;
// Once a point has had its minimum trials, it stops when it has used this
// much time, so the 10 MB points cost seconds rather than tens of seconds.
constexpr double kPointBudgetMs = 600.0;

struct TimingSummary {
    double medianMs = 0.0;
    double minMs = 0.0;
    double maxMs = 0.0;
    int trials = 0;
    int passesPerTrial = 0;
};

double elapsedMs(Clock::time_point since) {
    return std::chrono::duration<double, std::milli>(Clock::now() - since).count();
}

// `onePassMs` is how long one untimed warm-up pass took. It sets the number
// of passes per trial, so every trial does the same amount of work and the
// trials are comparable with each other.
TimingSummary timeWork(const std::function<void()>& work, double onePassMs) {
    onePassMs = std::max(onePassMs, 1e-6);
    const int passes = std::clamp(static_cast<int>(kTrialBudgetMs / onePassMs) + 1, 1, kMaxPassesPerTrial);

    std::vector<double> perPassMs;
    double spentMs = 0.0;
    while (static_cast<int>(perPassMs.size()) < kMaxTrials) {
        const Clock::time_point start = Clock::now();
        for (int pass = 0; pass < passes; ++pass) work();
        const double trialMs = elapsedMs(start);
        spentMs += trialMs;
        perPassMs.push_back(trialMs / passes);
        if (static_cast<int>(perPassMs.size()) >= kMinTrials && spentMs >= kPointBudgetMs) break;
    }

    std::vector<double> sorted = perPassMs;
    std::sort(sorted.begin(), sorted.end());
    TimingSummary summary;
    const size_t count = sorted.size();
    summary.medianMs = count % 2 == 1 ? sorted[count / 2] : (sorted[count / 2 - 1] + sorted[count / 2]) / 2.0;
    summary.minMs = sorted.front();
    summary.maxMs = sorted.back();
    summary.trials = static_cast<int>(count);
    summary.passesPerTrial = passes;
    return summary;
}

// Written in microseconds: the JSON writer prints six decimals, and a tree
// build over a few symbols takes well under a microsecond.
void writeTiming(JsonWriter& json, const std::string& name, const TimingSummary& timing) {
    json.key(name);
    json.beginObject();
    json.field("medianUs", timing.medianMs * 1000.0);
    json.field("minUs", timing.minMs * 1000.0);
    json.field("maxUs", timing.maxMs * 1000.0);
    json.field("trials", static_cast<unsigned long long>(timing.trials));
    json.field("passesPerTrial", static_cast<unsigned long long>(timing.passesPerTrial));
    json.endObject();
}

// Alphabet sizes for the tree experiment: roughly evenly spaced on a log
// scale from 2 to 256 symbols.
const std::vector<unsigned>& treeSymbolCounts() {
    static const std::vector<unsigned> counts = {2, 3, 4, 6, 8, 11, 16, 23, 32, 45, 64, 91, 128, 181, 256};
    return counts;
}

}  // namespace

std::vector<size_t> benchmarkSizes(size_t maxBytes) {
    std::vector<size_t> sizes;
    for (size_t size = 1024; size <= maxBytes; size *= 2) sizes.push_back(size);
    if (sizes.back() != maxBytes) {
        // A doubling step within 1.5x of the maximum adds a point that tells
        // you nothing the maximum does not, at the cost of the most expensive
        // measurement in the run, so it is replaced by the maximum.
        if (sizes.size() > 1 && sizes.back() * 3 > maxBytes * 2) sizes.pop_back();
        sizes.push_back(maxBytes);
    }
    return sizes;
}

void runBenchmark(const BenchmarkOptions& options, std::ostream& out) {
    if (!isKnownDataKind(options.dataKind)) {
        throw std::runtime_error("unknown data kind: " + options.dataKind);
    }
    if (options.maxBytes < 1024) {
        throw std::runtime_error("the largest benchmark size must be at least 1024 bytes");
    }
    for (const std::string& id : options.algorithms) {
        if (!isKnownAlgorithm(id)) throw std::runtime_error("unknown algorithm: " + id);
    }

    const std::vector<size_t> sizes = benchmarkSizes(options.maxBytes);
    const bool treeExperiment =
        options.includeTreeExperiment &&
        std::find(options.algorithms.begin(), options.algorithms.end(), "huffman") != options.algorithms.end();

    {
        JsonWriter json;
        json.beginObject();
        json.field("type", std::string("plan"));
        json.field("dataKind", options.dataKind);
        json.field("seed", static_cast<unsigned long long>(options.seed));
        json.key("sizes");
        json.beginArray();
        for (const size_t size : sizes) json.value(static_cast<unsigned long long>(size));
        json.endArray();
        json.key("algorithms");
        json.beginArray();
        for (const std::string& id : options.algorithms) json.value(id);
        json.endArray();
        json.key("treeSymbolCounts");
        json.beginArray();
        if (treeExperiment) {
            for (const unsigned count : treeSymbolCounts()) json.value(static_cast<unsigned long long>(count));
        }
        json.endArray();
        json.endObject();
        out << json.str() << std::endl;
    }

    // One buffer of the largest size; every smaller input is a prefix of it.
    const std::vector<uint8_t> data = generateData(options.dataKind, options.maxBytes, options.seed);

    for (const size_t size : sizes) {
        const std::vector<uint8_t> input(data.begin(), data.begin() + static_cast<std::ptrdiff_t>(size));
        for (const std::string& id : options.algorithms) {
            // The warm-up passes produce the output that is verified, and
            // their times calibrate the timed trials that follow.
            Clock::time_point start = Clock::now();
            const std::vector<uint8_t> compressed = compressWith(id, input);
            const double compressWarmUpMs = elapsedMs(start);
            start = Clock::now();
            const bool lossless = decompressWith(id, compressed) == input;
            const double decompressWarmUpMs = elapsedMs(start);

            const TimingSummary compressTiming =
                timeWork([&] { compressWith(id, input); }, compressWarmUpMs);
            const TimingSummary decompressTiming =
                timeWork([&] { decompressWith(id, compressed); }, decompressWarmUpMs);

            JsonWriter json;
            json.beginObject();
            json.field("type", std::string("point"));
            json.field("algorithm", id);
            json.field("bytes", static_cast<unsigned long long>(size));
            json.field("compressedBytes", static_cast<unsigned long long>(compressed.size()));
            json.field("lossless", lossless);
            writeTiming(json, "compress", compressTiming);
            writeTiming(json, "decompress", decompressTiming);
            json.endObject();
            out << json.str() << std::endl;
        }
    }

    if (treeExperiment) {
        // Weights drawn at random but fixed by the seed; the shape of the
        // tree varies with them, its construction cost should not.
        uint64_t state = options.seed | 1u;
        for (const unsigned symbols : treeSymbolCounts()) {
            std::array<uint64_t, 256> frequencies{};
            for (unsigned symbol = 0; symbol < symbols; ++symbol) {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                frequencies[symbol] = 1 + (state % 100000);
            }
            const Clock::time_point start = Clock::now();
            size_t nodes = huffmanBuildTreeOnly(frequencies);
            const double warmUpMs = elapsedMs(start);
            const TimingSummary timing =
                timeWork([&] { nodes = huffmanBuildTreeOnly(frequencies); }, warmUpMs);

            JsonWriter json;
            json.beginObject();
            json.field("type", std::string("tree-point"));
            json.field("symbols", static_cast<unsigned long long>(symbols));
            json.field("nodes", static_cast<unsigned long long>(nodes));
            writeTiming(json, "build", timing);
            json.endObject();
            out << json.str() << std::endl;
        }
    }

    out << "{\"type\":\"done\"}" << std::endl;
}

}  // namespace clab
