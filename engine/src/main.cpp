// Command line front end for the compression engine.
//
// The API server shells out to this binary, so the contract is deliberately
// narrow: one JSON object on stdout, a non-zero exit status and a message on
// stderr if something went wrong. It is also usable on its own, which is the
// quickest way to check a result the dashboard shows.
//
//   compression-engine analyze <file>                  measure all three codecs
//   compression-engine compress <algo> <in> <out>      write a compressed file
//   compression-engine decompress <algo> <in> <out>    restore a compressed file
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
#include "codecs.hpp"
#include "json_writer.hpp"

namespace {

constexpr const char* kEngineVersion = "1.0.0";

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
    if (!measurement.error.empty()) {
        json.field("error", measurement.error);
    }
    json.endObject();
}

int runAnalyze(const std::string& path) {
    const std::vector<uint8_t> input = readFile(path);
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
    json.key("histogram");
    json.beginArray();
    for (const uint64_t count : profile.histogram) {
        json.value(static_cast<unsigned long long>(count));
    }
    json.endArray();
    json.endObject();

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

std::vector<uint8_t> compressWith(const std::string& algorithm,
                                  const std::vector<uint8_t>& input) {
    if (algorithm == "huffman") return clab::huffmanCompress(input);
    if (algorithm == "lzw") return clab::lzwCompress(input);
    if (algorithm == "lz77") return clab::lz77Compress(input);
    throw std::runtime_error("unknown algorithm: " + algorithm);
}

std::vector<uint8_t> decompressWith(const std::string& algorithm,
                                    const std::vector<uint8_t>& input) {
    if (algorithm == "huffman") return clab::huffmanDecompress(input);
    if (algorithm == "lzw") return clab::lzwDecompress(input);
    if (algorithm == "lz77") return clab::lz77Decompress(input);
    throw std::runtime_error("unknown algorithm: " + algorithm);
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
              << "  compression-engine compress <huffman|lzw|lz77> <input> <output>\n"
              << "  compression-engine decompress <huffman|lzw|lz77> <input> <output>\n"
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
