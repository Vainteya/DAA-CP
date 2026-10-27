// Predicts which single method will compress a file best, before running any.
//
// The prediction uses two cheap facts about the bytes, each from one pass:
// how much of the file repeats within LZ77's 32 KB window, and how much the
// byte statistics differ from one 64 KB block to the next. The rules are
// fixed and written out in predict.cpp; nothing is trained on stored results.
//
// The API compares each prediction with the winner the real measurements
// produce, so the History page can report how often it was right.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace clab {

struct Prediction {
    std::string predicted;        // "huffman" or "hybrid": the single method expected to win.
    std::string rule;             // The rule that fired, in a sentence.
    double repeatRate = 0.0;      // Share of bytes covered by repeats found in a 32 KB window.
    double entropyBitsPerByte = 0.0;
    size_t blocks = 0;            // 64 KB blocks in the file.
    double blockEntropyMin = 0.0;  // Lowest and highest per-block order-0 entropy.
    double blockEntropyMax = 0.0;
    bool adaptiveExpectedToHelp = false;
    std::string adaptiveRule;
    double predictMs = 0.0;       // Measured time to compute all of the above.
};

Prediction predictBestMethod(const std::vector<uint8_t>& input);

}  // namespace clab
