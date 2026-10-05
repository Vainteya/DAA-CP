// Bit-level reader and writer shared by all three codecs.
//
// Every codec in this project emits a variable-length bit stream (Huffman
// codes, variable-width LZW codes, LZ77 flag bits), so they all need to pack
// bits that do not line up with byte boundaries. Bits are written
// most-significant-bit first inside each byte, which keeps the encoded output
// readable when dumped as hex.
#pragma once

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <vector>

namespace clab {

class BitWriter {
public:
    explicit BitWriter(std::vector<uint8_t>& output) : output_(output) {}

    void writeBit(bool bit) {
        if (bitsUsed_ == 0) {
            output_.push_back(0);
        }
        if (bit) {
            output_.back() |= static_cast<uint8_t>(1u << (7 - bitsUsed_));
        }
        bitsUsed_ = (bitsUsed_ + 1) & 7u;
    }

    // Writes the lowest `width` bits of `value`, most-significant bit first.
    void writeBits(uint32_t value, unsigned width) {
        for (unsigned shift = width; shift-- > 0;) {
            writeBit(((value >> shift) & 1u) != 0);
        }
    }

    void writeByte(uint8_t byte) { writeBits(byte, 8); }

    // Zero-pads the current byte so the next write starts on a byte boundary.
    void alignToByte() { bitsUsed_ = 0; }

private:
    std::vector<uint8_t>& output_;
    unsigned bitsUsed_ = 0;
};

class BitReader {
public:
    BitReader(const uint8_t* data, size_t size) : data_(data), size_(size) {}

    bool readBit() {
        if (position_ >= size_) {
            throw std::runtime_error("bit stream ended before the decoder was finished");
        }
        const bool bit = ((data_[position_] >> (7 - bitsUsed_)) & 1u) != 0;
        if (++bitsUsed_ == 8) {
            bitsUsed_ = 0;
            ++position_;
        }
        return bit;
    }

    uint32_t readBits(unsigned width) {
        uint32_t value = 0;
        for (unsigned i = 0; i < width; ++i) {
            value = (value << 1) | (readBit() ? 1u : 0u);
        }
        return value;
    }

    uint8_t readByte() { return static_cast<uint8_t>(readBits(8)); }

    // Skips any remaining bits of the current byte. Mirrors
    // BitWriter::alignToByte so a reader can follow a writer that padded.
    void alignToByte() {
        if (bitsUsed_ != 0) {
            bitsUsed_ = 0;
            ++position_;
        }
    }

private:
    const uint8_t* data_;
    size_t size_;
    size_t position_ = 0;
    unsigned bitsUsed_ = 0;
};

}  // namespace clab
