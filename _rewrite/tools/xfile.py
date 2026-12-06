#!/usr/bin/env python3
"""DirectX .X file reader (binary / MSZIP-compressed "bzip") used for HK .x / .y assets.

Usage:
  xfile.py tree <file>            object tree (template name, object name, sizes)
  xfile.py templates <file>       template definitions (with GUIDs)
  xfile.py json <file>            full decode to JSON (data members by template)
  xfile.py stats <dir|kom...>     template usage statistics

Format (docs/12_client_assets.md §2):
  "xof 0303" + fmt("bin "/"bzip"/"txt "/"tzip") + float size ("0032"/"0064")
  bzip: u32 total size (incl. 16-byte header) then blocks
        { u16 rawSize, u16 compSize(incl. 'CK'), 'CK', raw deflate } ;
        each block's dictionary = previous block's output (MSZIP).
  bin token stream: see TOKENS below (little-endian).
"""
import json
import os
import struct
import sys
import uuid
import zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TOK_NAME, TOK_STRING, TOK_INTEGER, TOK_GUID, TOK_INTEGER_LIST, TOK_FLOAT_LIST = 1, 2, 3, 5, 6, 7
TOK_OBRACE, TOK_CBRACE, TOK_OPAREN, TOK_CPAREN, TOK_OBRACKET, TOK_CBRACKET = 10, 11, 12, 13, 14, 15
TOK_OANGLE, TOK_CANGLE, TOK_DOT, TOK_COMMA, TOK_SEMICOLON, TOK_TEMPLATE = 16, 17, 18, 19, 20, 31
PRIM = {40: 'WORD', 41: 'DWORD', 42: 'FLOAT', 43: 'DOUBLE', 44: 'CHAR', 45: 'UCHAR', 46: 'SWORD',
        47: 'SDWORD', 48: 'VOID', 49: 'STRING', 50: 'UNICODE', 51: 'CSTRING'}
TOK_ARRAY = 52
PRIM_NAMES = set(PRIM.values()) | {'BYTE', 'LPSTR', 'ULONGLONG', 'BINARY', 'BINARY_RESOURCE'}

# Standard D3D/D3DX templates (subset that HK files rely on without declaring)
STD_TEMPLATES_TEXT = """
template Vector { FLOAT x; FLOAT y; FLOAT z; }
template Coords2d { FLOAT u; FLOAT v; }
template Matrix4x4 { array FLOAT matrix[16]; }
template ColorRGBA { FLOAT red; FLOAT green; FLOAT blue; FLOAT alpha; }
template ColorRGB { FLOAT red; FLOAT green; FLOAT blue; }
template IndexedColor { DWORD index; ColorRGBA indexColor; }
template MeshFace { DWORD nFaceVertexIndices; array DWORD faceVertexIndices[nFaceVertexIndices]; }
template Mesh { DWORD nVertices; array Vector vertices[nVertices]; DWORD nFaces; array MeshFace faces[nFaces]; [...] }
template MeshNormals { DWORD nNormals; array Vector normals[nNormals]; DWORD nFaceNormals; array MeshFace faceNormals[nFaceNormals]; }
template MeshTextureCoords { DWORD nTextureCoords; array Coords2d textureCoords[nTextureCoords]; }
template MeshVertexColors { DWORD nVertexColors; array IndexedColor vertexColors[nVertexColors]; }
template MeshMaterialList { DWORD nMaterials; DWORD nFaceIndexes; array DWORD faceIndexes[nFaceIndexes]; [Material] }
template Material { ColorRGBA faceColor; FLOAT power; ColorRGB specularColor; ColorRGB emissiveColor; [...] }
template TextureFilename { STRING filename; }
template Frame { [...] }
template FrameTransformMatrix { Matrix4x4 frameMatrix; }
template FloatKeys { DWORD nValues; array FLOAT values[nValues]; }
template TimedFloatKeys { DWORD time; FloatKeys tfkeys; }
template AnimationKey { DWORD keyType; DWORD nKeys; array TimedFloatKeys keys[nKeys]; }
template AnimationOptions { DWORD openclosed; DWORD positionquality; }
template Animation { [...] }
template AnimationSet { [Animation] }
template AnimTicksPerSecond { DWORD AnimTicksPerSecond; }
template XSkinMeshHeader { WORD nMaxSkinWeightsPerVertex; WORD nMaxSkinWeightsPerFace; WORD nBones; }
template SkinWeights { STRING transformNodeName; DWORD nWeights; array DWORD vertexIndices[nWeights]; array FLOAT weights[nWeights]; Matrix4x4 matrixOffset; }
template VertexDuplicationIndices { DWORD nIndices; DWORD nOriginalVertices; array DWORD indices[nIndices]; }
template FVFData { DWORD dwFVF; DWORD nDWords; array DWORD data[nDWords]; }
template DeclData { DWORD nElements; array VertexElement Elements[nElements]; DWORD nDWords; array DWORD data[nDWords]; }
template VertexElement { DWORD Type; DWORD Method; DWORD Usage; DWORD UsageIndex; }
template Header { WORD major; WORD minor; DWORD flags; }
"""


def unzip(b: bytes) -> bytes:
    """Return the file as an uncompressed 'bin ' X file."""
    if b[8:12] == b'bin ' or b[8:12] == b'txt ':
        return b
    if b[8:12] not in (b'bzip', b'tzip'):
        raise ValueError('not an X file: %r' % b[:16])
    off, out, prev = 20, bytearray(), b''
    while off < len(b):
        usz, csz = struct.unpack_from('<HH', b, off)
        off += 4
        if b[off:off + 2] != b'CK':
            raise ValueError('bad MSZIP block at %d' % off)
        blk = b[off + 2:off + csz]
        try:
            d = zlib.decompressobj(-15, zdict=prev) if prev else zlib.decompressobj(-15)
            chunk = d.decompress(blk) + d.flush()
        except zlib.error:
            chunk = b''
        if len(chunk) != usz:
            # D3DX quirk: stored (BTYPE=00) deflate blocks have LEN but no NLEN (docs/12 §2.2)
            from mszip_inflate import inflate
            chunk = inflate(blk, prev, nlen=False, limit=usz)
        off += csz
        if len(chunk) != usz:
            raise ValueError('MSZIP size mismatch')
        out += chunk
        prev = chunk
    fmt = b'bin ' if b[8:12] == b'bzip' else b'txt '
    return b[:8] + fmt + b[12:16] + bytes(out)


class Tokens:
    """Binary token stream; list tokens are expanded lazily."""

    def __init__(self, data: bytes, float_size: int):
        self.d, self.p, self.fs = data, 16, float_size
        self.pending, self.pi = [], 0  # expanded list values: ('int', v) / ('float', v)

    def eof(self):
        return self.pi >= len(self.pending) and self.p + 2 > len(self.d)

    def next(self):
        if self.pi < len(self.pending):
            self.pi += 1
            return self.pending[self.pi - 1]
        (t,) = struct.unpack_from('<H', self.d, self.p)
        self.p += 2
        if t == TOK_NAME:
            (n,) = struct.unpack_from('<I', self.d, self.p)
            s = self.d[self.p + 4:self.p + 4 + n]
            self.p += 4 + n
            return ('name', s.decode('cp949', 'replace'))
        if t == TOK_STRING:
            (n,) = struct.unpack_from('<I', self.d, self.p)
            s = self.d[self.p + 4:self.p + 4 + n]
            self.p += 4 + n
            (term,) = struct.unpack_from('<H', self.d, self.p)
            self.p += 2
            return ('string', s.decode('cp949', 'replace'))
        if t == TOK_INTEGER:
            (v,) = struct.unpack_from('<I', self.d, self.p)
            self.p += 4
            return ('int', v)
        if t == TOK_GUID:
            g = uuid.UUID(bytes_le=self.d[self.p:self.p + 16])
            self.p += 16
            return ('guid', str(g).upper())
        if t == TOK_INTEGER_LIST:
            (n,) = struct.unpack_from('<I', self.d, self.p)
            vals = struct.unpack_from('<%dI' % n, self.d, self.p + 4)
            self.p += 4 + 4 * n
            self.pending, self.pi = [('int', v) for v in vals], 0
            return self.next()
        if t == TOK_FLOAT_LIST:
            (n,) = struct.unpack_from('<I', self.d, self.p)
            f = 'f' if self.fs == 32 else 'd'
            vals = struct.unpack_from('<%d%s' % (n, f), self.d, self.p + 4)
            self.p += 4 + (self.fs // 8) * n
            self.pending, self.pi = [('float', v) for v in vals], 0
            return self.next()
        if t in PRIM:
            return ('prim', PRIM[t])
        return ('tok', t)

    def peek(self):
        save = (self.p, self.pending, self.pi)
        v = self.next()
        self.p, self.pending, self.pi = save
        return v


class TextTokens:
    """Text X lexer producing the same token tuples as Tokens."""
    PUNCT = {'{': TOK_OBRACE, '}': TOK_CBRACE, '(': TOK_OPAREN, ')': TOK_CPAREN, '[': TOK_OBRACKET,
             ']': TOK_CBRACKET, '<': TOK_OANGLE, '>': TOK_CANGLE, '.': TOK_DOT, ',': TOK_COMMA, ';': TOK_SEMICOLON}

    def __init__(self, data: bytes):
        import re
        text = data[16:].decode('cp949', 'replace')
        text = re.sub(r'(//|#)[^\n]*', '', text)
        rx = re.compile(r'\s*(?:(?P<guid><[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27}>)|(?P<str>"[^"]*")'
                        r'|(?P<num>[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?)'
                        r'|(?P<name>[A-Za-z_][A-Za-z0-9_\-]*)|(?P<p>[{}()\[\]<>.,;]))')
        toks, pos = [], 0
        while True:
            m = rx.match(text, pos)
            if not m or m.end() == pos:
                if text[pos:].strip():
                    raise ValueError('text X lex error at %r' % text[pos:pos + 30])
                break
            pos = m.end()
            if m.group('guid'):
                toks.append(('guid', m.group('guid')[1:-1].upper()))
            elif m.group('str'):
                toks.append(('string', m.group('str')[1:-1]))
            elif m.group('num'):
                n = m.group('num')
                toks.append(('float', float(n)) if any(c in n for c in '.eE') else ('int', int(n)))
            elif m.group('name'):
                w = m.group('name')
                if w == 'template':
                    toks.append(('tok', TOK_TEMPLATE))
                elif w == 'array':
                    toks.append(('tok', TOK_ARRAY))
                elif w in PRIM.values() or w in ('BYTE', 'LPSTR'):
                    toks.append(('prim', w))
                else:
                    toks.append(('name', w))
            else:
                toks.append(('tok', self.PUNCT[m.group('p')]))
        self.toks, self.i, self.p = toks, 0, 0

    def eof(self):
        return self.i >= len(self.toks)

    def next(self):
        t = self.toks[self.i]
        self.i += 1
        self.p = self.i
        return t

    def peek(self):
        return self.toks[self.i]


class Template:
    def __init__(self, name, guid, members, restriction):
        self.name, self.guid, self.members, self.restriction = name, guid, members, restriction


def parse_template_text(text):
    """Minimal parser for the STD_TEMPLATES_TEXT notation."""
    import re
    out = {}
    for m in re.finditer(r'template (\w+) \{(.*?)\}\s*$', text, re.M):
        name, body = m.group(1), m.group(2)
        members, restriction = [], None
        for part in [p.strip() for p in body.split(';') if p.strip()]:
            if part.startswith('['):
                restriction = part.strip('[]')
                continue
            if part.endswith(']') and part.startswith('[') is False and '[' in part and part.split()[0] != 'array':
                part = part
            toks = part.split()
            if toks[0] == 'array':
                typ = toks[1]
                nm, dims = toks[2].split('[', 1)
                dims = [x.strip(']') for x in ('[' + dims).split('[') if x]
                members.append((typ, nm, dims))
            else:
                members.append((toks[0], toks[1], None))
        out[name] = Template(name, None, members, restriction)
    return out


STD = parse_template_text(STD_TEMPLATES_TEXT)


class XFile:
    def __init__(self, raw: bytes):
        data = unzip(raw)
        self.float_size = int(data[12:16])
        self.text = data[8:12] == b'txt '
        self.t = TextTokens(data) if self.text else Tokens(data, self.float_size)
        self.templates = dict(STD)
        self.declared = []
        self.objects = []
        while not self.t.eof():
            tok = self.t.next()
            if tok == ('tok', TOK_TEMPLATE):
                self._template()
            elif tok[0] == 'name':
                self.objects.append(self._object(tok[1]))
            else:
                raise ValueError('unexpected top-level token %r at %d' % (tok, self.t.p))

    # template NAME { <GUID> members [restriction] }
    def _template(self):
        name = self.t.next()[1]
        assert self.t.next() == ('tok', TOK_OBRACE)
        tok = self.t.next()
        if tok == ('tok', TOK_OANGLE):  # text-style <GUID>
            tok = self.t.next()
        guid = tok[1]
        if self.t.peek() == ('tok', TOK_CANGLE):
            self.t.next()
        members, restriction = [], None
        while True:
            tok = self.t.next()
            if tok == ('tok', TOK_CBRACE):
                break
            if tok == ('tok', TOK_OBRACKET):
                parts = []
                while True:
                    x = self.t.next()
                    if x == ('tok', TOK_CBRACKET):
                        break
                    if x[0] == 'name':
                        parts.append(x[1])
                    elif x == ('tok', TOK_DOT):
                        parts.append('.')
                restriction = ''.join(p if p == '.' else p + ',' for p in parts).rstrip(',').replace('...', '...')
                if not parts or set(parts) == {'.'}:
                    restriction = '...'
                continue
            if tok == ('tok', TOK_ARRAY):
                typ = self.t.next()
                typ = typ[1]
                nm = self.t.next()[1]
                dims = []
                while self.t.peek() == ('tok', TOK_OBRACKET):
                    self.t.next()
                    d = self.t.next()
                    dims.append(str(d[1]))
                    assert self.t.next() == ('tok', TOK_CBRACKET)
                assert self.t.next() == ('tok', TOK_SEMICOLON)
                members.append((typ, nm, dims))
                continue
            if tok[0] in ('prim', 'name'):
                typ = tok[1]
                nxt = self.t.next()
                nm = nxt[1] if nxt[0] == 'name' else ''
                if nxt[0] == 'name':
                    assert self.t.next() == ('tok', TOK_SEMICOLON)
                members.append((typ, nm, None))
                continue
            raise ValueError('bad template token %r' % (tok,))
        tpl = Template(name, guid, members, restriction)
        self.templates[name] = tpl
        self.declared.append(tpl)

    # NAME [objname] { [<guid>] data... children... }
    def _object(self, tname):
        objname = None
        tok = self.t.next()
        if tok[0] == 'name':
            objname = tok[1]
            tok = self.t.next()
        assert tok == ('tok', TOK_OBRACE), (tname, tok, self.t.p)
        if self.t.peek()[0] == 'guid':
            self.t.next()
        node = {'template': tname, 'name': objname, 'data': None, 'children': []}
        tpl = self.templates.get(tname)
        if tpl is not None:
            node['data'] = self._members(tpl)
        while True:
            tok = self.t.next()
            if tok == ('tok', TOK_CBRACE):
                break
            if tok == ('tok', TOK_OBRACE):  # reference { name }
                ref = self.t.next()
                while self.t.next() != ('tok', TOK_CBRACE):
                    pass
                node['children'].append({'ref': ref[1]})
                continue
            if tok[0] == 'name':
                node['children'].append(self._object(tok[1]))
                continue
            if tok[0] in ('tok',) and tok[1] in (TOK_SEMICOLON, TOK_COMMA):
                continue
            raise ValueError('unexpected token in %s: %r at %d' % (tname, tok, self.t.p))
        return node

    def _skipsep(self):
        while not self.t.eof() and self.t.peek() in (('tok', TOK_SEMICOLON), ('tok', TOK_COMMA)):
            self.t.next()

    def _value(self, typ):
        if typ in PRIM_NAMES:
            self._skipsep()
        if typ in ('FLOAT', 'DOUBLE'):
            k, v = self.t.next()
            return v if k == 'float' else float(v)
        if typ in ('WORD', 'DWORD', 'SWORD', 'SDWORD', 'CHAR', 'UCHAR', 'BYTE'):
            k, v = self.t.next()
            if typ in ('SDWORD',) and v >= 2 ** 31:
                v -= 2 ** 32
            return v
        if typ in ('STRING', 'CSTRING', 'UNICODE', 'LPSTR'):
            k, v = self.t.next()
            return v
        tpl = self.templates[typ]
        return self._members(tpl)

    def _members(self, tpl):
        out = {}
        for typ, nm, dims in tpl.members:
            if dims is None:
                out[nm] = self._value(typ)
            else:
                n = 1
                for d in dims:
                    n *= int(d) if d.isdigit() else int(out[d])
                out[nm] = [self._value(typ) for _ in range(n)]
        return out


def tree(node, depth=0, out=None):
    out = out if out is not None else []
    if 'ref' in node:
        out.append('  ' * depth + '{%s}' % node['ref'])
        return out
    info = ''
    d = node['data'] or {}
    for k, v in d.items():
        if isinstance(v, list):
            info += ' %s[%d]' % (k, len(v))
        elif not isinstance(v, dict) and len(info) < 80:
            info += ' %s=%r' % (k, v)
    out.append('  ' * depth + '%s %s%s' % (node['template'], node['name'] or '', info))
    for c in node['children']:
        tree(c, depth + 1, out)
    return out


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 1
    cmd = argv[1]
    if cmd == 'stats':
        import collections
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        cnt, tdefs, err, seen = collections.Counter(), {}, 0, set()

        def walk(n, ext):
            if 'ref' in n:
                return
            cnt[(ext, n['template'])] += 1
            if n['template'] == 'AnimationKey':
                cnt[(ext, 'AnimationKey.keyType=%s' % n['data'].get('keyType'))] += 1
            elif n['template'] == 'AnimTicksPerSecond':
                cnt[(ext, 'AnimTicksPerSecond=%s' % n['data'].get('AnimTicksPerSecond'))] += 1
            for c in n['children']:
                walk(c, ext)

        def handle(name, b):
            nonlocal err
            ext = os.path.splitext(name)[1].lower()
            cnt[(ext, '#files')] += 1
            if b[:4] in (b'KSM ', b'KME '):
                cnt[(ext, '<%s>' % b[:3].decode())] += 1
                return
            try:
                x = XFile(b)
            except Exception as e:  # noqa
                err += 1
                print('ERR', name, e, file=sys.stderr)
                return
            for t in x.declared:
                tdefs.setdefault(t.name, t)
            for o in x.objects:
                walk(o, ext)
        for a in argv[2:]:
            if a.endswith('.kom'):
                import kom
                import kom_pack
                _, files = kom.read_kom(a)
                for at, raw in files:
                    key = (at['Name'].lower(), at.get('Checksum'), at.get('Size'))
                    if key in seen:  # identical member in several KOM sets
                        continue
                    seen.add(key)
                    if os.path.splitext(at['Name'])[1].lower() in ('.x', '.y'):
                        handle(at['Name'], kom_pack.decode_member(at, raw))
            elif os.path.isdir(a):
                for f in sorted(os.listdir(a)):
                    handle(f, open(os.path.join(a, f), 'rb').read())
        for (ext, t), n in sorted(cnt.items()):
            print('%s\t%s\t%d' % (ext, t, n))
        print('errors\t%d' % err)
        return 0
    x = XFile(open(argv[2], 'rb').read())
    if cmd == 'tree':
        for o in x.objects:
            print('\n'.join(tree(o)))
    elif cmd == 'templates':
        for t in x.declared:
            print('template %s <%s> %s%s' % (t.name, t.guid, t.members, ' [%s]' % t.restriction if t.restriction else ''))
    elif cmd == 'json':
        print(json.dumps({'templates': [t.name for t in x.declared], 'objects': x.objects}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
