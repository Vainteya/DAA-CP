#include "archive.hpp"

#include <array>
#include <stdexcept>

#include "registry.hpp"

namespace clab {
namespace {

constexpr char kMagic[4] = {'C', 'L', 'A', 'B'};
constexpr uint8_t kFormatVersion = 1;

const std::array<uint32_t, 256>& crcTable() {
    static const std::array<uint32_t, 256> table = [] {
        std::array<uint32_t, 256> built{};
        for (uint32_t index = 0; index < 256; ++index) {
            uint32_t value = index;
            for (int bit = 0; bit < 8; ++bit) {
                value = (value & 1u) ? (0xEDB88320u ^ (value >> 1)) : (value >> 1);
            }
            built[index] = value;
        }
        return built;
    }();
    return table;
}

void putLittleEndian(std::vector<uint8_t>& output, uint64_t value, int bytes) {
    for (int i = 0; i < bytes; ++i) {
        output.push_back(static_cast<uint8_t>((value >> (8 * i)) & 0xFFu));
    }
}

class Cursor {
public:
    explicit Cursor(const std::vector<uint8_t>& data) : data_(data) {}

    uint64_t littleEndian(int bytes) {
        require(static_cast<size_t>(bytes));
        uint64_t value = 0;
        for (int i = 0; i < bytes; ++i) {
            value |= static_cast<uint64_t>(data_[position_ + static_cast<size_t>(i)]) << (8 * i);
        }
        position_ += static_cast<size_t>(bytes);
        return value;
    }

    std::string text(size_t length) {
        require(length);
        std::string value(data_.begin() + static_cast<std::ptrdiff_t>(position_),
                          data_.begin() + static_cast<std::ptrdiff_t>(position_ + length));
        position_ += length;
        return value;
    }

    std::vector<uint8_t> bytes(uint64_t length) {
        if (length > data_.size() - position_) {
            throw std::runtime_error("the archive is truncated: its payload is incomplete");
        }
        std::vector<uint8_t> value(data_.begin() + static_cast<std::ptrdiff_t>(position_),
                                   data_.begin() + static_cast<std::ptrdiff_t>(position_ + length));
        position_ += static_cast<size_t>(length);
        return value;
    }

    size_t remaining() const { return data_.size() - position_; }

private:
    void require(size_t length) const {
        if (length > data_.size() - position_) {
            throw std::runtime_error("the archive is truncated: its header is incomplete");
        }
    }

    const std::vector<uint8_t>& data_;
    size_t position_ = 0;
};

}  // namespace

uint32_t crc32Of(const std::vector<uint8_t>& data) {
    const std::array<uint32_t, 256>& table = crcTable();
    uint32_t crc = 0xFFFFFFFFu;
    for (const uint8_t byte : data) {
        crc = table[(crc ^ byte) & 0xFFu] ^ (crc >> 8);
    }
    return crc ^ 0xFFFFFFFFu;
}

std::vector<uint8_t> packArchive(const std::string& method, const std::string& originalName,
                                 const std::vector<uint8_t>& original, ArchiveInfo* info) {
    if (!isKnownAlgorithm(method)) {
        throw std::runtime_error("unknown algorithm: " + method);
    }
    // Names longer than this are cut rather than refused; the name is a
    // convenience for the restored download, not part of the data.
    const std::string name = originalName.substr(0, 1024);
    const std::vector<uint8_t> payload = compressWith(method, original);
    const uint32_t crc = crc32Of(original);

    std::vector<uint8_t> archive;
    archive.reserve(payload.size() + 32 + method.size() + name.size());
    archive.insert(archive.end(), kMagic, kMagic + 4);
    archive.push_back(kFormatVersion);
    archive.push_back(static_cast<uint8_t>(method.size()));
    archive.insert(archive.end(), method.begin(), method.end());
    putLittleEndian(archive, name.size(), 2);
    archive.insert(archive.end(), name.begin(), name.end());
    putLittleEndian(archive, crc, 4);
    putLittleEndian(archive, payload.size(), 8);
    archive.insert(archive.end(), payload.begin(), payload.end());

    if (info != nullptr) {
        info->method = method;
        info->originalName = name;
        info->originalBytes = original.size();
        info->payloadBytes = payload.size();
        info->archiveBytes = archive.size();
        info->crc32 = crc;
    }
    return archive;
}

std::vector<uint8_t> unpackArchive(const std::vector<uint8_t>& archive, ArchiveInfo* info,
                                   uint64_t maxOriginalBytes) {
    Cursor cursor(archive);
    if (cursor.text(4) != std::string(kMagic, 4)) {
        throw std::runtime_error(
            "this is not a Compression Lab file: it does not start with the CLAB signature");
    }
    const uint64_t version = cursor.littleEndian(1);
    if (version != kFormatVersion) {
        throw std::runtime_error("this file uses format version " + std::to_string(version) +
                                 ", which this engine does not know how to read");
    }
    const std::string method = cursor.text(static_cast<size_t>(cursor.littleEndian(1)));
    if (!isKnownAlgorithm(method)) {
        throw std::runtime_error("the file says it was compressed with \"" + method +
                                 "\", which this engine does not implement");
    }
    const std::string name = cursor.text(static_cast<size_t>(cursor.littleEndian(2)));
    const uint32_t storedCrc = static_cast<uint32_t>(cursor.littleEndian(4));
    const uint64_t payloadBytes = cursor.littleEndian(8);
    const std::vector<uint8_t> payload = cursor.bytes(payloadBytes);
    if (cursor.remaining() != 0) {
        throw std::runtime_error("the file has extra bytes after its payload");
    }

    // Every codec stream stores the original size at offset 4 of its prologue.
    if (payload.size() >= 12) {
        uint64_t declared = 0;
        for (int i = 0; i < 8; ++i) {
            declared |= static_cast<uint64_t>(payload[4 + static_cast<size_t>(i)]) << (8 * i);
        }
        if (declared > maxOriginalBytes) {
            throw std::runtime_error("the file says it restores to " + std::to_string(declared) +
                                     " bytes, more than the " + std::to_string(maxOriginalBytes) +
                                     "-byte limit");
        }
    }

    // The codec checks its own magic, so a payload from a different codec is
    // rejected here rather than decoded as the wrong format.
    const std::vector<uint8_t> restored = decompressWith(method, payload);
    const uint32_t actualCrc = crc32Of(restored);
    if (actualCrc != storedCrc) {
        throw std::runtime_error(
            "the restored bytes do not match the checksum stored in the file, so it is corrupt");
    }

    if (info != nullptr) {
        info->method = method;
        info->originalName = name;
        info->originalBytes = restored.size();
        info->payloadBytes = payloadBytes;
        info->archiveBytes = archive.size();
        info->crc32 = actualCrc;
    }
    return restored;
}

}  // namespace clab
