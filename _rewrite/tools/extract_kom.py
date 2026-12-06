#!/usr/bin/env python3
"""Extract members from Elsword KOM v0.3 archives.

usage: extract_kom.py <out_dir> <kom files...> [--ext .lua,.txt,...] [--std-luajit]

--std-luajit : rewrite the KOG LuaJIT header (1B 4B 4C 81) to the upstream
               LuaJIT 2.0 header (1B 4C 4A 01) and save as <name>.luac so that
               stock LuaJIT 2.0.x tools / decompilers accept the file.
               (Verified: the bytecode format of luajitLib/LuaJIT-2.0.2 is
               otherwise identical to upstream LuaJIT 2.0.2, commit 21af151.)
Algorithm 0 = zlib, Algorithm 2 = XORCRC(lowercase name) then zlib.
"""
import os, sys, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kom import read_kom, xorcrc_decrypt

args = sys.argv[1:]
exts = None
std = False
if '--ext' in args:
    i = args.index('--ext'); exts = set(args[i + 1].lower().split(',')); del args[i:i + 2]
if '--std-luajit' in args:
    args.remove('--std-luajit'); std = True
out = args[0]
os.makedirs(out, exist_ok=True)
n = 0
for kom in args[1:]:
    info, files = read_kom(kom)
    for a, raw in files:
        name = a['Name']
        e = os.path.splitext(name)[1].lower()
        if exts and e not in exts:
            continue
        data = raw
        if a['Algorithm'] == '2':
            data = xorcrc_decrypt(raw, name)
        data = zlib.decompress(data)
        assert len(data) == int(a['Size']), name
        if std and data[:4] == b'\x1bKL\x81':
            data = b'\x1bLJ\x01' + data[4:]
            name += 'c'
        open(os.path.join(out, name), 'wb').write(data)
        n += 1
print('extracted', n)
