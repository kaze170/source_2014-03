#include "main.h"
#include <iostream>
struct Error { const std::string message, filePath, function, source, line; };
void print(const std::string& m) { /* quiet */ }
void print_progress_bar(const double&, const double&) {}
void erase_progress_bar() {}
void assert(const bool& a, const std::string& message, const std::string& filePath, const std::string& function, const std::string& source, const uint32_t& line) {
  if (!a) throw Error{ message, filePath, function, source, std::to_string(line) };
}
std::string byte_to_string(const uint8_t& byte) { char b[8]; snprintf(b, 8, "0x%02X", byte); return b; }
// usage: ljdec in.luac out.lua   (or: ljdec -l list.txt  with lines "in\tout")
static int one(const std::string& in, const std::string& out) {
  Bytecode bc(in); Ast ast(bc, false, false); Lua lua(bc, ast, out, true, false, true);
  try { bc(); ast(); lua(); return 0; }
  catch (const Error& e) { std::cerr << "FAIL " << in << " : " << e.function << " " << e.source << ":" << e.line << " " << e.message << "\n"; return 1; }
  catch (...) { std::cerr << "FAIL " << in << " : unknown\n"; return 1; }
}
int main(int argc, char** argv) {
  if (argc == 3 && std::string(argv[1]) == "-l") {
    FILE* f = fopen(argv[2], "r"); char buf[4096]; int fails = 0, n = 0;
    while (fgets(buf, sizeof buf, f)) { std::string s(buf); while (!s.empty() && (s.back()=='\n'||s.back()=='\r')) s.pop_back();
      auto t = s.find('\t'); if (t == std::string::npos) continue; n++; fails += one(s.substr(0, t), s.substr(t + 1)); }
    std::cerr << "done " << n << " fails " << fails << "\n"; return 0;
  }
  return one(argv[1], argv[2]);
}
