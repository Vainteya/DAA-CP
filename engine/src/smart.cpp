// Smart compression: cut the file where the data changes, and run only the
// method a trained model predicts for each part.
//
// The adaptive codec cuts every 64 KB and tries all four methods on every
// block. That has two costs. It is slow, because each block is compressed
// four times. And on a file that is one kind of data throughout, the fixed
// cuts throw away LZ77's history and make every block store its own Huffman
// tables, so it comes out larger than one method on the whole file.
//
// This codec answers both:
//
// 1. Where to cut. The file is scanned in 16 KB windows, and each window's
//    byte counts are compared with those of the part built up so far. The
//    comparison asks how many bits a byte-frequency code would save by
//    giving the window its own statistics instead of sharing the part's:
//
//        saving = bits(part + window) - bits(part) - bits(window)
//        bits(counts) = sum of count * log2(total / count)
//
//    A new part starts only when that saving is at least kSplitSavingBytes.
//    So a file that is text throughout stays one part, and a file with text,
//    then an image, then text again gets three. The saving is an estimate
//    (the methods code LZ77 tokens, not raw bytes), and the threshold was
//    chosen by measuring real sizes on the training files; see
//    scripts/train-predictor.mjs.
//
// 2. Which method. The four cheap features of each part go through the
//    decision tree in predictor_model.hpp, trained on public test files, and
//    only that one method is run. If its output is not smaller than the part,
//    the part is stored as it is, which costs no extra compression.
//
// Format:
//
//     prologue ("SMT1" + original size)
//     per part, in order:
//       1 byte  method: 0 stored, 1 Huffman, 2 LZW, 3 LZ77, 4 LZ77 + Huffman
//       4 bytes the part's original length, little-endian
//       4 bytes length of the part's payload, little-endian
//       payload: the raw bytes when stored, else that codec's complete stream

#include "codecs.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <stdexcept>
#include <string>

#include "container.hpp"
#include "predict.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'S', 'M', 'T', '1'};
constexpr size_t kPartFramingBytes = 9;

using Counts = std::array<uint64_t, 256>;

double codeBits(const Counts& counts, uint64_t total) {
    if (total == 0) return 0.0;
    double bits = 0.0;
    const double all = static_cast<double>(total);
    for (const uint64_t count : counts) {
        if (count == 0) continue;
        bits += static_cast<double>(count) * std::log2(all / static_cast<double>(count));
    }
    return bits;
}

std::vector<uint8_t> compressPart(uint8_t method, const std::vector<uint8_t>& part) {
    switch (method) {
        case 1: return huffmanCompress(part);
        case 2: return lzwCompress(part);
        case 3: return lz77Compress(part);
        case 4: return hybridCompress(part);
        default: return part;
    }
}

std::vector<uint8_t> decompressPart(uint8_t method, const std::vector<uint8_t>& payload) {
    switch (method) {
        case 0: return payload;
        case 1: return huffmanDecompress(payload);
        case 2: return lzwDecompress(payload);
        case 3: return lz77Decompress(payload);
        case 4: return hybridDecompress(payload);
        default: throw std::runtime_error("smart stream names an unknown part method");
    }
}

void writeLittleEndian(std::vector<uint8_t>& output, uint64_t value, int bytes) {
    for (int i = 0; i < bytes; ++i) {
        output.push_back(static_cast<uint8_t>((value >> (8 * i)) & 0xFFu));
    }
}

uint64_t readLittleEndian(const std::vector<uint8_t>& input, size_t& offset, int bytes) {
    if (offset + static_cast<size_t>(bytes) > input.size()) {
        throw std::runtime_error("smart stream ends in the middle of a part header");
    }
    uint64_t value = 0;
    for (int i = 0; i < bytes; ++i) {
        value |= static_cast<uint64_t>(input[offset + static_cast<size_t>(i)]) << (8 * i);
    }
    offset += static_cast<size_t>(bytes);
    return value;
}

}  // namespace

std::vector<SmartPart> planSmartParts(const std::vector<uint8_t>& input, double splitSavingBytes,
                                      size_t minPartBytes) {
    std::vector<SmartPart> parts;
    if (input.empty()) return parts;

    const std::vector<WindowFeatures> windows = windowFeatures(input, kSmartWindowBytes);

    // Per part: byte counts, and byte-weighted sums of the additive features.
    Counts partCounts{};
    uint64_t partTotal = 0;
    double repeatBytes = 0.0;
    double textBytes = 0.0;
    double zeroBytes = 0.0;
    size_t partStart = 0;

    auto closePart = [&](size_t end) {
        SmartPart part;
        part.start = partStart;
        part.originalBytes = end - partStart;
        const double total = static_cast<double>(part.originalBytes);
        part.features.start = partStart;
        part.features.bytes = part.originalBytes;
        part.features.entropy = codeBits(partCounts, partTotal) / total;
        part.features.repeatRate = repeatBytes / total;
        part.features.textShare = textBytes / total;
        part.features.zeroShare = zeroBytes / total;
        part.predicted = predictWindowMethod(part.features);
        parts.push_back(part);
    };

    for (const WindowFeatures& window : windows) {
        Counts windowCounts{};
        for (size_t i = window.start; i < window.start + window.bytes; ++i) ++windowCounts[input[i]];

        if (partTotal >= std::max<size_t>(minPartBytes, 1)) {
            Counts merged = partCounts;
            for (size_t value = 0; value < 256; ++value) merged[value] += windowCounts[value];
            const double savingBits = codeBits(merged, partTotal + window.bytes) -
                                      codeBits(partCounts, partTotal) - codeBits(windowCounts, window.bytes);
            if (savingBits / 8.0 >= splitSavingBytes) {
                closePart(window.start);
                partCounts = Counts{};
                partTotal = 0;
                repeatBytes = textBytes = zeroBytes = 0.0;
                partStart = window.start;
            }
        }

        for (size_t value = 0; value < 256; ++value) partCounts[value] += windowCounts[value];
        partTotal += window.bytes;
        const double bytes = static_cast<double>(window.bytes);
        repeatBytes += window.repeatRate * bytes;
        textBytes += window.textShare * bytes;
        zeroBytes += window.zeroShare * bytes;
    }
    closePart(input.size());
    return parts;
}

std::vector<uint8_t> smartCompress(const std::vector<uint8_t>& input, SmartStats* stats,
                                   double splitSavingBytes, size_t minPartBytes) {
    std::vector<uint8_t> output;
    writeHeader(output, kMagic, input.size());

    std::vector<SmartPart> parts = planSmartParts(input, splitSavingBytes, minPartBytes);
    if (stats != nullptr) {
        *stats = SmartStats{};
        stats->windowBytes = kSmartWindowBytes;
        stats->splitSavingBytes = splitSavingBytes;
        stats->minPartBytes = minPartBytes;
    }

    for (SmartPart& part : parts) {
        const std::vector<uint8_t> bytes(input.begin() + static_cast<std::ptrdiff_t>(part.start),
                                         input.begin() + static_cast<std::ptrdiff_t>(part.start + part.originalBytes));
        std::vector<uint8_t> payload = compressPart(part.predicted, bytes);
        part.method = part.predicted;
        if (payload.size() >= bytes.size()) {
            payload = bytes;
            part.method = 0;
        }
        part.compressedBytes = payload.size() + kPartFramingBytes;

        output.push_back(part.method);
        writeLittleEndian(output, bytes.size(), 4);
        writeLittleEndian(output, payload.size(), 4);
        output.insert(output.end(), payload.begin(), payload.end());

        if (stats != nullptr) {
            ++stats->parts;
            if (part.predicted != 0) ++stats->compressionsRun;
            ++stats->partsByMethod[part.method];
        }
    }

    if (stats != nullptr) {
        stats->framingBytes = kHeaderBytes + stats->parts * kPartFramingBytes;
        stats->partMap = std::move(parts);
    }
    return output;
}

std::vector<uint8_t> smartDecompress(const std::vector<uint8_t>& input) {
    const uint64_t originalSize = readHeader(input, kMagic);
    size_t offset = kHeaderBytes;

    std::vector<uint8_t> output;
    output.reserve(static_cast<size_t>(originalSize));
    while (output.size() < originalSize) {
        const uint8_t method = static_cast<uint8_t>(readLittleEndian(input, offset, 1));
        const uint64_t partBytes = readLittleEndian(input, offset, 4);
        const uint64_t payloadBytes = readLittleEndian(input, offset, 4);
        if (partBytes == 0 || partBytes > originalSize - output.size()) {
            throw std::runtime_error("a smart part claims more bytes than the file has left");
        }
        if (offset + payloadBytes > input.size()) {
            throw std::runtime_error("smart stream ends in the middle of a part");
        }
        const std::vector<uint8_t> payload(input.begin() + static_cast<std::ptrdiff_t>(offset),
                                           input.begin() + static_cast<std::ptrdiff_t>(offset + payloadBytes));
        offset += static_cast<size_t>(payloadBytes);

        const std::vector<uint8_t> part = decompressPart(method, payload);
        if (part.size() != partBytes) {
            throw std::runtime_error("a smart part decoded to " + std::to_string(part.size()) +
                                     " bytes instead of " + std::to_string(partBytes));
        }
        output.insert(output.end(), part.begin(), part.end());
    }
    if (offset != input.size()) {
        throw std::runtime_error("smart stream has extra bytes after its last part");
    }
    return output;
}

}  // namespace clab
