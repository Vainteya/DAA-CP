// Looks codecs up by the id the API and the dashboard use for them.
//
// Every command that takes an algorithm name on the command line goes through
// here, so adding a codec means adding it in one place.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace clab {

bool isKnownAlgorithm(const std::string& id);

std::vector<uint8_t> compressWith(const std::string& id, const std::vector<uint8_t>& input);
std::vector<uint8_t> decompressWith(const std::string& id, const std::vector<uint8_t>& input);

}  // namespace clab
