#include "generate.hpp"

#include <array>
#include <cmath>
#include <cstdio>
#include <stdexcept>

namespace clab {
namespace {

// xorshift64*: small, fast, and identical everywhere. Not for anything that
// needs real unpredictability.
class Random {
public:
    explicit Random(uint64_t seed) : state_(seed == 0 ? 0x9E3779B97F4A7C15ull : seed) {}

    uint64_t next() {
        state_ ^= state_ >> 12;
        state_ ^= state_ << 25;
        state_ ^= state_ >> 27;
        return state_ * 2685821657736338717ull;
    }

    /** Uniform in [0, bound). */
    uint32_t below(uint32_t bound) { return static_cast<uint32_t>((next() >> 32) % bound); }

    double unit() { return static_cast<double>(next() >> 11) / 9007199254740992.0; }

private:
    uint64_t state_;
};

// The most common English words, most frequent first, padded out with
// ordinary vocabulary so the long tail of a real text is represented.
const char* const kVocabulary[] = {
    "the", "of", "and", "to", "a", "in", "is", "it", "that", "was", "he", "for", "on", "are",
    "with", "as", "his", "they", "be", "at", "one", "have", "this", "from", "or", "had", "by",
    "not", "word", "but", "what", "some", "we", "can", "out", "other", "were", "all", "there",
    "when", "up", "use", "your", "how", "said", "an", "each", "she", "which", "do", "their",
    "time", "if", "will", "way", "about", "many", "then", "them", "write", "would", "like",
    "so", "these", "her", "long", "make", "thing", "see", "him", "two", "has", "look", "more",
    "day", "could", "go", "come", "did", "number", "sound", "no", "most", "people", "my",
    "over", "know", "water", "than", "call", "first", "who", "may", "down", "side", "been",
    "now", "find", "any", "new", "work", "part", "take", "get", "place", "made", "live",
    "where", "after", "back", "little", "only", "round", "man", "year", "came", "show",
    "every", "good", "me", "give", "our", "under", "name", "very", "through", "just", "form",
    "sentence", "great", "think", "say", "help", "low", "line", "differ", "turn", "cause",
    "much", "mean", "before", "move", "right", "boy", "old", "too", "same", "tell", "does",
    "set", "three", "want", "air", "well", "also", "play", "small", "end", "put", "home",
    "read", "hand", "port", "large", "spell", "add", "even", "land", "here", "must", "big",
    "high", "such", "follow", "act", "why", "ask", "men", "change", "went", "light", "kind",
    "off", "need", "house", "picture", "try", "us", "again", "animal", "point", "mother",
    "world", "near", "build", "self", "earth", "father", "head", "stand", "own", "page",
    "should", "country", "found", "answer", "school", "grow", "study", "still", "learn",
    "plant", "cover", "food", "sun", "four", "between", "state", "keep", "eye", "never",
    "last", "let", "thought", "city", "tree", "cross", "farm", "hard", "start", "might",
    "story", "saw", "far", "sea", "draw", "left", "late", "run", "while", "press", "close",
    "night", "real", "life", "few", "north", "open", "seem", "together", "next", "white",
    "children", "begin", "got", "walk", "example", "ease", "paper", "group", "always",
    "music", "those", "both", "mark", "often", "letter", "until", "mile", "river", "car",
    "feet", "care", "second", "book", "carry", "took", "science", "eat", "room", "friend",
    "began", "idea", "fish", "mountain", "stop", "once", "base", "hear", "horse", "cut",
    "sure", "watch", "colour", "face", "wood", "main", "enough", "plain", "girl", "usual",
    "young", "ready", "above", "ever", "red", "list", "though", "feel", "talk", "bird",
    "soon", "body", "dog", "family", "direct", "pose", "leave", "song", "measure", "door",
    "product", "black", "short", "numeral", "class", "wind", "question", "happen",
    "complete", "ship", "area", "half", "rock", "order", "fire", "south", "problem", "piece",
    "told", "knew", "pass", "since", "top", "whole", "king", "space", "heard", "best",
    "hour", "better", "true", "during", "hundred", "five", "remember", "step", "early",
    "hold", "west", "ground", "interest", "reach", "fast", "verb", "sing", "listen", "six",
    "table", "travel", "less", "morning", "ten", "simple", "several", "vowel", "toward",
    "war", "lay", "against", "pattern", "slow", "centre", "love", "person", "money", "serve",
    "appear", "road", "map", "rain", "rule", "govern", "pull", "cold", "notice", "voice",
    "unit", "power", "town", "fine", "certain", "fly", "fall", "lead", "cry", "dark",
    "machine", "note", "wait", "plan", "figure", "star", "box", "noun", "field", "rest",
    "correct", "able", "pound", "done", "beauty", "drive", "stood", "contain", "front",
    "teach", "week", "final", "gave", "green", "oh", "quick", "develop", "ocean", "warm",
    "free", "minute", "strong", "special", "mind", "behind", "clear", "tail", "produce",
    "fact", "street", "inch", "multiply", "nothing", "course", "stay", "wheel", "full",
    "force", "blue", "object", "decide", "surface", "deep", "moon", "island", "foot",
    "system", "busy", "test", "record", "boat", "common", "gold", "possible", "plane",
    "stead", "dry", "wonder", "laugh", "thousand", "ago", "ran", "check", "game", "shape",
    "equate", "hot", "miss", "brought", "heat", "snow", "tire", "bring", "yes", "distant",
    "fill", "east", "paint", "language", "among"};

constexpr size_t kVocabularySize = sizeof(kVocabulary) / sizeof(kVocabulary[0]);

void appendText(std::vector<uint8_t>& out, const char* text) {
    for (const char* cursor = text; *cursor != '\0'; ++cursor) {
        out.push_back(static_cast<uint8_t>(*cursor));
    }
}

std::vector<uint8_t> generateText(size_t bytes, uint64_t seed) {
    // Cumulative Zipf weights (1 / rank), searched by bisection per word.
    std::vector<double> cumulative(kVocabularySize);
    double total = 0.0;
    for (size_t rank = 0; rank < kVocabularySize; ++rank) {
        total += 1.0 / static_cast<double>(rank + 1);
        cumulative[rank] = total;
    }

    Random random(seed);
    std::vector<uint8_t> out;
    out.reserve(bytes + 64);
    size_t wordsInSentence = 0;
    size_t sentenceLength = 8 + random.below(14);
    size_t sentencesInParagraph = 0;
    size_t paragraphLength = 3 + random.below(5);

    while (out.size() < bytes) {
        const double pick = random.unit() * total;
        size_t low = 0;
        size_t high = kVocabularySize - 1;
        while (low < high) {
            const size_t middle = (low + high) / 2;
            if (cumulative[middle] < pick) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        const char* word = kVocabulary[low];

        if (wordsInSentence == 0) {
            out.push_back(static_cast<uint8_t>(word[0] >= 'a' && word[0] <= 'z' ? word[0] - 32 : word[0]));
            appendText(out, word + 1);
        } else {
            appendText(out, word);
        }
        ++wordsInSentence;

        if (wordsInSentence >= sentenceLength) {
            out.push_back(random.below(8) == 0 ? '?' : '.');
            wordsInSentence = 0;
            sentenceLength = 8 + random.below(14);
            if (++sentencesInParagraph >= paragraphLength) {
                appendText(out, "\n\n");
                sentencesInParagraph = 0;
                paragraphLength = 3 + random.below(5);
            } else {
                out.push_back(' ');
            }
        } else {
            if (random.below(9) == 0) out.push_back(',');
            out.push_back(' ');
        }
    }
    out.resize(bytes);
    return out;
}

std::vector<uint8_t> generateLog(size_t bytes, uint64_t seed) {
    static const char* const kLevels[] = {"INFO ", "INFO ", "INFO ", "INFO ", "DEBUG", "WARN "};
    static const char* const kPaths[] = {"/api/health", "/api/runs", "/api/compress",
                                         "/api/runs/latest", "/index.html", "/assets/app.js"};
    static const char* const kMethods[] = {"GET", "GET", "GET", "POST"};
    static const int kStatuses[] = {200, 200, 200, 200, 201, 304, 404};

    Random random(seed);
    std::vector<uint8_t> out;
    out.reserve(bytes + 160);
    uint64_t second = 0;
    uint64_t requestId = 100000;
    char line[160];

    while (out.size() < bytes) {
        second += random.below(3);
        const unsigned hours = static_cast<unsigned>((8 + second / 3600) % 24);
        const unsigned minutes = static_cast<unsigned>((second / 60) % 60);
        const unsigned seconds = static_cast<unsigned>(second % 60);
        const int length = std::snprintf(
            line, sizeof(line),
            "2026-10-12T%02u:%02u:%02uZ %s request=%llu method=%s path=%s status=%d duration_ms=%u\n",
            hours, minutes, seconds, kLevels[random.below(6)],
            static_cast<unsigned long long>(requestId++), kMethods[random.below(4)],
            kPaths[random.below(6)], kStatuses[random.below(7)], 2 + random.below(40));
        out.insert(out.end(), line, line + length);
    }
    out.resize(bytes);
    return out;
}

std::vector<uint8_t> generateRandom(size_t bytes, uint64_t seed) {
    Random random(seed);
    std::vector<uint8_t> out(bytes);
    size_t index = 0;
    while (index < bytes) {
        uint64_t value = random.next();
        for (int i = 0; i < 8 && index < bytes; ++i, ++index) {
            out[index] = static_cast<uint8_t>(value & 0xFFu);
            value >>= 8;
        }
    }
    return out;
}

}  // namespace

bool isKnownDataKind(const std::string& kind) {
    return kind == "text" || kind == "repetitive" || kind == "random";
}

std::vector<uint8_t> generateData(const std::string& kind, size_t bytes, uint64_t seed) {
    if (kind == "text") return generateText(bytes, seed);
    if (kind == "repetitive") return generateLog(bytes, seed);
    if (kind == "random") return generateRandom(bytes, seed);
    throw std::runtime_error("unknown data kind: " + kind + " (expected text, repetitive or random)");
}

}  // namespace clab
