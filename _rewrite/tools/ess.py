#!/usr/bin/env python3
"""General.ess string table codec (KTDXLIB/KTDXStringTable.cpp LoadStringTable).

File: UTF-16LE with BOM (FF FE, skipped by fseek(2)). Lines end with CRLF (stored un-XORed).
Each line body (without CRLF) is XORed per UTF-16 code unit with 16 (0x0010), then reads
"<index>\t<content>". index must equal the 0-based line number, otherwise content becomes ""
(the entry is still pushed). Inside content the 2-char sequence "\\n" becomes CRLF at load time.
fgetws buffer = 2048 wchar -> a line must be < 2047 code units including CRLF.

usage: ess.py dump <General.ess> <out.tsv>      (tsv: index<TAB>content, content kept raw incl. "\\n")
       ess.py build <in.tsv> <General.ess>
       ess.py check <General.ess>               (decode -> encode must be byte-identical)
"""
import sys


def decode(b):
    assert b[:2] == b'\xff\xfe', 'missing UTF-16LE BOM'
    lines = b[2:].decode('utf-16le').split('\n')
    if lines and lines[-1] == '':
        lines = lines[:-1]
    out = []
    for i, l in enumerate(lines):
        s = l[:-1] if l.endswith('\r') else l
        s = ''.join(chr(ord(c) ^ 16) for c in s)
        idx, tab, content = s.partition('\t')
        out.append((int(idx) if idx.strip().lstrip('-').isdigit() else idx, content if tab else ''))
    return out


def encode(rows):
    body = ''
    for idx, content in rows:
        s = '%s\t%s' % (idx, content)
        assert len(s) + 2 < 2047, 'line too long for fgetws(2048)'
        body += ''.join(chr(ord(c) ^ 16) for c in s) + '\r\n'
    return b'\xff\xfe' + body.encode('utf-16le')


def to_runtime(rows):
    """What CKTDXStringTable holds in memory (index-checked, \\n -> CRLF)."""
    return [(c if idx == i else '').replace('\\n', '\r\n') for i, (idx, c) in enumerate(rows)]


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'dump':
        rows = decode(open(sys.argv[2], 'rb').read())
        with open(sys.argv[3], 'w', encoding='utf-8', newline='\n') as f:
            for idx, c in rows:
                f.write('%s\t%s\n' % (idx, c))
        print('strings', len(rows))
    elif cmd == 'build':
        rows = []
        for l in open(sys.argv[2], encoding='utf-8').read().split('\n'):
            if l == '':
                continue
            idx, _, c = l.partition('\t')
            rows.append((idx, c))
        open(sys.argv[3], 'wb').write(encode(rows))
        print('strings', len(rows))
    elif cmd == 'check':
        b = open(sys.argv[2], 'rb').read()
        rows = decode(b)
        bad = sum(1 for i, (idx, _) in enumerate(rows) if idx != i)
        print('strings', len(rows), 'index mismatches', bad, 'roundtrip identical', encode(rows) == b)
    else:
        print(__doc__)
