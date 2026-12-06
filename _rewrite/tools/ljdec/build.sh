#!/bin/sh
# Linux port of marsinator358/luajit-decompiler-v2 @ 6a8a0cec48fdf175dddaca5d3fbfe3aa59b5550a (MIT).
# Changes: shim/windows.h (Win32 API stubs), forward-slash includes, all class access
# specifiers made public (g++ rejects some MSVC-accepted redeclarations), main_linux.cpp
# (CLI: ljdec <in.luac> <out.lua>  |  ljdec -l <listfile with "in<TAB>out" lines>).
set -e
cd "$(dirname "$0")"
g++ -std=c++20 -O2 -funsigned-char -fpermissive -w -Ishim -I. -o ljdec main_linux.cpp bytecode/*.cpp ast/*.cpp lua/*.cpp
echo built ./ljdec
