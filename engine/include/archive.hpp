// The downloadable compressed file: one codec's output plus everything needed
// to turn it back into the original, with no other information required.
//
//     offset  size  field
//     0       4     magic "CLAB"
//     4       1     format version, currently 1
//     5       1     length L of the method id
//     6       L     method id: "huffman", "lzw", "lz77", "hybrid", "adaptive" or "smart"
//     6+L     2     length N of the original file name, little-endian
//     8+L     N     original file name, UTF-8
//     8+L+N   4     CRC-32 of the original bytes, little-endian
//     12+L+N  8     length of the payload, little-endian
//     20+L+N  ...   payload: the codec's own stream, which carries its own
//                   magic and the original size
//
// The method id says which decoder to use, and the payload's own magic is
// checked against it, so a renamed or truncated file fails loudly instead of
// decoding into garbage. The CRC-32 is checked after decoding, so a restore
// that succeeds has been proven to reproduce the original bytes.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace clab {

struct ArchiveInfo {
    std::string method;
    std::string originalName;
    uint64_t originalBytes = 0;
    uint64_t payloadBytes = 0;
    uint64_t archiveBytes = 0;
    uint32_t crc32 = 0;
};

uint32_t crc32Of(const std::vector<uint8_t>& data);

std::vector<uint8_t> packArchive(const std::string& method, const std::string& originalName,
                                 const std::vector<uint8_t>& original, ArchiveInfo* info);

// Throws if the archive is malformed, names an unknown method, would restore to
// more than `maxOriginalBytes`, or does not decode to bytes matching its stored
// CRC-32. The size limit is checked before decoding starts: a tampered header
// could otherwise ask a decoder to produce terabytes from a few bytes of input.
std::vector<uint8_t> unpackArchive(const std::vector<uint8_t>& archive, ArchiveInfo* info,
                                   uint64_t maxOriginalBytes);

}  // namespace clab
