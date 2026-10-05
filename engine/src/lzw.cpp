// LZW: dictionary compression with no explicit dictionary in the output.
//
// Both sides start from the same 256-entry dictionary (one entry per byte
// value) and grow it by the same rule, so the encoder never has to transmit
// what it learned. The encoder emits the code for the longest dictionary
// entry that matches at the current position, then adds that entry extended
// by one byte.
//
// Code width
// ----------
// Codes start at 9 bits and widen as the dictionary grows, which saves a lot
// of output on small files compared with a fixed 16-bit code. The two sides
// must agree on the width of every single code, and that is the one genuinely
// delicate part of LZW: the decoder's dictionary always lags the encoder's by
// one entry, because it only learns an entry after it has read the code that
// follows it.
//
// This implementation keeps them in step without any special-casing. The
// encoder inserts exactly one entry after each code it emits, so before
// emitting its k-th code since the last reset its dictionary holds 256 + k
// entries. The decoder therefore does not consult its own (lagging)
// dictionary to pick a width: it counts the codes it has read and uses the
// same 256 + k. Both sides compute the width with codeWidthFor() below.
//
// Dictionary reset
// ----------------
// When the dictionary fills at 16 bits the encoder emits a clear code and
// both sides start over. Resetting rather than freezing keeps the dictionary
// relevant to the part of the file being read, which matters on large inputs
// whose content changes partway through.

#include "codecs.hpp"

#include <cstdint>
#include <stdexcept>
#include <unordered_map>
#include <vector>

#include "bit_io.hpp"
#include "container.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'L', 'Z', 'W', '1'};

constexpr uint32_t kClearCode = 256;
constexpr uint32_t kFirstFreeCode = 257;
constexpr unsigned kMinCodeBits = 9;
constexpr unsigned kMaxCodeBits = 16;
constexpr uint32_t kMaxCode = (1u << kMaxCodeBits) - 1;

// Number of bits needed to write any code below `dictionarySize`, clamped to
// the range this format allows. The clamp is also what keeps the encoder and
// decoder in step on the clear code that follows a full dictionary.
unsigned codeWidthFor(uint32_t dictionarySize) {
    unsigned bits = kMinCodeBits;
    const uint32_t largestCode = dictionarySize - 1;
    while (bits < kMaxCodeBits && (1u << bits) <= largestCode) {
        ++bits;
    }
    return bits;
}

// One decoder dictionary entry, stored as "some earlier entry plus one byte"
// rather than as a materialised string. Entries can be tens of kilobytes long
// on repetitive input, and 65536 of those would be wasteful; following the
// prefix chain costs one step per output byte either way.
struct Entry {
    int32_t prefix = -1;
    uint8_t lastByte = 0;
    uint8_t firstByte = 0;
    uint32_t length = 1;
};

std::vector<Entry> freshDecoderDictionary() {
    std::vector<Entry> dictionary;
    dictionary.reserve(kMaxCode + 1);
    for (uint32_t byte = 0; byte < 256; ++byte) {
        Entry entry;
        entry.prefix = -1;
        entry.lastByte = static_cast<uint8_t>(byte);
        entry.firstByte = static_cast<uint8_t>(byte);
        entry.length = 1;
        dictionary.push_back(entry);
    }
    dictionary.push_back(Entry{});  // Placeholder for the clear code.
    return dictionary;
}

// Appends the bytes of `code` to `output`, walking the prefix chain backwards
// and then reversing the stretch that was just written.
void appendEntry(const std::vector<Entry>& dictionary, uint32_t code,
                 std::vector<uint8_t>& output) {
    const size_t start = output.size();
    int32_t cursor = static_cast<int32_t>(code);
    while (cursor >= 0) {
        const Entry& entry = dictionary[static_cast<size_t>(cursor)];
        output.push_back(entry.lastByte);
        cursor = entry.prefix;
    }
    for (size_t left = start, right = output.size() - 1; left < right; ++left, --right) {
        const uint8_t swap = output[left];
        output[left] = output[right];
        output[right] = swap;
    }
}

}  // namespace

std::vector<uint8_t> lzwCompress(const std::vector<uint8_t>& input, LzwStats* stats) {
    std::vector<uint8_t> output;
    output.reserve(input.size() / 2 + kHeaderBytes);
    writeHeader(output, kMagic, input.size());

    LzwStats collected;
    if (input.empty()) {
        if (stats != nullptr) *stats = collected;
        return output;
    }

    BitWriter writer(output);
    std::unordered_map<uint32_t, uint32_t> dictionary;
    dictionary.reserve(1u << 16);
    uint32_t nextCode = kFirstFreeCode;

    const auto emit = [&](uint32_t code) {
        const unsigned width = codeWidthFor(nextCode);
        writer.writeBits(code, width);
        ++collected.codesEmitted;
        if (width > collected.widestCodeBits) collected.widestCodeBits = width;
    };

    uint32_t current = input[0];
    for (size_t position = 1; position < input.size(); ++position) {
        const uint8_t byte = input[position];
        const uint32_t key = (current << 8) | byte;
        const auto found = dictionary.find(key);
        if (found != dictionary.end()) {
            current = found->second;
            continue;
        }

        emit(current);
        if (nextCode <= kMaxCode) {
            dictionary.emplace(key, nextCode);
            ++nextCode;
        } else {
            emit(kClearCode);
            dictionary.clear();
            nextCode = kFirstFreeCode;
            ++collected.dictionaryResets;
        }
        current = byte;
    }
    emit(current);

    collected.dictionaryEntries = nextCode;
    if (stats != nullptr) *stats = collected;
    return output;
}

std::vector<uint8_t> lzwDecompress(const std::vector<uint8_t>& input) {
    const uint64_t originalSize = readHeader(input, kMagic);
    std::vector<uint8_t> output;
    if (originalSize == 0) return output;

    output.reserve(static_cast<size_t>(originalSize));
    BitReader reader(input.data() + kHeaderBytes, input.size() - kHeaderBytes);

    std::vector<Entry> dictionary = freshDecoderDictionary();
    uint32_t nextCode = kFirstFreeCode;
    uint32_t codesRead = 0;
    int32_t previous = -1;

    while (output.size() < originalSize) {
        // Mirror of the encoder: before its (codesRead + 1)-th code the
        // encoder's dictionary held 256 + codesRead + 1 entries.
        const unsigned width = codeWidthFor(256 + codesRead + 1);
        const uint32_t code = reader.readBits(width);
        ++codesRead;

        if (code == kClearCode) {
            dictionary = freshDecoderDictionary();
            nextCode = kFirstFreeCode;
            codesRead = 0;
            previous = -1;
            continue;
        }

        if (previous < 0) {
            // The first code after the start or a reset is always a single
            // byte, because the dictionary holds nothing longer yet.
            if (code >= 256) {
                throw std::runtime_error("LZW stream starts with an unknown code");
            }
            appendEntry(dictionary, code, output);
            previous = static_cast<int32_t>(code);
            continue;
        }

        // Copied by value: growing the dictionary below can reallocate it and
        // would leave a reference into the old buffer dangling.
        const uint8_t previousFirstByte = dictionary[static_cast<size_t>(previous)].firstByte;
        const uint32_t previousLength = dictionary[static_cast<size_t>(previous)].length;
        uint8_t newEntryByte = 0;

        if (code < nextCode) {
            newEntryByte = dictionary[static_cast<size_t>(code)].firstByte;
            appendEntry(dictionary, code, output);
        } else if (code == nextCode) {
            // The encoder used an entry one step before the decoder could
            // learn it. That only happens for a run like "scrap" + "s", so
            // the entry is the previous string plus its own first byte.
            newEntryByte = previousFirstByte;
            appendEntry(dictionary, static_cast<uint32_t>(previous), output);
            output.push_back(newEntryByte);
        } else {
            throw std::runtime_error("LZW stream refers to a code that was never defined");
        }

        if (nextCode <= kMaxCode) {
            Entry entry;
            entry.prefix = previous;
            entry.lastByte = newEntryByte;
            entry.firstByte = previousFirstByte;
            entry.length = previousLength + 1;
            if (dictionary.size() <= nextCode) {
                dictionary.resize(nextCode + 1);
            }
            dictionary[nextCode] = entry;
            ++nextCode;
        }
        previous = static_cast<int32_t>(code);
    }

    return output;
}

}  // namespace clab
