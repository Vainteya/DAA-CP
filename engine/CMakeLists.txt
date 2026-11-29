# CMake build for the compression engine.
#
# The npm scripts at the repository root do not need this file: they call the
# compiler directly through scripts/build-engine.mjs, so a plain g++ or clang++
# is enough to run the project. This file is here for editors and IDEs that
# work best with a CMake project, and for anyone who prefers it.
#
#   cmake -S engine -B engine/build -DCMAKE_BUILD_TYPE=Release
#   cmake --build engine/build
cmake_minimum_required(VERSION 3.16)
project(compression_engine CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

add_executable(compression-engine
  src/main.cpp
  src/analysis.cpp
  src/huffman.cpp
  src/lzw.cpp
  src/lz77.cpp
  src/hybrid.cpp
  src/adaptive.cpp
  src/smart.cpp
  src/predict.cpp
  src/registry.cpp
  src/archive.cpp
  src/generate.cpp
  src/trace.cpp
)

target_include_directories(compression-engine PRIVATE include)

if(MSVC)
  target_compile_options(compression-engine PRIVATE /W4)
else()
  target_compile_options(compression-engine PRIVATE -Wall -Wextra)
endif()

set_target_properties(compression-engine PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY ${CMAKE_CURRENT_SOURCE_DIR}/bin
)
