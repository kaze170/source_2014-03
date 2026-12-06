#!/usr/bin/env python3
"""gen_ts_proto.py — generate the TS wire schema for the rewrite server/client.

Inputs : data/packet_schema_hk.json (structs / typedefs, PUT order = `order`)
         data/event_usage.json      (event id, section, payload type)
Outputs: server/src/proto/gen/schema.ts  — runtime type descriptors (interpreted by proto/codec.ts)
         server/src/proto/gen/types.ts   — TS interfaces for every emitted struct
         server/src/proto/gen/events.ts  — event id <-> name, payload descriptor per event

Only structs reachable from SYS/CLI events (client <-> server traffic) are emitted;
the rewrite runs as a single process, so server<->server packets are not needed.

Descriptor mini-language (see codec.ts):
  primitives: 'bool' 'i8' 'u8' 'i16' 'u16' 'i32' 'u32' 'i64' 'f32' 'f64' 'str' 'wstr'
  ['v', T]        vector / list / deque           (u32 count + items)
  ['s', T]        set / multiset                  (sorted on encode)
  ['m', K, V]     map / multimap                  (sorted by key on encode)
  ['p', A, B]     pair
  ['a', T, n]     fixed C array (no count on the wire)
  'KName'         struct reference
usage: gen_ts_proto.py [repo_root]
"""
import json
import os
import re
import sys

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..'))
DATA = os.path.join(ROOT, '_rewrite', 'data')
OUT = os.path.join(ROOT, '_rewrite', 'server', 'src', 'proto', 'gen')

PRIM = {
    'bool': 'bool',
    'char': 'i8',
    'unsigned char': 'u8', 'UCHAR': 'u8', 'BYTE': 'u8', 'byte': 'u8', 'u_char': 'u8', 'UINT8': 'u8',
    'short': 'i16',
    'unsigned short': 'u16', 'USHORT': 'u16', 'u_short': 'u16',
    'int': 'i32',
    'unsigned int': 'u32', 'UINT': 'u32', 'u_int': 'u32', 'UINT32': 'u32', 'DWORD': 'u32', 'unsigned long': 'u32',
    '__int64': 'i64', '__time64_t': 'i64', 'INT64': 'i64',
    'float': 'f32', 'double': 'f64',
    'std::string': 'str', 'std::wstring': 'wstr',
}
CONT = {'std::vector': 'v', 'std::list': 'v', 'std::deque': 'v', 'std::set': 's', 'std::multiset': 's',
        'std::map': 'm', 'std::multimap': 'm', 'std::pair': 'p'}

schema = json.load(open(os.path.join(DATA, 'packet_schema_hk.json')))
usage = json.load(open(os.path.join(DATA, 'event_usage.json')))
STRUCTS = schema['structs']
TYPEDEFS = schema['typedefs']


def split_args(s):
    out, depth, cur = [], 0, ''
    for ch in s:
        if ch == '<':
            depth += 1
        elif ch == '>':
            depth -= 1
        if ch == ',' and depth == 0:
            out.append(cur.strip()); cur = ''
        else:
            cur += ch
    if cur.strip():
        out.append(cur.strip())
    return out


def parse(t, seen=()):
    """C++ type string -> descriptor."""
    t = ' '.join(t.replace('const ', '').split())
    if t in PRIM:
        return PRIM[t]
    m = re.match(r'^(std::\w+)\s*<(.*)>$', t)
    if m:
        k = CONT.get(m.group(1))
        if not k:
            raise ValueError('container ' + t)
        args = [parse(a, seen) for a in split_args(m.group(2))]
        if k in ('v', 's'):
            return [k, args[0]]
        return [k, args[0], args[1]]
    if t in STRUCTS:
        return t
    if t in TYPEDEFS:
        if t in seen:
            raise ValueError('typedef loop ' + t)
        return parse(TYPEDEFS[t], seen + (t,))
    raise ValueError('unknown type ' + repr(t))


def struct_fields(name):
    s = STRUCTS[name]
    if 'order' not in s:
        return None  # no serializer: never on the wire
    types = {f['name']: f for f in s['fields']}
    out = []
    order = s['order']
    i = 0
    while i < len(order):
        n = order[i]
        m = re.match(r'^(\w+)\[(\d+)\]$', n)
        if m:
            base = m.group(1)
            j = i
            while j < len(order) and re.match(r'^%s\[%d\]$' % (base, j - i), order[j]):
                j += 1
            out.append((base, ['a', parse(types[base]['type']), j - i]))
            i = j
            continue
        out.append((n, parse(types[n]['type'])))
        i += 1
    return out


def refs(desc, acc):
    if isinstance(desc, str):
        if desc in STRUCTS:
            acc.add(desc)
    else:
        for x in desc[1:]:
            if not isinstance(x, int):
                refs(x, acc)


# --- events ---------------------------------------------------------------
events = []
need = set()
for name, u in usage.items():
    p = u.get('payload')
    if p in (None, ''):
        desc = None          # unknown (never sent / no handler)
    elif p == '<none>':
        desc = 0             # empty KSerBuffer
    else:
        try:
            desc = parse(p)
        except ValueError as e:   # e.g. KEGS_PARTY_LIST_REQ: declared only under inactive #ifdef in HK
            print('warn: %s payload %s: %s' % (name, p, e), file=sys.stderr)
            desc = None
    events.append((u['id'], name, u['section'].replace('_BEGIN', ''), desc))
    if u['section'] in ('SYS_BEGIN', 'CLI_BEGIN') and desc not in (None, 0):
        refs(desc, need)
events.sort()

# closure
emitted = {}
todo = sorted(need)
while todo:
    n = todo.pop()
    if n in emitted:
        continue
    f = struct_fields(n)
    emitted[n] = f
    acc = set()
    for _, d in f or []:
        refs(d, acc)
    todo.extend(sorted(acc - set(emitted)))

# --- writers --------------------------------------------------------------
os.makedirs(OUT, exist_ok=True)
HDR = '// AUTO-GENERATED by _rewrite/tools/gen_ts_proto.py — do not edit.\n'


def js(d):
    return json.dumps(d, separators=(',', ':'))


with open(os.path.join(OUT, 'schema.ts'), 'w', encoding='utf-8') as f:
    f.write(HDR + "import type { Desc, StructDesc } from '../codec';\n\n")
    f.write('export const STRUCTS: Record<string, StructDesc | null> = {\n')
    for n in sorted(emitted):
        fl = emitted[n]
        f.write('  %s: %s,\n' % (n, 'null' if fl is None else js(fl)))
    f.write('};\n')

TSPRIM = {'bool': 'boolean', 'i8': 'number', 'u8': 'number', 'i16': 'number', 'u16': 'number', 'i32': 'number',
          'u32': 'number', 'i64': 'bigint', 'f32': 'number', 'f64': 'number', 'str': 'string', 'wstr': 'string'}


def tstype(d):
    if isinstance(d, str):
        return TSPRIM.get(d, d)
    k = d[0]
    if k in ('v', 's'):
        return '%s[]' % wrap(tstype(d[1]))
    if k == 'a':
        return '%s[]' % wrap(tstype(d[1]))
    if k == 'm':
        return 'Map<%s, %s>' % (tstype(d[1]), tstype(d[2]))
    if k == 'p':
        return '[%s, %s]' % (tstype(d[1]), tstype(d[2]))
    raise ValueError(d)


def wrap(s):
    return '(%s)' % s if (' ' in s and not s.startswith('Map<')) or '|' in s else s


with open(os.path.join(OUT, 'types.ts'), 'w', encoding='utf-8') as f:
    f.write(HDR + '/* eslint-disable */\n')
    for n in sorted(emitted):
        fl = emitted[n]
        if fl is None:
            f.write('export interface %s {}\n' % n)
            continue
        f.write('export interface %s {\n' % n)
        for fn, d in fl:
            f.write('  %s: %s;\n' % (fn, tstype(d)))
        f.write('}\n')
    f.write('\nexport interface StructMap {\n')
    for n in sorted(emitted):
        f.write('  %s: %s;\n' % (n, n))
    f.write('}\n')

with open(os.path.join(OUT, 'events.ts'), 'w', encoding='utf-8') as f:
    f.write(HDR + "import type { Desc } from '../codec';\n\n")
    f.write('/** Event ids (HK build). */\nexport const enum EV {\n')
    for i, n, sec, d in events:
        f.write('  %s = %d,\n' % (n, i))
    f.write('}\n\n')
    f.write('export const EVENT_NAME: Record<number, string> = {\n')
    for i, n, sec, d in events:
        f.write('  %d: %s,\n' % (i, js(n)))
    f.write('};\n\n')
    f.write('/** Payload per event: 0 = empty KSerBuffer, null = unknown (not used on the client wire). '
            'Only SYS/CLI events are listed. */\n')
    f.write('export const EVENT_PAYLOAD: Record<number, Desc | 0 | null> = {\n')
    for i, n, sec, d in events:
        if sec in ('SYS', 'CLI'):
            f.write('  %d: %s,\n' % (i, js(d)))
    f.write('};\n')

print('structs', len(emitted), 'events', len(events), 'no-serializer', sum(1 for v in emitted.values() if v is None))

# --- net errors -------------------------------------------------------------
with open(os.path.join(DATA, 'neterror_hk.tsv'), encoding='utf-8') as src, \
        open(os.path.join(OUT, 'errors.ts'), 'w', encoding='utf-8') as f:
    # messages may contain raw newlines, so only `id<TAB>NAME<TAB>` lines start a record
    rows = [{'id': m.group(1), 'name': m.group(2)} for m in
            (re.match(r'^(\d+)\t([A-Z][A-Z0-9_]*)\t', line) for line in src) if m]
    f.write(HDR + '/** NetError ids (HK, NetError_def_TW.h order). */\nexport const enum ERR {\n')
    for r in rows:
        f.write('  %s = %s,\n' % (r['name'], r['id']))
    f.write('}\n\nexport const ERR_NAME: Record<number, string> = {\n')
    for r in rows:
        f.write('  %s: %s,\n' % (r['id'], json.dumps(r['name'])))
    f.write('};\n')
print('errors', len(rows))
