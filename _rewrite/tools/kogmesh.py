#!/usr/bin/env python3
"""KOG preprocessed client asset reader (docs/12_client_assets.md §3–§6).

Formats (all little-endian, #pragma pack(1)):
  KME  'KME ' v0x0200  static mesh            (KTDXDeviceXMesh.cpp       KMEHeader/KMEMaterial)
  KSM  'KSM ' v0x0200  skinned mesh + frames  (KTDXDeviceXSkinMesh.cpp   KSMHeader/KSMFrame/...)
  KAC  'KAC ' v0x0100  animation controller   (KTDXAnimationController.cpp, embedded in KSM)
  XET  'XET ' v0x0100  texture change table   (KTDXDeviceXET_Preprocessing.h)
  TET  'TET ' v0x0100  texture UV atlas       (KTDXDeviceTET_Preprocessing.h)

usage:
  kogmesh.py info  <file>          human readable summary
  kogmesh.py json  <file>          full decode as JSON (vertex data summarized unless --full)
  kogmesh.py stats <kom...>        count formats / FVFs / KAC set types over KOM archives
  kogmesh.py selftest
"""
import json
import os
import re
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

D3DXMESH_32BIT = 0x001


# ---------------------------------------------------------------- helpers
def fvf_size(fvf):
    """D3DXGetFVFVertexSize equivalent."""
    pos = fvf & 0x400E
    size = {0x002: 12, 0x004: 16, 0x006: 16, 0x008: 20, 0x00A: 24, 0x00C: 28, 0x00E: 32, 0x4002: 16}.get(pos, 0)
    if fvf & 0x010:
        size += 12  # NORMAL
    if fvf & 0x020:
        size += 4   # PSIZE
    if fvf & 0x040:
        size += 4   # DIFFUSE
    if fvf & 0x080:
        size += 4   # SPECULAR
    ntex = (fvf >> 8) & 0xF
    for i in range(ntex):
        f = (fvf >> (16 + 2 * i)) & 3
        size += {0: 8, 1: 12, 2: 16, 3: 4}[f]
    return size


def fvf_desc(fvf):
    pos = fvf & 0x400E
    parts = [{0x002: 'XYZ', 0x004: 'XYZRHW', 0x006: 'XYZB1', 0x008: 'XYZB2', 0x00A: 'XYZB3',
              0x00C: 'XYZB4', 0x00E: 'XYZB5', 0x4002: 'XYZW'}.get(pos, 'pos?%x' % pos)]
    if fvf & 0x1000:
        parts.append('LASTBETA_UBYTE4')
    if fvf & 0x8000:
        parts.append('LASTBETA_D3DCOLOR')
    for bit, n in ((0x010, 'NORMAL'), (0x020, 'PSIZE'), (0x040, 'DIFFUSE'), (0x080, 'SPECULAR')):
        if fvf & bit:
            parts.append(n)
    ntex = (fvf >> 8) & 0xF
    if ntex:
        parts.append('TEX%d' % ntex)
    return '|'.join(parts)


class Mem:
    """KMemoryDeserializer: offsets are absolute from the start of the buffer."""

    def __init__(self, b):
        self.b = b

    def u32(self, o):
        return struct.unpack_from('<I', self.b, o)[0]

    def f(self, fmt, o):
        return struct.unpack_from('<' + fmt, self.b, o)

    def dupstr(self, o):
        """RetrieveDupString: u32 byte length + bytes (no NUL needed); offset 0 = NULL."""
        if not o:
            return None
        n = self.u32(o)
        return self.b[o + 4:o + 4 + n].decode('cp949', 'replace')

    def wstr16(self, o):
        """XET/TET GetString: u16 char count + UTF-16LE + u16 0; offset 0 = ''."""
        if not o:
            return ''
        n = struct.unpack_from('<H', self.b, o)[0]
        s = self.b[o + 2:o + 2 + 2 * n].decode('utf-16le')
        if self.b[o + 2 + 2 * n:o + 4 + 2 * n] != b'\0\0':
            raise ValueError('string at %d not NUL terminated' % o)
        return s


def material(m, o):
    v = m.f('17fI', o)
    return {'diffuse': v[0:4], 'ambient': v[4:8], 'specular': v[8:12], 'emissive': v[12:16],
            'power': v[16], 'texture': m.dupstr(v[17])}


def mesh_body(m, fvf, opts, nmat, omat, nv, ov, nf, oi, oa, full=False):
    vs = fvf_size(fvf)
    isz = 4 if opts & D3DXMESH_32BIT else 2
    out = {'fvf': '0x%X' % fvf, 'fvf_desc': fvf_desc(fvf), 'vertex_size': vs, 'options': '0x%X' % opts,
           'index_size': isz, 'num_vertices': nv, 'num_faces': nf,
           'materials': [material(m, omat + 72 * i) for i in range(nmat)]}
    for name, o, n in (('vertices', ov, nv * vs), ('indices', oi, nf * 3 * isz), ('attributes', oa, nf * 4)):
        if o + n > len(m.b):
            raise ValueError('%s out of range' % name)
    attrs = struct.unpack_from('<%dI' % nf, m.b, oa)
    out['attribute_ids'] = sorted(set(attrs))
    if full:
        out['vertex_bytes_hex'] = m.b[ov:ov + nv * vs].hex()
        out['indices'] = list(struct.unpack_from('<%d%s' % (nf * 3, 'I' if isz == 4 else 'H'), m.b, oi))
        out['attributes'] = list(attrs)
    else:
        out['first_vertex_floats'] = m.f('%df' % min(vs // 4, 8), ov) if nv else []
    return out


# ---------------------------------------------------------------- KME
def read_kme(b, full=False):
    m = Mem(b)
    h = m.f('4s10I3ff', 0)
    if h[0] != b'KME ' or h[1] != 0x200:
        raise ValueError('bad KME header')
    (_, ver, fvf, opts, nmat, omat, nv, ov, nf, oi, oa, cx, cy, cz, r) = h
    if fvf != 0x152:  # D3DFVF_MESHVERTEX = XYZ|NORMAL|DIFFUSE|TEX1
        raise ValueError('KME FVF must be D3DFVF_MESHVERTEX (0x152), got 0x%X' % fvf)
    d = {'format': 'KME', 'version': '0x%X' % ver, 'center': (cx, cy, cz), 'radius': r}
    d.update(mesh_body(m, fvf, opts, nmat, omat, nv, ov, nf, oi, oa, full))
    return d


# ---------------------------------------------------------------- KSM
def read_ksm(b, full=False):
    m = Mem(b)
    magic, ver, oac, cx, cy, cz, rad, nfr = m.f('4sII3ffI', 0)
    if magic != b'KSM ' or ver != 0x200:
        raise ValueError('bad KSM header')
    if nfr > 255:
        raise ValueError('more than MAX_FRAME_NUM(255) frames')
    frames = []
    for i in range(nfr):
        o = 32 + 84 * i
        on = m.u32(o)
        mat = m.f('16f', o + 4)
        brad, omc, sib, child = m.f('fIii', o + 68)
        fr = {'index': i, 'name': m.dupstr(on), 'matrix': mat, 'bounding_radius': brad,
              'sibling': sib, 'first_child': child}
        if omc:
            fr['mesh'] = read_ksm_container(m, omc, nfr, full)
        frames.append(fr)
    # tree validation exactly as LoadKSkinnedMesh: frame 0 unreferenced, others referenced once
    ref = [0] * nfr
    for fr in frames:
        for k in ('sibling', 'first_child'):
            if fr[k] >= nfr:
                raise ValueError('frame index out of range')
            if fr[k] >= 0:
                ref[fr[k]] += 1
    if nfr and (ref[0] != 0 or any(r != 1 for r in ref[1:])):
        raise ValueError('invalid frame tree')
    d = {'format': 'KSM', 'version': '0x%X' % ver, 'center': (cx, cy, cz), 'max_bounding_radius': rad,
         'num_frames': nfr, 'frames': frames}
    if oac:
        d['animation'] = read_kac(b[oac:], frames)
    d['collision'], d['attack'] = collision_data(frames)
    return d


def _wtoi(s):
    m = re.match(r'\s*([+-]?\d+)', s)
    return int(m.group(1)) if m else 0


def collision_data(frames, from_ksm=True):
    """XSkinMeshProxy::ComputeCollisionData/AddCollisionData (KTDXDeviceXSkinMesh.cpp
    L568-860).  KSM path calls it with bInValidRadius_=true: the stored frame
    radius is used as-is and a 0 radius drops the entry (no END-frame existence
    check).  COLLISION_GUARD with radius 0 falls back to D3DXFrameCalculateBounding
    Sphere -> reported as radius=None / needs_bsphere.  Frame order = frame index
    order (m_apFrameList).  Digits are read from the char after the prefix up to
    the first '_' (_wtoi); the GUARD parser starts one char late (index 16 for a
    15-char prefix) - reproduced.  Returns (collision_list, attack_list)."""
    col, att = [], []
    rules = (('COLLISION_LINE_START', 20, 20, 'LINE', col, 'COLLISION_LINE_END%d'),
             ('COLLISION_SPHERE', 16, 16, 'SPHERE', col, None),
             ('COLLISION_GUARD', 15, 16, 'GUARD', col, None),
             ('ATTACK_LINE_START', 17, 17, 'LINE', att, 'ATTACK_LINE_END%d'),
             ('ATTACK_SPHERE', 13, 13, 'SPHERE', att, None))
    for fr in frames:
        nm = fr['name'] or ''
        if not (nm.startswith('COLLISION') or nm.startswith('ATTACK')):
            continue
        for pre, plen, start, typ, lst, endfmt in rules:
            if nm[:plen] != pre:
                continue
            digits, name = nm[start:], ''
            k = digits.find('_')
            if k >= 0:
                digits, name = digits[:k], digits[k + 1:]
            num = _wtoi(digits)
            r = fr['bounding_radius']
            ent = {'type': typ, 'name': name, 'frame': nm, 'num': num, 'radius': r}
            if endfmt:
                ent['frame_line_end'] = endfmt % num
            if r == 0.0:
                if typ == 'GUARD' or not from_ksm:
                    ent['radius'] = None
                    ent['needs_bsphere'] = True
                else:
                    break           # dropped
            if typ == 'GUARD':
                lst.insert(0, ent)
            else:
                lst.append(ent)
            break
    return col, att


def read_ksm_container(m, o, nfr, full):
    (on, fvf, opts, nmat, omat, nv, ov, nf, oi, oa, nb, ob, npal, onext) = m.f('14I', o)
    if nmat == 0 or omat == 0 or nv == 0 or ov == 0 or nf == 0 or oi == 0 or oa == 0:
        raise ValueError('KSM container missing mandatory section')
    d = {'name': m.dupstr(on)}
    d.update(mesh_body(m, fvf, opts, nmat, omat, nv, ov, nf, oi, oa, full))
    bones = []
    for i in range(nb):
        bo = ob + 76 * i
        off = m.f('16f', bo)
        fidx, ninf, oinf = m.f('iII', bo + 64)
        if not 0 <= fidx < nfr:
            raise ValueError('bone frame index out of range')
        bone = {'frame': fidx, 'offset_matrix': off, 'num_influences': ninf}
        if ninf:
            verts = struct.unpack_from('<%dI' % ninf, m.b, oinf)
            wts = struct.unpack_from('<%df' % ninf, m.b, oinf + 4 * ninf)
            if full:
                bone['vertices'], bone['weights'] = list(verts), list(wts)
        bones.append(bone)
    d['num_bones'] = nb
    d['num_palette_entries'] = npal
    d['bones'] = bones
    if onext:
        d['next_container_offset_unused'] = onext
    return d


# ---------------------------------------------------------------- KAC
KEY_SX, KEY_SY, KEY_SZ, KEY_TX, KEY_TY, KEY_TZ, KEY_ROT, KEY_NOKEY = (1 << i for i in range(8))


def unpack_keys(nkeys, buf):
    """_UnpackKeys: KACKey[n]{f32 time,u8 type} then f32 stream; returns (S, T, R) key lists."""
    keys = [struct.unpack_from('<fB', buf, 5 * i) for i in range(nkeys)]
    data = buf[5 * nkeys:]
    if len(data) % 4:
        raise ValueError('invalid packed keys format')
    fl = struct.unpack('<%df' % (len(data) // 4), data)
    s, t, q = [1.0, 1.0, 1.0], [0.0, 0.0, 0.0], [0.0, 0.0, 0.0, 1.0]
    S, T, R, i = [], [], [], 0
    for tm, ty in keys:
        for bit, arr, k in ((KEY_SX, s, 0), (KEY_SY, s, 1), (KEY_SZ, s, 2), (KEY_TX, t, 0), (KEY_TY, t, 1), (KEY_TZ, t, 2)):
            if ty & bit:
                arr[k] = fl[i]
                i += 1
        if ty & KEY_ROT:
            q = list(fl[i:i + 4])  # D3DXQUATERNION x,y,z,w
            i += 4
        if not ty & KEY_NOKEY or ty & (KEY_SX | KEY_SY | KEY_SZ):
            S.append((tm, tuple(s)))
        if not ty & KEY_NOKEY or ty & (KEY_TX | KEY_TY | KEY_TZ):
            T.append((tm, tuple(t)))
        if not ty & KEY_NOKEY or ty & KEY_ROT:
            R.append((tm, tuple(q)))
    if i != len(fl):
        raise ValueError('invalid packed keys format (%d/%d floats used)' % (i, len(fl)))
    return S, T, R


def read_kac(b, frames=None, full=False):
    m = Mem(b)
    magic, ver, nsets = m.f('4sII', 0)
    if magic != b'KAC ' or ver > 0x100 or nsets == 0:
        raise ValueError('bad KAC header')
    offs = m.f('%dI' % nsets, 12)
    sets = []
    for o in offs:
        if not o:
            sets.append(None)  # writer stores 0 when a set failed to serialize; reader would fail on it
            continue
        on, typ, tps, play = m.f('IIdI', o)
        st = {'name': m.dupstr(on), 'type': {0: 'keyframed', 1: 'compressed'}.get(typ, typ),
              'ticks_per_second': tps, 'playback': {0: 'LOOP', 1: 'ONCE', 2: 'PINGPONG'}.get(play, play)}
        if typ == 0:
            nan = m.u32(o + 20)
            sizes = m.f('%dI' % nan, o + 24)
            ao = o + 24 + 4 * nan
            anims = []
            for sz in sizes:
                fidx, nk = m.f('iI', ao)
                S, T, R = unpack_keys(nk, b[ao + 8:ao + sz])
                a = {'frame': fidx, 'num_keys': nk, 'scale_keys': len(S), 'trans_keys': len(T), 'rot_keys': len(R)}
                if frames:
                    a['frame_name'] = frames[fidx]['name']
                if full:
                    a['S'], a['T'], a['R'] = S, T, R
                anims.append(a)
                ao += sz
            st['animations'] = anims
        elif typ == 1:
            st['compressed_size'] = m.u32(o + 20)  # opaque D3DXCreateCompressedAnimationSet buffer
        sets.append(st)
    return {'format': 'KAC', 'version': '0x%X' % ver, 'sets': sets}


# ---------------------------------------------------------------- XET / TET
def read_xet(b):
    m = Mem(b)
    magic, ver, nct, nad, nev, s1o, s1op, s2o, s2op = m.f('4s8I', 0)
    if magic != b'XET ' or ver != 0x100:
        raise ValueError('bad XET header')
    o = 36
    ct = []
    for _ in range(nct):
        a, c = m.f('II', o)
        ct.append({'org': m.wstr16(a), 'change': m.wstr16(c)})
        o += 8
    ads = []
    for _ in range(nad):
        a, tt, mx, n, idx = m.f('IffHH', o)
        ads.append({'name': m.wstr16(a), 'transition_time': tt, 'ani_max_time': mx, 'num_events': n, 'first_event': idx})
        o += 16
    evs = []
    for _ in range(nev):
        a, c, st, en = m.f('IIff', o)
        evs.append({'org': m.wstr16(a), 'change': m.wstr16(c), 'start': st, 'end': en})
        o += 16
    for ad in ads:
        ad['events'] = evs[ad['first_event']:ad['first_event'] + ad['num_events']]
    d = {'format': 'XET', 'change_textures': ct, 'ani_data': ads}
    if s1o:
        d['multi_stage1'] = {'blend': m.wstr16(s1o), 'color_op': s1op}
    if s2o:
        d['multi_stage2'] = {'blend': m.wstr16(s2o), 'color_op': s2op}
    return d


def read_tet(b):
    m = Mem(b)
    magic, ver, n = m.f('4sII', 0)
    if magic != b'TET ' or ver != 0x100:
        raise ValueError('bad TET header')
    keys = [m.wstr16(o) for o in m.f('%dI' % n, 12)]
    base = 12 + 4 * n
    uvs = {}
    for i, k in enumerate(keys):
        v = m.f('10f', base + 40 * i)
        uvs[k] = {'leftTop': v[0:2], 'rightBottom': v[2:4], 'leftBottom': v[4:6], 'rightTop': v[6:8], 'rectSize': v[8:10]}
    return {'format': 'TET', 'num': n, 'uv': uvs}


def read_any(b, full=False):
    t = b[:4]
    if t == b'KME ':
        return read_kme(b, full)
    if t == b'KSM ':
        return read_ksm(b, full)
    if t == b'KAC ':
        return read_kac(b, None, full)
    if t == b'XET ':
        return read_xet(b)
    if t == b'TET ':
        return read_tet(b)
    raise ValueError('unknown magic %r' % t)


# ---------------------------------------------------------------- CLI
def summary(d):
    f = d['format']
    out = ['%s %s' % (f, d.get('version', ''))]
    if f == 'KME':
        out.append('  fvf=%s vs=%d nv=%d nf=%d mats=%s radius=%.2f' % (d['fvf_desc'], d['vertex_size'], d['num_vertices'],
                   d['num_faces'], [mm['texture'] for mm in d['materials']], d['radius']))
    elif f == 'KSM':
        out.append('  frames=%d radius=%.2f' % (d['num_frames'], d['max_bounding_radius']))

        def walk(i, dep):
            fr = d['frames'][i]
            line = '  ' * (dep + 1) + '[%d] %s' % (i, fr['name'])
            if fr['bounding_radius']:
                line += ' r=%.2f' % fr['bounding_radius']
            if 'mesh' in fr:
                mm = fr['mesh']
                line += '  MESH %s nv=%d nf=%d bones=%d pal=%d tex=%s' % (mm['fvf_desc'], mm['num_vertices'], mm['num_faces'],
                                                                        mm['num_bones'], mm['num_palette_entries'],
                                                                        [x['texture'] for x in mm['materials']])
            out.append(line)
            if fr['first_child'] >= 0:
                walk(fr['first_child'], dep + 1)
            if fr['sibling'] >= 0:
                walk(fr['sibling'], dep)
        if d['num_frames']:
            walk(0, 0)
        for key in ('collision', 'attack'):
            for c in d.get(key, []):
                out.append('  %s %-6s #%d %-12s r=%s frame=%s%s' % (key.upper(), c['type'], c['num'], c['name'],
                           'bsphere' if c['radius'] is None else '%.2f' % c['radius'], c['frame'],
                           (' end=' + c['frame_line_end']) if 'frame_line_end' in c else ''))
        if 'animation' in d:
            for s in d['animation']['sets']:
                if s is None:
                    out.append('  ANIM <null>')
                    continue
                out.append('  ANIM %-28s %s tps=%g %s anims=%s' % (s['name'], s['type'], s['ticks_per_second'], s['playback'],
                                                                  len(s.get('animations', []))))
    else:
        out.append(json.dumps(d, ensure_ascii=False, indent=1))
    return '\n'.join(out)


def stats(paths):
    import collections
    import kom
    import kom_pack
    c = collections.Counter()
    seen = set()
    for p in paths:
        _, files = kom.read_kom(p)
        for at, raw in files:
            ext = os.path.splitext(at['Name'])[1].lower()
            if ext not in ('.x', '.y', '.xet', '.tet'):
                continue
            key = (at['Name'].lower(), at.get('Checksum'), at.get('Size'))
            if key in seen:
                continue
            seen.add(key)
            b = kom_pack.decode_member(at, raw)
            mg = b[:4]
            tag = mg.decode('latin1').strip() if mg in (b'KME ', b'KSM ', b'XET ', b'TET ') else b[8:12].decode('latin1').strip() if b[:4] == b'xof ' else 'other'
            c[('fmt', ext, tag)] += 1
            if mg in (b'KME ', b'KSM ', b'XET ', b'TET '):
                try:
                    d = read_any(b)
                except Exception as e:  # noqa
                    c[('error', ext, tag)] += 1
                    print('ERR', at['Name'], e, file=sys.stderr)
                    continue
                if mg == b'KME ':
                    c[('fvf', 'KME', d['fvf_desc'])] += 1
                if mg == b'KSM ':
                    for fr in d['frames']:
                        if 'mesh' in fr:
                            c[('fvf', 'KSM', fr['mesh']['fvf_desc'])] += 1
                            c[('bones>0', 'KSM', fr['mesh']['num_bones'] > 0)] += 1
                    if 'animation' in d:
                        for s in d['animation']['sets']:
                            c[('kac_set', 'KSM', s['type'] if s else None)] += 1
                    c[('has_anim', 'KSM', 'animation' in d)] += 1
                if mg == b'XET ':
                    c[('xet', 'change', bool(d['change_textures']))] += 1
                    c[('xet', 'ani', bool(d['ani_data']))] += 1
                    c[('xet', 'multi', 'multi_stage1' in d or 'multi_stage2' in d)] += 1
    for k, v in sorted(c.items(), key=lambda kv: tuple(str(x) for x in kv[0])):
        print('\t'.join(str(x) for x in k) + '\t%d' % v)


def selftest():
    # XET: one change texture, hand-built like PostProcess
    def ws(s):
        e = s.encode('utf-16le')
        return struct.pack('<H', len(s)) + e + b'\0\0'
    hdr_len = 36 + 8
    a = ws('ORG.TGA')
    c = ws('NEW.TGA')
    xet = struct.pack('<4s8I', b'XET ', 0x100, 1, 0, 0, 0, 0, 0, 0) + struct.pack('<II', hdr_len, hdr_len + len(a)) + a + c
    d = read_xet(xet)
    assert d['change_textures'] == [{'org': 'ORG.TGA', 'change': 'NEW.TGA'}], d
    # TET
    k = ws('KEY')
    tet = struct.pack('<4sII', b'TET ', 0x100, 1) + struct.pack('<I', 12 + 4 + 40) + struct.pack('<10f', *range(10)) + k
    d = read_tet(tet)
    assert d['uv']['KEY']['rectSize'] == (8.0, 9.0)
    # KAC keys: key0 all, key1 only rot w/ NOKEY
    buf = struct.pack('<fBfB', 0.0, 0x7F, 1.0, 0xC0) + struct.pack('<10f', 1, 1, 1, 0, 0, 0, 0, 0, 0, 1) + struct.pack('<4f', 0, 0, 1, 0)
    S, T, R = unpack_keys(2, buf)
    assert len(S) == 1 and len(T) == 1 and len(R) == 2 and R[1][1] == (0.0, 0.0, 1.0, 0.0)
    assert fvf_size(0x152) == 36 and fvf_size(0x1116) == 36
    print('selftest OK')


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 1
    if argv[1] == 'selftest':
        selftest()
        return 0
    if argv[1] == 'stats':
        stats(argv[2:])
        return 0
    full = '--full' in argv
    path = [a for a in argv[2:] if not a.startswith('--')][0]
    b = open(path, 'rb').read()
    d = read_any(b, full)
    if argv[1] == 'json':
        print(json.dumps(d, ensure_ascii=False))
    else:
        print(summary(d))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
