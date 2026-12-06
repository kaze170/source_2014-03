#!/usr/bin/env python3
"""HK client P2P sync datagram codec (docs/10_udp.md §2.3, A3-b).

Usage:
  udp_sync.py decode <hex>     decode one datagram (first byte = UDP ID)
  udp_sync.py selftest         round-trip test

Only needed for test clients / packet debugging; the server relays these verbatim.
"""
import struct
import sys
import zlib

XPT_UDP_PACKET_PACK = 21
XPT_UNIT_NPC_SYNC_PACK = 22
XPT_UNIT_NPC_MINISYNC_PACK = 23
XPT_UNIT_PET_SYNC_PACK = 24
XPT_UNIT_USER_SYNC_PACK = 25
XPT_UNIT_USER_SYNC_PACK_FOR_WEDDING_HALL = 26
MTU_MAX = 508

# (bit, name, struct fmt) in serialization order
USER_FIELDS = [
    (0, "nowState", "B"), (1, "nowAction", "B"), (2, "stateChangeNum", "b"),
    (3, "posX", "e"), (4, "posY", "f"), (5, "posZ", "e"),
    (6, "lastTouchLineIndex", "B"), (7, "nowHp", "f"), (8, "nowMp", "f"),
    (9, "encodedData", "B"), (10, "cannonBallCountAndEtc", "h"),
    (11, "randomTableIndex", "H"), (12, "hitCount", "B"), (13, "hittedCount", "B"),
    (14, "numOfDeBuff", "B"), (15, "relativePos", "I"),
]


def half_trunc(x: float) -> float:
    """floatToHalf (truncating) then back to float, like the client."""
    i = struct.unpack("<I", struct.pack("<f", x))[0]
    s = (i >> 16) & 0x8000
    e = ((i >> 23) & 0xFF) - (127 - 15)
    m = i & 0x7FFFFF
    if e <= 0:
        h = 0 if e < -10 else s | (((m | 0x800000) >> (1 - e)) >> 13)
    elif e == 0xFF - (127 - 15):
        h = s | 0x7C00 | ((m >> 13) | (1 if m and not (m >> 13) else 0) if m else 0)
    elif e > 30:
        h = s | 0x7C00
    else:
        h = s | (e << 10) | (m >> 13)
    return struct.unpack("<e", struct.pack("<H", h))[0]


def user_zero():
    return {name: 0 for _, name, _ in USER_FIELDS}


def user_encode(rec: dict, prev: dict | None) -> bytes:
    flags, body = 0, b""
    for bit, name, fmt in USER_FIELDS:
        v = half_trunc(rec[name]) if fmt == "e" else rec[name]
        pv = None if prev is None else (half_trunc(prev[name]) if fmt == "e" else prev[name])
        if prev is None or pv != v:
            flags |= 1 << bit
            body += struct.pack("<" + fmt, v)
    return struct.pack("<H", flags) + body


def user_decode(buf: bytes, off: int, state: dict):
    (flags,) = struct.unpack_from("<H", buf, off)
    off += 2
    for bit, name, fmt in USER_FIELDS:
        if flags & (1 << bit):
            (state[name],) = struct.unpack_from("<" + fmt, buf, off)
            off += struct.calcsize(fmt)
    return off, dict(state, _flags=flags)


NPC_FMT = "<iBeefebeeeBBHHI"  # 32 bytes


def npc_decode(buf, off):
    v = struct.unpack_from(NPC_FMT, buf, off)
    off += struct.calcsize(NPC_FMT)
    keys = ["uid", "stateChangeParts", "speedX", "speedY", "hp", "mp", "state",
            "posX", "posY", "posZ", "lastTouch", "mindFlag", "randIdx", "defRandIdx", "relativePos"]
    r = dict(zip(keys, v))
    r["stateChangeNum"] = r["stateChangeParts"] & 0xF
    r["stateModifyNum"] = r["stateChangeParts"] >> 4
    if r["mindFlag"] & 0x20:
        b = buf[off]; off += 1
        r["reactionUnitIndex"] = b & 0x7F
        r["relaxCheck"] = bool(b & 0x80)
    if r["mindFlag"] & 0x08:
        r["targetUnitIndex"] = struct.unpack_from("<b", buf, off)[0]; off += 1
    return off, r


MINI_FMT = "<iIb"  # 9
PET_FMT = "<qbeeebeeeB?H"  # 26
WEDDING_FMT = "<qbbfffB?"  # 24


def decode_pack(payload: bytes):
    uid, frame = struct.unpack_from("<qI", payload, 0)
    out = {"unitUID": uid, "frameMoveCount": frame, "groups": []}
    off = 12
    while off + 2 < len(payload):
        (size,) = struct.unpack_from("<H", payload, off)
        comp, size = bool(size & 0x8000), size & 0x7FFF
        raw = payload[off + 2: off + 2 + size]
        off += 2 + size
        if size == 0:
            continue
        data = zlib.decompress(raw) if comp else raw
        d = 0
        while d < len(data):
            gid = data[d]
            if gid <= XPT_UDP_PACKET_PACK:
                break
            n = data[d + 1]
            d += 2
            recs = []
            if gid == XPT_UNIT_USER_SYNC_PACK:
                st = user_zero()
                for _ in range(n):
                    d, r = user_decode(data, d, st)
                    recs.append(r)
            elif gid == XPT_UNIT_NPC_SYNC_PACK:
                for _ in range(n):
                    d, r = npc_decode(data, d)
                    recs.append(r)
            elif gid == XPT_UNIT_NPC_MINISYNC_PACK:
                for _ in range(n):
                    recs.append(dict(zip(["uid", "relativePos", "target"], struct.unpack_from(MINI_FMT, data, d))))
                    d += 9
            elif gid == XPT_UNIT_PET_SYNC_PACK:
                for _ in range(n):
                    recs.append(struct.unpack_from(PET_FMT, data, d))
                    d += 26
            else:
                break
            out["groups"].append({"id": gid, "compressed": comp, "records": recs})
    return out


def decode_datagram(b: bytes):
    if b[0] == XPT_UDP_PACKET_PACK:
        return decode_pack(b[1:])
    if b[0] == XPT_UNIT_USER_SYNC_PACK_FOR_WEDDING_HALL and len(b) == 25:
        return {"wedding": struct.unpack("<" + WEDDING_FMT[1:], b[1:])}
    return {"id": b[0], "raw": b[1:].hex()}


def build_pack(uid, frame, groups, compress=True):
    """groups: list of (id, [record bytes])."""
    block = b"".join(bytes([gid, len(recs)]) + b"".join(recs) for gid, recs in groups)
    z = zlib.compress(block)
    if compress and len(z) < len(block):
        blk = struct.pack("<H", len(z) | 0x8000) + z
    else:
        blk = struct.pack("<H", len(block)) + block
    return bytes([XPT_UDP_PACKET_PACK]) + struct.pack("<qI", uid, frame) + blk


def selftest():
    a = user_zero(); a.update(nowState=5, posX=12.5, posY=-30.25, posZ=0.0, lastTouchLineIndex=3,
                              nowHp=1234.0, nowMp=50.0, encodedData=0x81, randomTableIndex=77)
    b = dict(a); b.update(nowState=6, posX=13.0, hitCount=1)
    recs = [user_encode(a, user_zero()), user_encode(b, a)]
    assert len(recs[1]) == 2 + 1 + 2 + 1, recs[1].hex()
    npc = struct.pack(NPC_FMT, 1, 0x21, 0.5, 0, 100.0, 10, 3, 1.0, 2.0, 0.0, 4, 0x80 | 0x08, 9, 10, 0) + b"\x00"
    for comp in (False, True):
        dg = build_pack(0x123456789, 42, [(25, recs * 4), (22, [npc])], compress=comp)
        assert len(dg) <= MTU_MAX
        o = decode_datagram(dg)
        assert o["unitUID"] == 0x123456789 and o["frameMoveCount"] == 42
        u = o["groups"][0]["records"]
        assert u[0]["nowState"] == 5 and u[1]["nowState"] == 6 and u[1]["posY"] == -30.25 and u[1]["hitCount"] == 1
        n = o["groups"][1]["records"][0]
        assert n["uid"] == 1 and n["stateChangeNum"] == 1 and n["stateModifyNum"] == 2 and n["targetUnitIndex"] == 0
    assert half_trunc(1.0009765625 + 0.0004) == 1.0009765625  # truncation, not rounding
    assert struct.calcsize(NPC_FMT) == 32 and struct.calcsize(PET_FMT) == 26 and struct.calcsize(WEDDING_FMT) == 24
    print("selftest OK")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "selftest":
        selftest()
    elif len(sys.argv) >= 3 and sys.argv[1] == "decode":
        import json
        print(json.dumps(decode_datagram(bytes.fromhex(sys.argv[2])), indent=1, default=str))
    else:
        print(__doc__)
