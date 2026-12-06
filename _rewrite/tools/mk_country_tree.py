#!/usr/bin/env python3
"""Create a copy of the server+client source tree with inactive #if branches removed.

usage: mk_country_tree.py <repo> <out_root> <hk|tw>
Server dirs use data/server_defines_<c>.h, client dirs data/client_defines_<c>.h.
The result can be fed to event_usage.py (same directory layout).
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unifdef import load_defs, load_text, process
repo, out, c = sys.argv[1:4]
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
sdefs = load_defs(os.path.join(D, f'server_defines_{c}.h'))
cdefs = load_defs(os.path.join(D, f'client_defines_{c}.h'))
n = 0
for top, defs in [('KncWX2Server', sdefs), ('X2Lib', cdefs), ('X2', cdefs), ('KTDXLIB', cdefs), ('X2ServerProtocol', cdefs)]:
    for r, _, fs in os.walk(os.path.join(repo, top)):
        if '.svn' in r:
            continue
        for f in fs:
            if not f.lower().endswith(('.cpp', '.h', '.inl')):
                continue
            p = os.path.join(r, f)
            o = os.path.join(out, os.path.relpath(p, repo))
            os.makedirs(os.path.dirname(o), exist_ok=True)
            open(o, 'w', encoding='utf-8').write(process(load_text(p), defs))
            n += 1
print('files', n)
