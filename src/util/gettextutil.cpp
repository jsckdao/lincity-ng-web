/* ---------------------------------------------------------------------- *
 * src/util/gettextutil.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2026      LinCity-NG web port
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along
 * with this program; if not, write to the Free Software Foundation, Inc.,
 * 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA.
** ---------------------------------------------------------------------- */

/**
 * @file util/gettextutil.cpp
 *
 * The runtime message catalogue of the web build.
 *
 * The catalogue is a JSON document (see scripts/po2json.py):
 *
 *   {
 *     "version": 1,
 *     "language": "zh_CN",
 *     "nplurals": 1,
 *     "plural": "0",
 *     "messages": { "<msgid>": "<msgstr>", ... },
 *     "plurals":  { "<msgid>": { "plural": "<msgid_plural>",
 *                                "forms": ["<msgstr[0]>", ...] }, ... }
 *   }
 *
 * Three things have to be right:
 *
 *   1. The JSON reader has to tolerate everything it does not know: an
 *      unknown key with a nested value is skipped, so that the format can
 *      grow without breaking the running game.
 *
 *   2. The strings that are handed out have to stay valid when the
 *      language is switched.  They are interned in a global pool that only
 *      ever grows.  The pool is a std::deque<std::string> and NOT a
 *      std::vector<std::string>: a vector moves its elements when it grows,
 *      and a short string (the small string optimisation of libc++) keeps
 *      its characters inside the object, so the const char* of a short
 *      translation would point into freed memory after the move.  A deque
 *      never moves the elements that are already in it.
 *
 *   3. The plural form has to be clamped: the number of the forms of an
 *      entry and the "nplurals" of the header can disagree, and the plural
 *      expression can return an index that is out of range.
 */

#include "gettextutil.hpp"

#include "PluralExpression.hpp"

#include <cstdlib>         // for strtod
#include <cstring>         // for memcmp
#include <deque>           // for deque
#include <memory>           // for unique_ptr, make_unique
#include <string>           // for string, string_view
#include <string_view>      // for string_view
#include <unordered_map>    // for unordered_map
#include <utility>          // for move, pair
#include <vector>           // for vector

namespace i18n {
namespace {

// ---------------------------------------------------------------------------
// The pool of the translated strings.
//
// The pool is global and never shrinks: the const char* that _() returns has
// to stay valid for the whole run of the program, even when the language is
// switched (the old catalogue is destroyed, but its strings stay).
// ---------------------------------------------------------------------------
class StringPool {
public:
  const char* intern(std::string_view text) {
    strings_.emplace_back(text);
    return strings_.back().c_str();
  }

  std::size_t size() const { return strings_.size(); }
  std::size_t bytes() const {
    std::size_t n = 0;
    for(const auto& s : strings_) n += s.size();
    return n;
  }

private:
  std::deque<std::string> strings_;
};

// ---------------------------------------------------------------------------
// A minimal JSON reader.
//
// It only has to understand the shape that scripts/po2json.py writes, but it
// must not choke on anything else (unknown keys are parsed and dropped, so
// that the format can grow).
// ---------------------------------------------------------------------------
class JsonReader {
public:
  JsonReader(const char* data, std::size_t size) : p_(data), end_(data + size) {}

  const std::string& error() const { return error_; }

  void skipSpace() {
    while(p_ < end_ && (*p_ == ' ' || *p_ == '\t' || *p_ == '\n' || *p_ == '\r'))
      ++p_;
  }

  bool atEnd() { skipSpace(); return p_ >= end_; }

  bool peek(char c) { skipSpace(); return p_ < end_ && *p_ == c; }

  bool eat(char c) {
    skipSpace();
    if(p_ < end_ && *p_ == c) { ++p_; return true; }
    return false;
  }

  bool fail(const std::string& message) {
    if(error_.empty()) {
      error_ = message + " at offset " + std::to_string(p_ - begin_);
    }
    return false;
  }

  const char* begin() const { return begin_; }
  void setBegin(const char* b) { begin_ = b; }

  /** Parse a string.  Returns false on a malformed string. */
  bool parseString(std::string& out) {
    skipSpace();
    if(p_ >= end_ || *p_ != '"') return fail("expected a string");
    ++p_;
    out.clear();
    while(true) {
      if(p_ >= end_) return fail("unterminated string");
      unsigned char c = static_cast<unsigned char>(*p_);
      if(c == '"') { ++p_; return true; }
      if(c == '\\') {
        ++p_;
        if(p_ >= end_) return fail("unterminated escape");
        char e = *p_++;
        switch(e) {
        case '"':  out += '"';  break;
        case '\\': out += '\\'; break;
        case '/':  out += '/';  break;
        case 'b':  out += '\b'; break;
        case 'f':  out += '\f'; break;
        case 'n':  out += '\n'; break;
        case 'r':  out += '\r'; break;
        case 't':  out += '\t'; break;
        case 'u': {
          unsigned long cp = 0;
          if(!parseHex4(cp)) return false;
          if(cp >= 0xd800 && cp <= 0xdbff) {
            // A surrogate pair.
            if(p_ + 1 < end_ && p_[0] == '\\' && p_[1] == 'u') {
              p_ += 2;
              unsigned long low = 0;
              if(!parseHex4(low)) return false;
              if(low < 0xdc00 || low > 0xdfff)
                return fail("invalid low surrogate");
              cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
            }
            else {
              return fail("lone high surrogate");
            }
          }
          else if(cp >= 0xdc00 && cp <= 0xdfff) {
            return fail("lone low surrogate");
          }
          appendUtf8(out, cp);
          break;
        }
        default:
          return fail("unknown escape");
        }
        continue;
      }
      if(c < 0x20) return fail("raw control character in a string");
      out += static_cast<char>(c);
      ++p_;
    }
  }

  /** Parse a number; the value is only needed for nplurals/version. */
  bool parseNumber(double& out) {
    skipSpace();
    const char* start = p_;
    if(p_ < end_ && (*p_ == '-' || *p_ == '+')) ++p_;
    bool digits = false;
    while(p_ < end_ && ((*p_ >= '0' && *p_ <= '9') || *p_ == '.'
      || *p_ == 'e' || *p_ == 'E' || *p_ == '+' || *p_ == '-')) {
      if(*p_ >= '0' && *p_ <= '9') digits = true;
      ++p_;
    }
    if(!digits) return fail("expected a number");
    out = std::strtod(std::string(start, p_ - start).c_str(), nullptr);
    return true;
  }

  /** Parse and drop any value (used for keys we do not know). */
  bool skipValue(int depth = 0) {
    if(depth > 32) return fail("nested too deeply");
    skipSpace();
    if(p_ >= end_) return fail("unexpected end of input");
    switch(*p_) {
    case '"': {
      std::string tmp;
      return parseString(tmp);
    }
    case '{': {
      ++p_;
      if(eat('}')) return true;
      do {
        std::string key;
        if(!parseString(key)) return false;
        if(!eat(':')) return fail("expected ':'");
        if(!skipValue(depth + 1)) return false;
      } while(eat(','));
      return eat('}') ? true : fail("expected '}'");
    }
    case '[': {
      ++p_;
      if(eat(']')) return true;
      do {
        if(!skipValue(depth + 1)) return false;
      } while(eat(','));
      return eat(']') ? true : fail("expected ']'");
    }
    case 't':
      if(end_ - p_ >= 4 && std::memcmp(p_, "true", 4) == 0) { p_ += 4; return true; }
      return fail("invalid literal");
    case 'f':
      if(end_ - p_ >= 5 && std::memcmp(p_, "false", 5) == 0) { p_ += 5; return true; }
      return fail("invalid literal");
    case 'n':
      if(end_ - p_ >= 4 && std::memcmp(p_, "null", 4) == 0) { p_ += 4; return true; }
      return fail("invalid literal");
    default: {
      double tmp = 0;
      return parseNumber(tmp);
    }
    }
  }

private:
  bool parseHex4(unsigned long& out) {
    if(end_ - p_ < 4) return fail("truncated \\u escape");
    out = 0;
    for(int i = 0; i < 4; i++) {
      char c = p_[i];
      out <<= 4;
      if(c >= '0' && c <= '9') out |= static_cast<unsigned long>(c - '0');
      else if(c >= 'a' && c <= 'f') out |= static_cast<unsigned long>(c - 'a' + 10);
      else if(c >= 'A' && c <= 'F') out |= static_cast<unsigned long>(c - 'A' + 10);
      else return fail("invalid \\u escape");
    }
    p_ += 4;
    return true;
  }

  static void appendUtf8(std::string& out, unsigned long cp) {
    if(cp < 0x80) {
      out += static_cast<char>(cp);
    }
    else if(cp < 0x800) {
      out += static_cast<char>(0xc0 | (cp >> 6));
      out += static_cast<char>(0x80 | (cp & 0x3f));
    }
    else if(cp < 0x10000) {
      out += static_cast<char>(0xe0 | (cp >> 12));
      out += static_cast<char>(0x80 | ((cp >> 6) & 0x3f));
      out += static_cast<char>(0x80 | (cp & 0x3f));
    }
    else {
      out += static_cast<char>(0xf0 | (cp >> 18));
      out += static_cast<char>(0x80 | ((cp >> 12) & 0x3f));
      out += static_cast<char>(0x80 | ((cp >> 6) & 0x3f));
      out += static_cast<char>(0x80 | (cp & 0x3f));
    }
  }

  const char* p_;
  const char* end_;
  const char* begin_ = nullptr;
  std::string error_;
};

// ---------------------------------------------------------------------------
// The catalogue.
// ---------------------------------------------------------------------------
struct Catalog {
  std::string language;
  unsigned long nplurals = 1;
  i18n::PluralExpression plural;
  bool pluralValid = false;
  std::unordered_map<std::string_view, const char*> messages;
  std::unordered_map<std::string_view, std::vector<const char*>> plurals;
};

// ---------------------------------------------------------------------------
// The global state: one pool that is never cleared, and the current
// catalogue.  A catalogue can be destroyed at any time, because every string
// it handed out lives in the pool.
// ---------------------------------------------------------------------------
StringPool g_pool;
std::unique_ptr<Catalog> g_catalog;
std::string g_error;
std::string g_emptyLanguage = "C";

const Catalog* catalog() { return g_catalog.get(); }

bool parseCatalog(const char* data, std::size_t size, Catalog& out,
  std::string& error) {
  JsonReader reader(data, size);
  reader.setBegin(data);
  if(!reader.eat('{')) {
    error = "the catalogue is not a JSON object";
    return false;
  }
  if(!reader.peek('}')) {
    do {
      std::string key;
      if(!reader.parseString(key)) { error = reader.error(); return false; }
      if(!reader.eat(':')) { error = "expected ':' after " + key; return false; }
      if(key == "language") {
        if(!reader.parseString(out.language)) { error = reader.error(); return false; }
      }
      else if(key == "nplurals") {
        double value = 0;
        if(!reader.parseNumber(value)) { error = reader.error(); return false; }
        out.nplurals = value < 1 ? 1 : static_cast<unsigned long>(value);
      }
      else if(key == "plural") {
        std::string expression;
        if(!reader.parseString(expression)) { error = reader.error(); return false; }
        out.plural = i18n::PluralExpression(expression);
        out.pluralValid = out.plural.isValid();
      }
      else if(key == "messages") {
        if(!reader.eat('{')) { error = "messages is not an object"; return false; }
        if(!reader.peek('}')) {
          do {
            std::string msgid;
            if(!reader.parseString(msgid)) { error = reader.error(); return false; }
            if(!reader.eat(':')) { error = "expected ':' in messages"; return false; }
            std::string msgstr;
            if(!reader.parseString(msgstr)) { error = reader.error(); return false; }
            const char* id = g_pool.intern(msgid);
            const char* str = g_pool.intern(msgstr);
            out.messages.emplace(std::string_view(id), str);
          } while(reader.eat(','));
        }
        if(!reader.eat('}')) { error = "expected '}' after messages"; return false; }
      }
      else if(key == "plurals") {
        if(!reader.eat('{')) { error = "plurals is not an object"; return false; }
        if(!reader.peek('}')) {
          do {
            std::string msgid;
            if(!reader.parseString(msgid)) { error = reader.error(); return false; }
            if(!reader.eat(':')) { error = "expected ':' in plurals"; return false; }
            if(!reader.eat('{')) { error = "a plural entry is not an object"; return false; }
            std::vector<const char*> forms;
            if(!reader.peek('}')) {
              do {
                std::string field;
                if(!reader.parseString(field)) { error = reader.error(); return false; }
                if(!reader.eat(':')) { error = "expected ':' in a plural entry"; return false; }
                if(field == "forms") {
                  if(!reader.eat('[')) { error = "forms is not an array"; return false; }
                  if(!reader.peek(']')) {
                    do {
                      std::string form;
                      if(!reader.parseString(form)) { error = reader.error(); return false; }
                      forms.push_back(g_pool.intern(form));
                    } while(reader.eat(','));
                  }
                  if(!reader.eat(']')) { error = "expected ']' after forms"; return false; }
                }
                else {
                  if(!reader.skipValue()) { error = reader.error(); return false; }
                }
              } while(reader.eat(','));
            }
            if(!reader.eat('}')) { error = "expected '}' after a plural entry"; return false; }
            if(!forms.empty()) {
              const char* id = g_pool.intern(msgid);
              out.plurals.emplace(std::string_view(id), std::move(forms));
            }
          } while(reader.eat(','));
        }
        if(!reader.eat('}')) { error = "expected '}' after plurals"; return false; }
      }
      else {
        // An unknown key: skip its value, whatever it is.
        if(!reader.skipValue()) { error = reader.error(); return false; }
      }
    } while(reader.eat(','));
  }
  if(!reader.eat('}')) { error = "expected '}' at the end of the catalogue"; return false; }
  if(!reader.atEnd()) { error = "trailing data after the catalogue"; return false; }
  return true;
}

} // anonymous namespace

bool loadCatalog(const char* data, std::size_t size) {
  if(!data || size == 0) {
    g_error = "the catalogue is empty";
    return false;
  }
  auto candidate = std::make_unique<Catalog>();
  std::string error;
  if(!parseCatalog(data, size, *candidate, error)) {
    // The old catalogue stays in place.
    g_error = error.empty() ? "the catalogue could not be parsed" : error;
    return false;
  }
  g_catalog = std::move(candidate);
  g_error.clear();
  return true;
}

void clearCatalog() {
  g_catalog.reset();
  g_error.clear();
}

const std::string& language() {
  if(!g_catalog) return g_emptyLanguage;
  return g_catalog->language;
}

std::size_t messageCount() {
  if(!g_catalog) return 0;
  return g_catalog->messages.size();
}

unsigned long nplurals() {
  if(!g_catalog) return 1;
  return g_catalog->nplurals;
}

const std::string& error() {
  return g_error;
}

std::vector<std::pair<std::string, std::string> > messages() {
  std::vector<std::pair<std::string, std::string> > out;
  if(!g_catalog) return out;
  out.reserve(g_catalog->messages.size());
  for(const auto& entry : g_catalog->messages)
    out.emplace_back(std::string(entry.first), std::string(entry.second));
  return out;
}

std::vector<std::pair<std::string, std::vector<std::string> > >
pluralEntries() {
  std::vector<std::pair<std::string, std::vector<std::string> > > out;
  if(!g_catalog) return out;
  out.reserve(g_catalog->plurals.size());
  for(const auto& entry : g_catalog->plurals) {
    std::vector<std::string> forms;
    forms.reserve(entry.second.size());
    for(const char* form : entry.second)
      forms.emplace_back(form);
    out.emplace_back(std::string(entry.first), std::move(forms));
  }
  return out;
}

std::string normalizeLanguage(const std::string& language) {
  std::string name = language;
  // Strip a codeset and a modifier: "zh_CN.UTF-8@euro" -> "zh_CN"
  std::size_t cut = name.find_first_of(".@");
  if(cut != std::string::npos) name.erase(cut);
  // "zh-CN" -> "zh_CN"
  for(char& c : name) if(c == '-') c = '_';
  return name;
}

} // namespace i18n

// ---------------------------------------------------------------------------
// The helpers of the desktop build.
// ---------------------------------------------------------------------------

const char*
_(const char* msg) {
  if(!msg) return msg;
  const i18n::Catalog* c = i18n::catalog();
  if(!c) return msg;
  auto it = c->messages.find(std::string_view(msg));
  if(it != c->messages.end()) return it->second;
  return msg;
}

std::string
_(const std::string& msg) {
  const i18n::Catalog* c = i18n::catalog();
  if(!c) return msg;
  auto it = c->messages.find(std::string_view(msg));
  if(it != c->messages.end()) return std::string(it->second);
  return msg;
}

const char*
ngettext(const char* singular, const char* plural, unsigned long n) {
  if(!singular) return plural;
  const i18n::Catalog* c = i18n::catalog();
  if(!c) return (n == 1) ? singular : plural;
  auto it = c->plurals.find(std::string_view(singular));
  if(it == c->plurals.end() || it->second.empty())
    return (n == 1) ? singular : plural;
  unsigned long form = c->pluralValid ? c->plural(n) : (n == 1 ? 0UL : 1UL);
  // The number of the forms of the entry and the "nplurals" of the header
  // can disagree, and the plural expression can return an index that is out
  // of range: clamp it.
  if(form >= it->second.size()) form = it->second.size() - 1;
  return it->second[form];
}


/** @file util/gettextutil.cpp */
