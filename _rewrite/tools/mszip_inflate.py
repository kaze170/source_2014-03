"""Minimal raw-DEFLATE decoder with D3DX MSZIP quirk: stored blocks carry LEN but no NLEN."""
import struct

_LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258]
_LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0]
_DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577]
_DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13]
_CLORD = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]


def _huff(lengths):
    # canonical Huffman -> dict {(len, code): sym}
    maxl = max(lengths) if lengths else 0
    bl = [0] * (maxl + 1)
    for l in lengths:
        if l:
            bl[l] += 1
    code, nxt = 0, [0] * (maxl + 2)
    for b in range(1, maxl + 1):
        code = (code + bl[b - 1]) << 1
        nxt[b] = code
    t = {}
    for s, l in enumerate(lengths):
        if l:
            t[(l, nxt[l])] = s
            nxt[l] += 1
    return t, maxl


class _Bits:
    def __init__(self, d):
        self.d, self.p, self.b, self.n = d, 0, 0, 0

    def get(self, k):
        while self.n < k:
            self.b |= self.d[self.p] << self.n
            self.p += 1
            self.n += 8
        v = self.b & ((1 << k) - 1)
        self.b >>= k
        self.n -= k
        return v

    def sym(self, h):
        t, maxl = h
        code = 0
        for l in range(1, maxl + 1):
            code = (code << 1) | self.get(1)
            s = t.get((l, code))
            if s is not None:
                return s
        raise ValueError('bad huffman code')

    def align(self):
        self.b, self.n = 0, 0


_FIXED = None


def inflate(data, dictionary=b'', nlen=False, limit=None):
    global _FIXED
    if _FIXED is None:
        _FIXED = (_huff([8] * 144 + [9] * 112 + [7] * 24 + [8] * 8), _huff([5] * 30))
    out = bytearray(dictionary)
    base = len(out)
    bs = _Bits(data)
    while True:
        final = bs.get(1)
        typ = bs.get(2)
        if typ == 0:
            bs.align()
            ln = struct.unpack_from('<H', data, bs.p)[0]
            bs.p += 2
            if nlen:
                bs.p += 2
            out += data[bs.p:bs.p + ln]
            bs.p += ln
        elif typ in (1, 2):
            if typ == 1:
                lit, dist = _FIXED
            else:
                hlit, hdist, hclen = bs.get(5) + 257, bs.get(5) + 1, bs.get(4) + 4
                cl = [0] * 19
                for i in range(hclen):
                    cl[_CLORD[i]] = bs.get(3)
                ch = _huff(cl)
                ls = []
                while len(ls) < hlit + hdist:
                    s = bs.sym(ch)
                    if s < 16:
                        ls.append(s)
                    elif s == 16:
                        ls += [ls[-1]] * (3 + bs.get(2))
                    elif s == 17:
                        ls += [0] * (3 + bs.get(3))
                    else:
                        ls += [0] * (11 + bs.get(7))
                lit, dist = _huff(ls[:hlit]), _huff(ls[hlit:])
            while True:
                s = bs.sym(lit)
                if s < 256:
                    out.append(s)
                elif s == 256:
                    break
                else:
                    s -= 257
                    ln = _LBASE[s] + bs.get(_LEXT[s])
                    ds = bs.sym(dist)
                    d = _DBASE[ds] + bs.get(_DEXT[ds])
                    for _ in range(ln):
                        out.append(out[-d])
        else:
            raise ValueError('bad block type')
        if final or bs.p >= len(data) and bs.n < 3:
            break
        if limit is not None and len(out) - base >= limit:
            break
    return bytes(out[base:])
