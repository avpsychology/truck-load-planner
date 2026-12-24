// Bagimliliksiz, kucuk JSON okuyucu.
#pragma once
#include <cmath>
#include <cstdlib>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>
struct JV {
  enum K { NUL, BOOL, NUM, STR, ARR, OBJ } k = NUL;
  bool b = false;
  double n = 0;
  std::string s;
  std::vector<JV> a;
  std::map<std::string, JV> o;
  const JV* get(const std::string& key) const {
    auto it = o.find(key);
    return it == o.end() ? nullptr : &it->second;
  }
  // Sema denetimli okuma: eksik alan veya yanlis tip tahmin edilmez, hata olur.
  const JV& req(const std::string& key, const std::string& where) const {
    if (k != OBJ) throw std::runtime_error("girdi hatasi: " + where + " bir nesne olmali");
    auto p = get(key);
    if (!p) throw std::runtime_error("girdi hatasi: " + where + "." + key + " eksik");
    return *p;
  }
  double num(const std::string& key, const std::string& where, double lo = -1e300, bool positive = false) const {
    const JV& p = req(key, where);
    if (p.k != NUM) throw std::runtime_error("girdi hatasi: " + where + "." + key + " sonlu bir sayi olmali");
    if (positive && p.n <= 0) throw std::runtime_error("girdi hatasi: " + where + "." + key + " > 0 olmali");
    if (p.n < lo) throw std::runtime_error("girdi hatasi: " + where + "." + key + " cok kucuk");
    return p.n;
  }
  double numOr(const std::string& key, const std::string& where, double def) const {
    return get(key) ? num(key, where) : def;
  }
  int integer(const std::string& key, const std::string& where, double lo) const {
    double v = num(key, where, lo);
    if (v != std::floor(v) || std::fabs(v) > 1e9) throw std::runtime_error("girdi hatasi: " + where + "." + key + " tam sayi olmali");
    return int(v);
  }
  std::string text(const std::string& key, const std::string& where) const {
    const JV& p = req(key, where);
    if (p.k != STR) throw std::runtime_error("girdi hatasi: " + where + "." + key + " metin olmali");
    return p.s;
  }
  std::string str(const std::string& key, const std::string& def = "") const {
    auto p = get(key);
    if (!p) return def;
    if (p->k == STR) return p->s;
    if (p->k == NUM) {
      char buf[64];
      snprintf(buf, sizeof buf, "%.15g", p->n);
      return buf;
    }
    return def;
  }
  bool boolean(const std::string& key, const std::string& where) const {
    const JV& p = req(key, where);
    if (p.k != BOOL) throw std::runtime_error("girdi hatasi: " + where + "." + key + " true/false olmali");
    return p.b;
  }
};
class JParser {
  const std::string& t;
  size_t i = 0;
  [[noreturn]] void err(const char* m) { throw std::runtime_error(std::string("JSON: ") + m + " @" + std::to_string(i)); }
  void ws() { while (i < t.size() && (t[i] == ' ' || t[i] == '\n' || t[i] == '\t' || t[i] == '\r')) i++; }
  void lit(const char* w) { for (; *w; w++, i++) if (i >= t.size() || t[i] != *w) err("gecersiz sozcuk"); }
  void utf8(unsigned c, std::string& r) {
    if (c < 0x80) r += char(c);
    else if (c < 0x800) { r += char(0xC0 | c >> 6); r += char(0x80 | (c & 63)); }
    else if (c < 0x10000) { r += char(0xE0 | c >> 12); r += char(0x80 | (c >> 6 & 63)); r += char(0x80 | (c & 63)); }
    else { r += char(0xF0 | c >> 18); r += char(0x80 | (c >> 12 & 63)); r += char(0x80 | (c >> 6 & 63)); r += char(0x80 | (c & 63)); }
  }
  unsigned hex4() {
    if (i + 4 > t.size()) err("eksik \\u");
    unsigned v = strtoul(t.substr(i, 4).c_str(), nullptr, 16);
    i += 4;
    return v;
  }
  std::string str() {
    std::string r;
    i++;
    while (true) {
      if (i >= t.size()) err("kapanmamis metin");
      char c = t[i++];
      if (c == '"') return r;
      if (c != '\\') { r += c; continue; }
      if (i >= t.size()) err("eksik kacis");
      c = t[i++];
      switch (c) {
        case 'n': r += '\n'; break;
        case 't': r += '\t'; break;
        case 'r': r += '\r'; break;
        case 'b': r += '\b'; break;
        case 'f': r += '\f'; break;
        case 'u': {
          unsigned v = hex4();
          if (v >= 0xD800 && v < 0xDC00 && i + 1 < t.size() && t[i] == '\\' && t[i + 1] == 'u') {
            i += 2;
            v = 0x10000 + ((v - 0xD800) << 10) + (hex4() - 0xDC00);
          }
          utf8(v, r);
          break;
        }
        default: r += c;
      }
    }
  }
 public:
  explicit JParser(const std::string& s) : t(s) { if (t.compare(0, 3, "\xEF\xBB\xBF") == 0) i = 3; }
  JV document() {
    JV v = parse();
    ws();
    if (i != t.size()) err("belge sonunda fazlalik");
    return v;
  }
  JV parse() {
    ws();
    if (i >= t.size()) err("beklenmeyen son");
    JV v;
    char c = t[i];
    if (c == '{') {
      v.k = JV::OBJ; i++; ws();
      if (i < t.size() && t[i] == '}') { i++; return v; }
      while (true) {
        ws();
        if (i >= t.size() || t[i] != '"') err("anahtar bekleniyor");
        std::string key = str();
        ws();
        if (i >= t.size() || t[i++] != ':') err("':' bekleniyor");
        v.o[key] = parse();
        ws();
        if (i >= t.size()) err("kapanmamis nesne");
        if (t[i] == ',') { i++; continue; }
        if (t[i] == '}') { i++; return v; }
        err("',' veya '}' bekleniyor");
      }
    }
    if (c == '[') {
      v.k = JV::ARR; i++; ws();
      if (i < t.size() && t[i] == ']') { i++; return v; }
      while (true) {
        v.a.push_back(parse());
        ws();
        if (i >= t.size()) err("kapanmamis dizi");
        if (t[i] == ',') { i++; continue; }
        if (t[i] == ']') { i++; return v; }
        err("',' veya ']' bekleniyor");
      }
    }
    if (c == '"') { v.k = JV::STR; v.s = str(); return v; }
    if (c == 't') { lit("true"); v.k = JV::BOOL; v.b = true; return v; }
    if (c == 'f') { lit("false"); v.k = JV::BOOL; return v; }
    if (c == 'n') { lit("null"); return v; }
    if (c != '-' && !(c >= '0' && c <= '9')) err("gecersiz deger");
    char* e;
    v.n = strtod(t.c_str() + i, &e);
    if (e == t.c_str() + i || !std::isfinite(v.n)) err("gecersiz deger");
    v.k = JV::NUM;
    i = e - t.c_str();
    return v;
  }
};
inline std::string jesc(const std::string& s) {
  std::string r = "\"";
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { r += '\\'; r += char(c); }
    else if (c < 32) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); r += b; }
    else r += char(c);
  }
  return r + "\"";
}
