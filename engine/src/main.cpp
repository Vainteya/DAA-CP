// Command line front end for the compression engine.
//
// The API server shells out to this binary, so the contract is deliberately
// narrow: one JSON object on stdout, a non-zero exit status and a message on
// stderr if something went wrong. It is also usable on its own, which is the
// quickest way to check a result the dashboard shows.
//
//   compression-engine analyze <file>                  predict the winner, then measure every codec
//   compression-engine compress <algo> <in> <out>      write a compressed file
//   compression-engine decompress <algo> <in> <out>    restore a compressed file
//   compression-engine pack <algo> <in> <out> [name]   write a self-contained .clab file
//   compression-engine unpack <in> <out> [max-bytes]   restore a .clab file, checking its CRC
//   compression-engine generate <kind> <bytes> <seed> <out>
//                                                      write test data for the samples
//   compression-engine trace <algo> <file>             every step on a short input
//   compression-engine blockstats <file> <window-bytes>
//                                                      per window: features and every method's size,
//                                                      one JSON line each (training data for the predictor)
//   compression-engine segment <file> <split-bytes> [min-part-bytes]
//                                                      where the smart codec would cut, and every
//                                                      method's size on each part, one JSON line each
//   compression-engine selftest                        round-trip the codecs
//   compression-engine version

#include <cstdint>
#include <fstream>
#include <iostream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "analysis.hpp"
#include "archive.hpp"
#include "codecs.hpp"
#include "generate.hpp"
#include "json_writer.hpp"
#include "predict.hpp"
#include "registry.hpp"
#include "trace.hpp"

namespace {

constexpr const char* kEngineVersion = "1.3.0";

// Largest file `unpack` will restore unless told otherwise.
constexpr uint64_t kDefaultRestoreLimit = 1ull << 30;

std::vector<uint8_t> readFile(const std::string& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) {
        throw std::runtime_error("cannot open file for reading: " + path);
    }
    return std::vector<uint8_t>(std::istreambuf_iterator<char>(stream),
                                std::istreambuf_iterator<char>());
}

void writeFile(const std::string& path, const std::vector<uint8_t>& data) {
    std::ofstream stream(path, std::ios::binary);
    if (!stream) {
        throw std::runtime_error("cannot open file for writing: " + path);
    }
    if (!data.empty()) {
        stream.write(reinterpret_cast<const char*>(data.data()),
                     static_cast<std::streamsize>(data.size()));
    }
    if (!stream) {
        throw std::runtime_error("failed while writing: " + path);
    }
}

void printMeasurement(clab::JsonWriter& json, const clab::AlgorithmMeasurement& measurement) {
    json.beginObject();
    json.field("id", measurement.id);
    json.field("name", measurement.name);
    json.field("originalBytes", static_cast<unsigned long long>(measurement.originalBytes));
    json.field("compressedBytes", static_cast<unsigned long long>(measurement.compressedBytes));
    json.field("compressionRatio", measurement.compressionRatio);
    json.field("spaceSavingPercent", measurement.spaceSavingPercent);
    json.field("compressMs", measurement.compressMs);
    json.field("decompressMs", measurement.decompressMs);
    json.field("compressThroughputMBps", measurement.compressThroughputMBps);
    json.field("decompressThroughputMBps", measurement.decompressThroughputMBps);
    json.field("lossless", measurement.lossless);
    json.field("compressRuns", static_cast<unsigned long long>(measurement.compressRuns));
    json.field("decompressRuns", static_cast<unsigned long long>(measurement.decompressRuns));
    json.key("details");
    json.raw(measurement.detailsJson);
    if (!measurement.blocksJson.empty()) {
        json.key("blocks");
        json.raw(measurement.blocksJson);
    }
    if (!measurement.partsJson.empty()) {
        json.key("parts");
        json.raw(measurement.partsJson);
    }
    if (!measurement.error.empty()) {
        json.field("error", measurement.error);
    }
    json.endObject();
}

void printPrediction(clab::JsonWriter& json, const clab::Prediction& prediction) {
    json.beginObject();
    json.field("predicted", prediction.predicted);
    json.field("rule", prediction.rule);
    json.field("repeatRate", prediction.repeatRate);
    json.field("entropyBitsPerByte", prediction.entropyBitsPerByte);
    json.field("textShare", prediction.textShare);
    json.field("zeroShare", prediction.zeroShare);
    json.field("blocks", static_cast<unsigned long long>(prediction.blocks));
    json.field("blockEntropyMin", prediction.blockEntropyMin);
    json.field("blockEntropyMax", prediction.blockEntropyMax);
    json.field("adaptiveExpectedToHelp", prediction.adaptiveExpectedToHelp);
    json.field("adaptiveRule", prediction.adaptiveRule);
    json.field("predictMs", prediction.predictMs);
    json.endObject();
}

int runAnalyze(const std::string& path) {
    const std::vector<uint8_t> input = readFile(path);
    // The prediction is made first, from the bytes alone, so nothing it says
    // can have been influenced by the measurements that follow.
    const clab::Prediction prediction = clab::predictBestMethod(input);
    const clab::FileProfile profile = clab::profileBuffer(input);

    clab::JsonWriter json;
    json.beginObject();
    json.field("engineVersion", std::string(kEngineVersion));

    json.key("file");
    json.beginObject();
    json.field("bytes", static_cast<unsigned long long>(profile.bytes));
    json.field("distinctByteValues", static_cast<unsigned long long>(profile.distinctByteValues));
    json.field("shannonEntropyBitsPerByte", profile.shannonEntropyBitsPerByte);
    json.field("entropyFloorBytes", static_cast<unsigned long long>(profile.entropyFloorBytes));
    json.field("order1ModelBytes", static_cast<unsigned long long>(profile.order1ModelBytes));
    json.field("order2ModelBytes", static_cast<unsigned long long>(profile.order2ModelBytes));
    json.key("histogram");
    json.beginArray();
    for (const uint64_t count : profile.histogram) {
        json.value(static_cast<unsigned long long>(count));
    }
    json.endArray();
    json.endObject();

    json.key("prediction");
    printPrediction(json, prediction);

    json.key("algorithms");
    json.beginArray();
    for (const std::string& id : clab::algorithmIds()) {
        printMeasurement(json, clab::measureAlgorithm(id, input));
    }
    json.endArray();
    json.endObject();

    std::cout << json.str() << std::endl;
    return 0;
}

using clab::compressWith;
using clab::decompressWith;

// One JSON line per window: the predictor's four features, what the tree
// predicts, and the real size of the window compressed alone by each method.
// scripts/train-predictor.mjs reads this to train and test the tree.
int runBlockStats(const std::string& path, size_t windowBytes) {
    if (windowBytes == 0) throw std::runtime_error("window-bytes must be greater than 0");
    const std::vector<uint8_t> input = readFile(path);
    for (const clab::WindowFeatures& window : clab::windowFeatures(input, windowBytes)) {
        const std::vector<uint8_t> block(input.begin() + static_cast<std::ptrdiff_t>(window.start),
                                         input.begin() + static_cast<std::ptrdiff_t>(window.start + window.bytes));
        clab::JsonWriter json;
        json.beginObject();
        json.field("start", static_cast<unsigned long long>(window.start));
        json.field("bytes", static_cast<unsigned long long>(window.bytes));
        json.field("entropy", window.entropy);
        json.field("repeatRate", window.repeatRate);
        json.field("textShare", window.textShare);
        json.field("zeroShare", window.zeroShare);
        json.field("predicted", std::string(clab::adaptiveBlockMethodId(clab::predictWindowMethod(window))));
        json.key("sizes");
        json.beginObject();
        json.field("stored", static_cast<unsigned long long>(block.size()));
        json.field("huffman", static_cast<unsigned long long>(clab::huffmanCompress(block).size()));
        json.field("lzw", static_cast<unsigned long long>(clab::lzwCompress(block).size()));
        json.field("lz77", static_cast<unsigned long long>(clab::lz77Compress(block).size()));
        json.field("hybrid", static_cast<unsigned long long>(clab::hybridCompress(block).size()));
        json.endObject();
        json.endObject();
        std::cout << json.str() << "\n";
    }
    return 0;
}

// One JSON line per part the smart codec would cut the file into at this
// split threshold, with the real size of that part under each method, so
// scripts/train-predictor.mjs can measure a threshold without guessing.
int runSegment(const std::string& path, double splitSavingBytes, size_t minPartBytes) {
    const std::vector<uint8_t> input = readFile(path);
    for (const clab::SmartPart& part : clab::planSmartParts(input, splitSavingBytes, minPartBytes)) {
        const std::vector<uint8_t> bytes(input.begin() + static_cast<std::ptrdiff_t>(part.start),
                                         input.begin() + static_cast<std::ptrdiff_t>(part.start + part.originalBytes));
        clab::JsonWriter json;
        json.beginObject();
        json.field("start", static_cast<unsigned long long>(part.start));
        json.field("bytes", static_cast<unsigned long long>(part.originalBytes));
        json.field("entropy", part.features.entropy);
        json.field("repeatRate", part.features.repeatRate);
        json.field("textShare", part.features.textShare);
        json.field("zeroShare", part.features.zeroShare);
        json.field("predicted", std::string(clab::adaptiveBlockMethodId(part.predicted)));
        json.key("sizes");
        json.beginObject();
        json.field("stored", static_cast<unsigned long long>(bytes.size()));
        json.field("huffman", static_cast<unsigned long long>(clab::huffmanCompress(bytes).size()));
        json.field("lzw", static_cast<unsigned long long>(clab::lzwCompress(bytes).size()));
        json.field("lz77", static_cast<unsigned long long>(clab::lz77Compress(bytes).size()));
        json.field("hybrid", static_cast<unsigned long long>(clab::hybridCompress(bytes).size()));
        json.endObject();
        json.endObject();
        std::cout << json.str() << "\n";
    }
    return 0;
}

void printArchiveInfo(const clab::ArchiveInfo& info, bool verified) {
    clab::JsonWriter json;
    json.beginObject();
    json.field("method", info.method);
    json.field("originalName", info.originalName);
    json.field("originalBytes", static_cast<unsigned long long>(info.originalBytes));
    json.field("payloadBytes", static_cast<unsigned long long>(info.payloadBytes));
    json.field("archiveBytes", static_cast<unsigned long long>(info.archiveBytes));
    json.field("crc32", static_cast<unsigned long long>(info.crc32));
    json.field("verified", verified);
    json.endObject();
    std::cout << json.str() << std::endl;
}

uint64_t parseCount(const std::string& text, const char* what) {
    size_t consumed = 0;
    unsigned long long value = 0;
    try {
        value = std::stoull(text, &consumed);
    } catch (const std::exception&) {
        consumed = 0;
    }
    if (consumed != text.size() || text.empty()) {
        throw std::runtime_error(std::string(what) + " must be a whole number, got \"" + text + "\"");
    }
    return value;
}

// A deterministic pseudo-random generator, so a failing self-test can be
// reproduced exactly. Not used for anything that needs real randomness.
uint32_t nextRandom(uint32_t& state) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    return state;
}

std::vector<std::pair<std::string, std::vector<uint8_t>>> selfTestCases() {
    std::vector<std::pair<std::string, std::vector<uint8_t>>> cases;

    cases.emplace_back("empty file", std::vector<uint8_t>{});
    cases.emplace_back("one byte", std::vector<uint8_t>{0x41});
    cases.emplace_back("two bytes", std::vector<uint8_t>{0x00, 0xFF});
    cases.emplace_back("one symbol repeated", std::vector<uint8_t>(5000, 0x7A));

    std::vector<uint8_t> everyByteValue(256);
    for (int i = 0; i < 256; ++i) everyByteValue[static_cast<size_t>(i)] = static_cast<uint8_t>(i);
    cases.emplace_back("every byte value once", everyByteValue);

    // Exercises the LZW case where the encoder uses a dictionary entry one
    // step before the decoder can learn it.
    std::vector<uint8_t> runPattern;
    for (int i = 0; i < 600; ++i) runPattern.push_back('a');
    for (int i = 0; i < 600; ++i) runPattern.push_back('b');
    runPattern.insert(runPattern.end(), {'a', 'b', 'a', 'b', 'a', 'b', 'a'});
    cases.emplace_back("long runs then alternation", runPattern);

    std::string prose;
    while (prose.size() < 60000) {
        prose +=
            "the quick brown fox jumps over the lazy dog while the lazy dog sleeps on. ";
    }
    cases.emplace_back("repetitive prose",
                       std::vector<uint8_t>(prose.begin(), prose.end()));

    std::vector<uint8_t> incompressible(400000);
    uint32_t state = 0x12345678u;
    for (size_t i = 0; i < incompressible.size(); ++i) {
        incompressible[i] = static_cast<uint8_t>(nextRandom(state) & 0xFFu);
    }
    cases.emplace_back("incompressible noise", incompressible);

    // Large and varied enough that LZW fills its 16-bit dictionary and has to
    // reset at least once.
    std::vector<uint8_t> dictionaryFiller;
    dictionaryFiller.reserve(2000000);
    state = 0x9E3779B9u;
    while (dictionaryFiller.size() < 2000000) {
        const uint32_t value = nextRandom(state);
        const size_t runLength = 1 + (value % 5);
        const uint8_t byte = static_cast<uint8_t>((value >> 8) & 0xFFu);
        for (size_t i = 0; i < runLength; ++i) dictionaryFiller.push_back(byte);
    }
    cases.emplace_back("two megabytes of mixed runs", dictionaryFiller);

    // Prose, then noise, then a partial block: the adaptive codec should pick
    // a different method for different blocks, including storing the noise.
    std::vector<uint8_t> mixedBlocks(prose.begin(), prose.end());
    mixedBlocks.resize(150000, ' ');
    state = 0x2545F491u;
    for (size_t i = 0; i < 70000; ++i) mixedBlocks.push_back(static_cast<uint8_t>(nextRandom(state) & 0xFFu));
    cases.emplace_back("text, noise and a partial block", mixedBlocks);

    // Noise, text, noise, with edges that do not fall on 16 KB windows: the
    // smart codec should cut near each change and store the noise parts.
    std::vector<uint8_t> noiseTextNoise;
    state = 0x7F4A7C15u;
    for (size_t i = 0; i < 90001; ++i) noiseTextNoise.push_back(static_cast<uint8_t>(nextRandom(state) & 0xFFu));
    noiseTextNoise.insert(noiseTextNoise.end(), prose.begin(), prose.end());
    noiseTextNoise.insert(noiseTextNoise.end(), prose.begin(), prose.end());
    for (size_t i = 0; i < 50003; ++i) noiseTextNoise.push_back(static_cast<uint8_t>(nextRandom(state) & 0xFFu));
    cases.emplace_back("noise, text, noise", noiseTextNoise);

    return cases;
}

int runSelfTest() {
    int failures = 0;
    for (const auto& testCase : selfTestCases()) {
        for (const std::string& algorithm : clab::algorithmIds()) {
            try {
                const std::vector<uint8_t> compressed = compressWith(algorithm, testCase.second);
                const std::vector<uint8_t> restored = decompressWith(algorithm, compressed);
                if (restored != testCase.second) {
                    std::cout << "FAIL  " << algorithm << " / " << testCase.first
                              << ": restored " << restored.size() << " bytes, expected "
                              << testCase.second.size() << '\n';
                    ++failures;
                    continue;
                }
                std::cout << "ok    " << algorithm << " / " << testCase.first << "  ("
                          << testCase.second.size() << " -> " << compressed.size() << " bytes)\n";
            } catch (const std::exception& failure) {
                std::cout << "FAIL  " << algorithm << " / " << testCase.first << ": "
                          << failure.what() << '\n';
                ++failures;
            }
        }
    }

    // The downloadable format: every codec, packed and unpacked, with the
    // checksum verified on the way back.
    for (const auto& testCase : selfTestCases()) {
        for (const std::string& algorithm : clab::algorithmIds()) {
            try {
                const std::vector<uint8_t> archive =
                    clab::packArchive(algorithm, "case.bin", testCase.second, nullptr);
                clab::ArchiveInfo info;
                const std::vector<uint8_t> restored =
                    clab::unpackArchive(archive, &info, kDefaultRestoreLimit);
                if (restored != testCase.second || info.method != algorithm) {
                    std::cout << "FAIL  archive " << algorithm << " / " << testCase.first << '\n';
                    ++failures;
                    continue;
                }
                std::cout << "ok    archive " << algorithm << " / " << testCase.first << '\n';
            } catch (const std::exception& failure) {
                std::cout << "FAIL  archive " << algorithm << " / " << testCase.first << ": "
                          << failure.what() << '\n';
                ++failures;
            }
        }
    }

    // A corrupted archive must be refused, not restored to the wrong bytes.
    {
        std::vector<uint8_t> original(5000);
        for (size_t i = 0; i < original.size(); ++i) original[i] = static_cast<uint8_t>(i * 7);
        std::vector<uint8_t> archive = clab::packArchive("hybrid", "x", original, nullptr);
        archive[archive.size() / 2] ^= 0x10u;
        bool refused = false;
        try {
            clab::unpackArchive(archive, nullptr, kDefaultRestoreLimit);
        } catch (const std::exception&) {
            refused = true;
        }
        std::cout << (refused ? "ok    " : "FAIL  ") << "corrupted archive is refused\n";
        if (!refused) ++failures;
    }

    // Traces must reproduce the engine's own output bit for bit.
    const std::vector<std::string> traceInputs = {
        "ABRACADABRA", "A", "AB", "AAAAAAAAAAAAAAAAAAAAAAAA", "TOBEORNOTTOBEORTOBEORNOT",
        "the quick brown fox jumps over the lazy dog", "abababababababab", "mississippi"};
    for (const std::string& text : traceInputs) {
        const std::vector<uint8_t> input(text.begin(), text.end());
        for (const std::string& algorithm : {std::string("huffman"), std::string("lzw"), std::string("lz77")}) {
            const std::string trace = clab::traceAlgorithm(algorithm, input);
            const bool matches = trace.find("\"engineMatch\":true") != std::string::npos &&
                                 trace.find("\"roundTrip\":true") != std::string::npos;
            std::cout << (matches ? "ok    " : "FAIL  ") << "trace " << algorithm << " / \"" << text
                      << "\"\n";
            if (!matches) ++failures;
        }
    }

    if (failures == 0) {
        std::cout << "\nall round-trips passed\n";
        return 0;
    }
    std::cout << "\n" << failures << " round-trip(s) failed\n";
    return 1;
}

void printUsage() {
    std::cerr << "usage:\n"
              << "  compression-engine analyze <file>\n"
              << "  compression-engine compress <huffman|lzw|lz77|hybrid|adaptive|smart> <input> <output>\n"
              << "  compression-engine decompress <huffman|lzw|lz77|hybrid|adaptive|smart> <input> <output>\n"
              << "  compression-engine pack <algorithm> <input> <output.clab> [original-name]\n"
              << "  compression-engine unpack <input.clab> <output> [max-bytes]\n"
              << "  compression-engine generate <text|repetitive|random> <bytes> <seed> <output>\n"
              << "  compression-engine trace <huffman|lzw|lz77> <input>\n"
              << "  compression-engine blockstats <input> <window-bytes>\n"
              << "  compression-engine segment <input> <split-bytes> [min-part-bytes]\n"
              << "  compression-engine selftest\n"
              << "  compression-engine version\n";
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        printUsage();
        return 2;
    }

    const std::string command = argv[1];
    try {
        if (command == "analyze" && argc == 3) {
            return runAnalyze(argv[2]);
        }
        if (command == "compress" && argc == 5) {
            writeFile(argv[4], compressWith(argv[2], readFile(argv[3])));
            return 0;
        }
        if (command == "decompress" && argc == 5) {
            writeFile(argv[4], decompressWith(argv[2], readFile(argv[3])));
            return 0;
        }
        if (command == "pack" && (argc == 5 || argc == 6)) {
            clab::ArchiveInfo info;
            const std::string name = argc == 6 ? argv[5] : std::string("restored");
            writeFile(argv[4], clab::packArchive(argv[2], name, readFile(argv[3]), &info));
            printArchiveInfo(info, false);
            return 0;
        }
        if (command == "unpack" && (argc == 4 || argc == 5)) {
            const uint64_t limit = argc == 5 ? parseCount(argv[4], "max-bytes") : kDefaultRestoreLimit;
            clab::ArchiveInfo info;
            writeFile(argv[3], clab::unpackArchive(readFile(argv[2]), &info, limit));
            printArchiveInfo(info, true);
            return 0;
        }
        if (command == "generate" && argc == 6) {
            writeFile(argv[5], clab::generateData(argv[2], static_cast<size_t>(parseCount(argv[3], "bytes")),
                                                  parseCount(argv[4], "seed")));
            return 0;
        }
        if (command == "trace" && argc == 4) {
            std::cout << clab::traceAlgorithm(argv[2], readFile(argv[3])) << std::endl;
            return 0;
        }
        if (command == "blockstats" && argc == 4) {
            return runBlockStats(argv[2], static_cast<size_t>(parseCount(argv[3], "window-bytes")));
        }
        if (command == "segment" && (argc == 4 || argc == 5)) {
            const size_t minPart = argc == 5 ? static_cast<size_t>(parseCount(argv[4], "min-part-bytes"))
                                             : clab::kDefaultMinPartBytes;
            return runSegment(argv[2], static_cast<double>(parseCount(argv[3], "split-bytes")), minPart);
        }
        if (command == "selftest" && argc == 2) {
            return runSelfTest();
        }
        if (command == "version" || command == "--version") {
            std::cout << kEngineVersion << std::endl;
            return 0;
        }
    } catch (const std::exception& failure) {
        std::cerr << "error: " << failure.what() << std::endl;
        return 1;
    }

    printUsage();
    return 2;
}
