// Predicts which single method will compress a file best, before running any.
//
// The winner is predicted from four cheap facts about the bytes by a small
// decision tree trained on public test files (predictor_model.hpp, written by
// scripts/train-predictor.mjs). Whether the adaptive codec should help is a
// separate, hand-written rule about how much the byte statistics differ from
// one 64 KB block to the next; both are explained in predict.cpp.
//
// The API compares each prediction with the winner the real measurements
// produce, so the History page can report how often it was right.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace clab {

struct Prediction {
    std::string predicted;        // The single method expected to win: "huffman" ... "hybrid".
    std::string rule;             // The tree's reasoning, in a sentence.
    double repeatRate = 0.0;      // Share of bytes covered by repeats found in a 32 KB window.
    double entropyBitsPerByte = 0.0;
    double textShare = 0.0;       // Share of bytes that are printable ASCII, tab, LF or CR.
    double zeroShare = 0.0;       // Share of bytes equal to 0.
    size_t blocks = 0;            // 64 KB blocks in the file.
    double blockEntropyMin = 0.0;  // Lowest and highest per-block order-0 entropy.
    double blockEntropyMax = 0.0;
    bool adaptiveExpectedToHelp = false;
    std::string adaptiveRule;
    double predictMs = 0.0;       // Measured time to compute all of the above.
};

Prediction predictBestMethod(const std::vector<uint8_t>& input);

// Four cheap facts about one window of the file, all from a single pass.
// They are what the trained decision tree in predictor_model.hpp looks at.
struct WindowFeatures {
    size_t start = 0;
    size_t bytes = 0;
    double entropy = 0.0;     // Order-0 bits per byte, 0 to 8.
    double repeatRate = 0.0;  // Share of bytes inside a repeat of 4+ bytes found within 32 KB.
    double textShare = 0.0;   // Share of bytes that are printable ASCII, tab, LF or CR.
    double zeroShare = 0.0;   // Share of bytes equal to 0.
};

// Splits the input into windows of `windowBytes` (the last one may be
// shorter) and measures each. Repeats are searched across window edges, so a
// window that continues the one before it is seen as repetitive.
std::vector<WindowFeatures> windowFeatures(const std::vector<uint8_t>& input, size_t windowBytes);

// The method the trained tree expects to compress a stretch like this one
// smallest, as an adaptive block method number (0 stored ... 4 LZ77 + Huffman).
uint8_t predictWindowMethod(const WindowFeatures& features);

// The same decision, with the comparisons that led to it, as a sentence.
std::string explainWindowMethod(const WindowFeatures& features);

}  // namespace clab
