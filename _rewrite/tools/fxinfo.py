#!/usr/bin/env python3
"""fxinfo.py - summarise the D3DX9 effect files (.fx) shipped in the HK client
(data041.kom: XRenderer.fx, RenderState.fx, XPostEffect.fx, GCSkin.fx).

The .fx members are plain-text HLSL (cp949 comments, CRLF), compiled by the
client at runtime with D3DXCreateEffect.  A rewritten client (WebGPU/WGSL) has
to port every technique; this tool extracts the porting-relevant structure:

  * global parameters (type, name, semantic, initialiser, array size)
  * `VertexShader name[N] = { compile vs_x_y Fn(args), ... }` shader tables
  * technique -> pass -> ordered state assignments (+ VS/PS expressions)

Usage
  fxinfo.py json <file.fx>           full structure as JSON
  fxinfo.py md   <file.fx>           markdown tables (technique/pass/state)
  fxinfo.py selftest

Doc: _rewrite/docs/12_client_assets.md section 10.
"""
import json
import re
import sys


def _clean(src):
    if isinstance(src, bytes):
        src = src.decode('cp949', 'replace')
    src = src.replace('\r', '')
    src = re.sub(r'/\*.*?\*/', ' ', src, flags=re.S)
    src = re.sub(r'//[^\n]*', '', src)
    return src


def _block(src, i):
    """src[i] == '{' -> index just past the matching '}'"""
    depth = 0
    for j in range(i, len(src)):
        c = src[j]
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return j + 1
    raise ValueError('unbalanced braces at %d' % i)


_GLOBAL = re.compile(
    r'^(?P<type>(?:static\s+|uniform\s+|shared\s+)*'
    r'(?:float[1-4]?(?:x[1-4])?|int[1-4]?|bool|half[1-4]?|matrix|texture\w*|sampler\w*))\s+'
    r'(?P<name>\w+)\s*(?:\[\s*(?P<arr>[\w ]+)\s*\])?\s*'
    r'(?::\s*(?P<sem>\w+))?\s*(?P<init>=[^;{]*|)\s*(?P<body>\{|;)', re.M)
_SHADER_TABLE = re.compile(
    r'(?P<kind>VertexShader|PixelShader)\s+(?P<name>\w+)\s*\[\s*(?P<n>\d+)\s*\]\s*=\s*\{(?P<body>[^}]*)\}', re.S)
_COMPILE = re.compile(r'compile\s+(\w+)\s+(\w+)\s*\(([^)]*)\)')
_TECH = re.compile(r'\btechnique\s+(\w+)\s*\{')
_PASS = re.compile(r'\bpass\s+(\w+)\s*\{')
_DEFINE = re.compile(r'^\s*#define\s+(\w+)\s+(.*)$', re.M)


def parse(src):
    src = _clean(src)
    out = {'defines': {}, 'globals': [], 'shader_tables': [], 'techniques': []}
    for m in _DEFINE.finditer(src):
        out['defines'][m.group(1)] = m.group(2).strip()

    # strip technique/function bodies before scanning globals
    top = []
    i = 0
    while i < len(src):
        j = src.find('{', i)
        if j < 0:
            top.append(src[i:])
            break
        top.append(src[i:j + 1])
        k = _block(src, j)
        top.append('}')
        i = k
    topsrc = ''.join(top)
    for m in _GLOBAL.finditer(topsrc):
        init = m.group('init')
        if m.group('body') == '{' and not init:
            continue        # function / struct with a scalar-ish return type
        rec = {'type': ' '.join(m.group('type').split()), 'name': m.group('name')}
        if m.group('arr'):
            rec['array'] = m.group('arr').strip()
        if m.group('sem'):
            rec['semantic'] = m.group('sem')
        if init:
            rec['init'] = ' '.join(init[1:].split())
        out['globals'].append(rec)

    for m in _SHADER_TABLE.finditer(src):
        ent = [{'profile': p, 'fn': f, 'args': a.strip()}
               for p, f, a in _COMPILE.findall(m.group('body'))]
        out['shader_tables'].append({'kind': m.group('kind'), 'name': m.group('name'),
                                     'size': int(m.group('n')), 'entries': ent})

    for tm in _TECH.finditer(src):
        tb = tm.end() - 1
        te = _block(src, tb)
        body = src[tb + 1:te - 1]
        tech = {'name': tm.group(1), 'passes': []}
        for pm in _PASS.finditer(body):
            pb = pm.end() - 1
            pe = _block(body, pb)
            states = []
            for stmt in body[pb + 1:pe - 1].split(';'):
                stmt = ' '.join(stmt.split())
                if not stmt or '=' not in stmt:
                    continue
                k, v = stmt.split('=', 1)
                states.append([k.strip(), v.strip()])
            tech['passes'].append({'name': pm.group(1), 'states': states})
        out['techniques'].append(tech)
    return out


def to_md(info):
    lines = []
    if info['globals']:
        lines.append('| type | name | array | semantic | init |')
        lines.append('|---|---|---|---|---|')
        for g in info['globals']:
            lines.append('| %s | `%s` | %s | %s | %s |' % (
                g['type'], g['name'], g.get('array', ''), g.get('semantic', ''),
                g.get('init', '').replace('|', '\\|')))
        lines.append('')
    for t in info['shader_tables']:
        lines.append('`%s %s[%d]` = %s' % (t['kind'], t['name'], t['size'], ', '.join(
            '%s(%s)' % (e['fn'], e['args']) for e in t['entries'])))
    if info['shader_tables']:
        lines.append('')
    lines.append('| technique | pass | states |')
    lines.append('|---|---|---|')
    for t in info['techniques']:
        for p in t['passes']:
            st = '; '.join('%s=%s' % (k, v) for k, v in p['states'])
            lines.append('| %s | %s | %s |' % (t['name'], p['name'], st.replace('|', '\\|')))
    return '\n'.join(lines)


_SAMPLE = b"""
#define MATRIX_PALETTE_SIZE_DEFAULT 20
float4x4 g_amWorldPalette[ MATRIX_PALETTE_SIZE_DEFAULT ];
int g_iShaderIndex = 0;  // comment
float4x4 g_mViewProj : VIEWPROJECTION;
bool g_bFog = false;
float VS_Fog( const float4 wPos ) { return 1; }
VertexShader vsA[ 2 ] = { compile vs_1_1 A(), compile vs_1_1 B( 1 ) };
technique T
{
    pass p0 { ColorOp[0] = Modulate; /* x */ VertexShader = ( vsA[ g_iShaderIndex ] ); }
    pass p1 { CullMode = CW; }
}
"""


def selftest():
    r = parse(_SAMPLE)
    names = [g['name'] for g in r['globals']]
    assert names == ['g_amWorldPalette', 'g_iShaderIndex', 'g_mViewProj', 'g_bFog'], names
    assert r['globals'][0]['array'] == 'MATRIX_PALETTE_SIZE_DEFAULT'
    assert r['globals'][2]['semantic'] == 'VIEWPROJECTION'
    assert r['shader_tables'][0]['entries'][1] == {'profile': 'vs_1_1', 'fn': 'B', 'args': '1'}
    t = r['techniques'][0]
    assert [p['name'] for p in t['passes']] == ['p0', 'p1']
    assert t['passes'][0]['states'] == [['ColorOp[0]', 'Modulate'],
                                        ['VertexShader', '( vsA[ g_iShaderIndex ] )']]
    assert r['defines']['MATRIX_PALETTE_SIZE_DEFAULT'] == '20'
    print('selftest OK')


def main(argv):
    if len(argv) < 2 or argv[1] not in ('json', 'md', 'selftest'):
        print(__doc__)
        return 2
    if argv[1] == 'selftest':
        selftest()
        return 0
    info = parse(open(argv[2], 'rb').read())
    if argv[1] == 'json':
        json.dump(info, sys.stdout, ensure_ascii=False, indent=1)
        print()
    else:
        print(to_md(info))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
