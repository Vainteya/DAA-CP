#include "registry.hpp"

#include <stdexcept>

#include "analysis.hpp"
#include "codecs.hpp"

namespace clab {

bool isKnownAlgorithm(const std::string& id) {
    for (const std::string& known : algorithmIds()) {
        if (known == id) return true;
    }
    return false;
}

std::vector<uint8_t> compressWith(const std::string& id, const std::vector<uint8_t>& input) {
    if (id == "huffman") return huffmanCompress(input);
    if (id == "lzw") return lzwCompress(input);
    if (id == "lz77") return lz77Compress(input);
    if (id == "hybrid") return hybridCompress(input);
    if (id == "adaptive") return adaptiveCompress(input);
    if (id == "smart") return smartCompress(input);
    throw std::runtime_error("unknown algorithm: " + id);
}

std::vector<uint8_t> decompressWith(const std::string& id, const std::vector<uint8_t>& input) {
    if (id == "huffman") return huffmanDecompress(input);
    if (id == "lzw") return lzwDecompress(input);
    if (id == "lz77") return lz77Decompress(input);
    if (id == "hybrid") return hybridDecompress(input);
    if (id == "adaptive") return adaptiveDecompress(input);
    if (id == "smart") return smartDecompress(input);
    throw std::runtime_error("unknown algorithm: " + id);
}

}  // namespace clab
