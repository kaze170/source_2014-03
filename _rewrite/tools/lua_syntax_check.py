#!/usr/bin/env python3
"""Syntax-check decompiled Lua with a real Lua 5.1 parser (pip install lupa).
usage: lua_syntax_check.py <lua_dir>"""
import os, sys, lupa.lua51 as L
D = sys.argv[1]
ls = L.LuaRuntime().eval('loadstring')
bad = []
files = sorted(f for f in os.listdir(D) if f.lower().endswith('.lua'))
for f in files:
    r = ls(open(os.path.join(D, f), 'rb').read(), f)
    if isinstance(r, tuple) or r is None:
        bad.append((f, r[1] if isinstance(r, tuple) else None))
print('files', len(files), 'syntax errors', len(bad))
for b in bad: print(b)
