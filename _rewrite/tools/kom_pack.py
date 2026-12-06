#!/usr/bin/env python3
"""KOM v0.3 writer + XORCRC encryptor (inverse of kom.py).

Format follows the original packer (X2Patcher/kom.cpp Komfile::Save):
  char[52] "KOG GC TEAM MASSFILE V.0.3." (NUL padded)
  u32 count | u32 compressed(=1) | u32 filetime | u32 adler32(xml) | u32 xmlLen | xml | member data...
  filetime  = sum(member FileTime) mod 2^32
  xml       = '<?xml version="1.0"?><Files>' + '<File Name=".." Size=".." CompressedSize=".."
               Checksum="%08x" FileTime="%08x" Algorithm="N" />'* + '</Files>'
  members are ordered by std::map<std::string> (= byte order of the name); data follows in the same order.
  Checksum = FileTime = adler32(stored bytes)       (stored = zlib(plain), XORCRC-encrypted when Algorithm=2)
  Algorithm 0 = zlib only, 2 = zlib then XORCRC over the compressed bytes (name = member name, size = compressed size)

usage:
  kom_pack.py replace <in.kom> <out.kom> <member> <plain_file> [--alg N]   replace/add one member
  kom_pack.py unpack  <in.kom> <out_dir>                                   decrypt+inflate all members
  kom_pack.py pack    <in_dir> <out.kom> [--enc .lua,.txt,.kim]            pack a directory (alg 2 for --enc exts)
  kom_pack.py selftest <in.kom>                                            rebuild byte-identical from stored bytes
"""
import os, sys, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kom

MAGIC = b'KOG GC TEAM MASSFILE V.0.3.'


def xorcrc_encrypt(plain, name):
    """Inverse of kom.xorcrc_decrypt. `plain` is the zlib stream (encrypt-after-compress)."""
    T = kom.T
    inv = [0] * 256                      # low byte of the CRC table is a permutation of 0..255
    for s, t in enumerate(T):
        inv[t & 0xff] = s
    pre = bytearray()
    for ch in name.lower():
        v = ord(ch); pre.append(v & 0xff); v >>= 8
        if v: pre.append(v & 0xff)
    n = len(plain)
    for _ in range(4):
        if n == 0: break
        pre.append(n & 0xff); n >>= 8
    crc = 0xFFFFFFFF
    for i, b in enumerate(pre):
        crc = (crc >> 8) ^ T[(crc & 0xff) ^ b ^ kom.KEY1[i % 20]]
    idx = len(pre) % 20
    key = kom.KEY1[idx:] + kom.KEY1[:idx]
    out = bytearray(len(plain))
    for i, p in enumerate(plain):
        comp = (crc & 0xff) ^ key[i % 20]
        stored = inv[p ^ comp]
        enc = T[stored]
        out[i] = stored ^ 0xff ^ comp
        crc = (crc >> 8) ^ ((enc & 0xFFFFFF00) | stored)
    return bytes(out)


def encode_member(name, plain, alg, level=6):
    z = zlib.compress(plain, level)
    if alg == 2:
        z = xorcrc_encrypt(z, name)
    elif alg != 0:
        raise ValueError('unsupported Algorithm %r' % alg)
    return z


def decode_member(attrs, raw):
    d = kom.xorcrc_decrypt(raw, attrs['Name']) if attrs['Algorithm'] == '2' else raw
    return zlib.decompress(d)


def build_kom(members):
    """members: list of dict(Name, Size, stored(bytes), Algorithm). Returns KOM bytes."""
    members = sorted(members, key=lambda m: m['Name'].encode('cp950'))
    names = [m['Name'].upper() for m in members]
    if len(set(names)) != len(names):
        raise ValueError('duplicate member names (case-insensitive) -> client crash')
    xml = '<?xml version="1.0"?><Files>'
    ft = 0
    for m in members:
        a = zlib.adler32(m['stored']) & 0xffffffff
        ft = (ft + a) & 0xffffffff
        xml += ('<File Name="%s" Size="%d" CompressedSize="%d" Checksum="%08x" FileTime="%08x" Algorithm="%d" />'
                % (m['Name'], m['Size'], len(m['stored']), a, a, int(m['Algorithm'])))
    xml += '</Files>'
    xb = xml.encode('cp950')
    hdr = MAGIC.ljust(52, b'\0') + struct.pack('<IIIII', len(members), 1, ft, zlib.adler32(xb) & 0xffffffff, len(xb))
    return hdr + xb + b''.join(m['stored'] for m in members)


def load_members(path):
    _, files = kom.read_kom(path)
    return [dict(Name=a['Name'], Size=int(a['Size']), stored=raw, Algorithm=int(a['Algorithm'])) for a, raw in files]


def main(argv):
    if len(argv) < 2:
        print(__doc__); return 1
    cmd = argv[1]
    if cmd == 'selftest':
        src = open(argv[2], 'rb').read()
        ms = load_members(argv[2])
        same = build_kom(ms) == src
        rt = all(kom.xorcrc_decrypt(xorcrc_encrypt(m['stored'], m['Name']), m['Name']) == m['stored'] for m in ms[:50])
        dec = all(len(decode_member({'Name': m['Name'], 'Algorithm': str(m['Algorithm'])}, m['stored'])) == m['Size'] for m in ms)
        print('rebuild identical:', same, '| encrypt/decrypt roundtrip:', rt, '| all members inflate to Size:', dec)
        return 0 if (same and rt and dec) else 2
    if cmd == 'replace':
        inp, outp, name, pf = argv[2:6]
        alg = None
        if '--alg' in argv: alg = int(argv[argv.index('--alg') + 1])
        ms = load_members(inp)
        plain = open(pf, 'rb').read()
        hit = [m for m in ms if m['Name'].upper() == name.upper()]
        if hit:
            m = hit[0]
            if alg is None: alg = m['Algorithm']
            m.update(Size=len(plain), stored=encode_member(m['Name'], plain, alg), Algorithm=alg)
        else:
            if alg is None: alg = 2 if os.path.splitext(name)[1].lower() in ('.lua', '.txt', '.kim') else 0
            ms.append(dict(Name=name, Size=len(plain), stored=encode_member(name, plain, alg), Algorithm=alg))
        open(outp, 'wb').write(build_kom(ms))
        print('wrote', outp, 'members', len(ms), 'alg', alg)
        return 0
    if cmd == 'unpack':
        inp, od = argv[2:4]
        os.makedirs(od, exist_ok=True)
        _, files = kom.read_kom(inp)
        for a, raw in files:
            open(os.path.join(od, a['Name']), 'wb').write(decode_member(a, raw))
        print('unpacked', len(files))
        return 0
    if cmd == 'pack':
        ind, outp = argv[2:4]
        enc = ['.lua', '.txt', '.kim']
        if '--enc' in argv: enc = argv[argv.index('--enc') + 1].lower().split(',')
        ms = []
        for fn in sorted(os.listdir(ind)):
            p = os.path.join(ind, fn)
            if not os.path.isfile(p): continue
            plain = open(p, 'rb').read()
            alg = 2 if os.path.splitext(fn)[1].lower() in enc else 0
            ms.append(dict(Name=fn, Size=len(plain), stored=encode_member(fn, plain, alg), Algorithm=alg))
        open(outp, 'wb').write(build_kom(ms))
        print('wrote', outp, 'members', len(ms))
        return 0
    print(__doc__); return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
