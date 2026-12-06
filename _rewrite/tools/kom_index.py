#!/usr/bin/env python3
"""Index every member of every KOM (directory only, no decompression) -> TSV.
usage: kom_index.py <out.tsv> <a.kom> [b.kom ...]
columns: kom, name, size (uncompressed), csize (stored), alg (Algorithm attr), adler32 (Checksum attr from the XML directory)
KOMs are processed in sorted file-name order; members in XML directory order (= on-disk order)."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kom import read_kom
out, koms = sys.argv[1], sorted(sys.argv[2:], key=lambda p: os.path.basename(p).lower())
n = 0
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    f.write('kom\tname\tsize\tcsize\talg\tadler32\n')
    for p in koms:
        _, files = read_kom(p)
        for a, _raw in files:
            f.write('%s\t%s\t%s\t%s\t%s\t%s\n' % (os.path.basename(p), a['Name'], a['Size'], a['CompressedSize'], a.get('Algorithm', '0'), a['Checksum']))
            n += 1
print('members', n, 'koms', len(koms))
