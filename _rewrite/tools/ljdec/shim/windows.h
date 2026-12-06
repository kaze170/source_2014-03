#pragma once
#include <cstdio>
#include <cstring>
#include <cstdint>
typedef FILE* HANDLE; typedef uint32_t DWORD;
#define INVALID_HANDLE_VALUE ((FILE*)nullptr)
#define GENERIC_READ 1
#define GENERIC_WRITE 2
#define OPEN_EXISTING 3
#define CREATE_ALWAYS 2
#define FILE_ATTRIBUTE_NORMAL 0
#define FILE_FLAG_SEQUENTIAL_SCAN 0
inline HANDLE CreateFileA(const char* p, int mode, void*, void*, int, int, void*) { return fopen(p, mode == GENERIC_READ ? "rb" : "wb"); }
inline DWORD GetFileSize(HANDLE f, DWORD* hi) { long c = ftell(f); fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, c, SEEK_SET); if (hi) *hi = 0; return (DWORD)n; }
inline bool ReadFile(HANDLE f, void* b, DWORD n, DWORD* r, void*) { *r = (DWORD)fread(b, 1, n, f); return true; }
inline bool WriteFile(HANDLE f, const void* b, DWORD n, DWORD* w, void*) { *w = (DWORD)fwrite(b, 1, n, f); return true; }
inline bool CloseHandle(HANDLE f) { fclose(f); return true; }
#define MB_ICONWARNING 0
#define MB_YESNO 0
#define MB_DEFBUTTON2 0
#define IDYES 6
inline int MessageBoxA(void*, const char*, const char*, int) { return IDYES; }
