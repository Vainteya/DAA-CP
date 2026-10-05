// A very small JSON writer.
//
// The engine's only job is to hand a few dozen numbers to the API server, so
// pulling in a JSON library would be more dependency than the task deserves.
// This writer covers exactly what the engine emits: nested objects, arrays,
// strings, numbers and booleans.
#pragma once

#include <cmath>
#include <sstream>
#include <string>

namespace clab {

class JsonWriter {
public:
    void beginObject() {
        separate();
        out_ << '{';
        fresh_ = true;
    }
    void endObject() {
        out_ << '}';
        fresh_ = false;
    }
    void beginArray() {
        separate();
        out_ << '[';
        fresh_ = true;
    }
    void endArray() {
        out_ << ']';
        fresh_ = false;
    }

    void key(const std::string& name) {
        separate();
        out_ << '"' << escape(name) << "\":";
        fresh_ = true;
    }

    void value(const std::string& text) {
        separate();
        out_ << '"' << escape(text) << '"';
        fresh_ = false;
    }
    void value(bool flag) {
        separate();
        out_ << (flag ? "true" : "false");
        fresh_ = false;
    }
    void value(unsigned long long number) {
        separate();
        out_ << number;
        fresh_ = false;
    }
    void value(double number) {
        separate();
        if (!std::isfinite(number)) {
            out_ << "null";
        } else {
            std::ostringstream formatted;
            formatted.precision(6);
            formatted << std::fixed << number;
            out_ << formatted.str();
        }
        fresh_ = false;
    }

    // Splices in an already-serialised fragment, used for the per-codec
    // details object that each codec builds for itself.
    void raw(const std::string& json) {
        separate();
        out_ << (json.empty() ? "null" : json);
        fresh_ = false;
    }

    void field(const std::string& name, const std::string& text) {
        key(name);
        value(text);
    }
    void field(const std::string& name, bool flag) {
        key(name);
        value(flag);
    }
    void field(const std::string& name, unsigned long long number) {
        key(name);
        value(number);
    }
    void field(const std::string& name, double number) {
        key(name);
        value(number);
    }

    std::string str() const { return out_.str(); }

private:
    // Emits a comma unless this is the first item of the enclosing object or
    // array, or we have just written a key.
    void separate() {
        if (!fresh_) out_ << ',';
        fresh_ = false;
    }

    static std::string escape(const std::string& text) {
        std::string escaped;
        escaped.reserve(text.size() + 8);
        for (const char character : text) {
            switch (character) {
                case '"': escaped += "\\\""; break;
                case '\\': escaped += "\\\\"; break;
                case '\n': escaped += "\\n"; break;
                case '\r': escaped += "\\r"; break;
                case '\t': escaped += "\\t"; break;
                default:
                    if (static_cast<unsigned char>(character) < 0x20) {
                        static const char kHex[] = "0123456789abcdef";
                        escaped += "\\u00";
                        escaped += kHex[(character >> 4) & 0xF];
                        escaped += kHex[character & 0xF];
                    } else {
                        escaped += character;
                    }
            }
        }
        return escaped;
    }

    std::ostringstream out_;
    bool fresh_ = true;
};

}  // namespace clab
