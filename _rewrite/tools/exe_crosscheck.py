#!/usr/bin/env python3
"""Cross-check the source-derived protocol data against the SHIPPED HK client.

The asset repo (kaze170/Els_HK_2014-03-13) ships data/x2.exe plus an IDA/Hex-Rays
export with full PDB type information: data/x2.exe.h (local types) and data/x2.exe.c.
This tool compares
  1. enum ENUM_EVENT_ID (system events) and enum SERVER_EVENT_ID (client events)
     in x2.exe.h  vs  data/eventids_hk.tsv
  2. every packet struct present in x2.exe.h  vs  data/packet_schema_hk.json
     (member names / order / normalised types; struct base class)
usage: exe_crosscheck.py <x2.exe.h> <rewrite_dir> <out.json> [x2.exe.c]
"""
import json, re, sys

hpath, rw, outp = sys.argv[1:4]
H = open(hpath, encoding='latin1').read()

# ---------- enums ----------
def parse_enum(name):
    m = re.search(r'^enum %s : __int32\n\{\n(.*?)^\};' % re.escape(name), H, re.S | re.M)
    out = {}
    for line in m.group(1).splitlines():
        mm = re.match(r'\s*(\w+) = (-?0x[0-9A-Fa-f]+|-?\d+),?', line)
        if mm:
            out[mm.group(1)] = int(mm.group(2), 0)
    return out

exe_ev = {}
exe_ev.update(parse_enum('ENUM_EVENT_ID'))
exe_ev.update(parse_enum('SERVER_EVENT_ID'))
src_ev = {}
for line in open(rw + '/data/eventids_hk.tsv', encoding='utf-8'):
    sec, name, val = line.rstrip('\n').split('\t')
    if sec != 'SRV_BEGIN':
        src_ev[name] = int(val)
ev_report = dict(
    exe_count=len(exe_ev), src_client_count=len(src_ev),
    value_mismatch=sorted([n, src_ev[n], exe_ev[n]] for n in src_ev if n in exe_ev and src_ev[n] != exe_ev[n]),
    only_in_source=sorted(n for n in src_ev if n not in exe_ev),
    only_in_exe=sorted(n for n in exe_ev if n not in src_ev),
)

# ---------- structs ----------
struct_re = re.compile(r'^struct (?:__cppobj )?(?:__unaligned )?(?:__declspec\(align\(\d+\)\) )?(\w+)(?: : ([\w:, ]+))?\n\{\n(.*?)^\};', re.S | re.M)
exe_structs = {}
for m in struct_re.finditer(H):
    name, base, body = m.group(1), m.group(2), m.group(3)
    fields = []
    for line in body.splitlines():
        line = line.strip()
        if not line.endswith(';') or '(' in line.split(' ')[0]:
            continue
        line = re.sub(r'__unaligned |__declspec\(align\(\d+\)\) ', '', line[:-1]).strip()
        mm = re.match(r'(.+?)\s*\b(\w+)((?:\[\d+\])*)$', line)
        if mm:
            fields.append((mm.group(1).strip(), mm.group(2) + mm.group(3)))
    exe_structs.setdefault(name, (base, fields))

S = json.load(open(rw + '/data/packet_schema_hk.json', encoding='utf-8'))
typedefs = S['typedefs']

def norm(t):
    t = t.replace('std::', '').replace('unsigned __int8', 'unsigned char').replace('__int16', 'short')
    t = re.sub(r',\s*allocator<[^<>]*(<[^<>]*>)?[^<>]*>', '', t)
    t = re.sub(r',\s*less<[^<>]*(<[^<>]*>)?[^<>]*>', '', t)
    t = re.sub(r'basic_string<wchar_t[^>]*>', 'wstring', t)
    t = t.replace(' ', '')
    for _ in range(3):
        for k, v in typedefs.items():
            t = re.sub(r'\b%s\b' % re.escape(k), v.replace('std::', '').replace(' ', ''), t)
    t = t.replace('unsignedint', 'unsigned').replace('unsignedlong', 'unsigned').replace('long', 'int')
    t = t.replace('unsignedshort', 'WORD').replace('unsigned', 'DWORD')
    return t

st_report = dict(compared=0, identical=0, name_order_diff=[], type_diff=[], missing_in_exe=[], base_diff=[])
for name, s in sorted(S['structs'].items()):
    if s.get('side') == 'server':
        continue
    if name not in exe_structs:
        st_report['missing_in_exe'].append(name)
        continue
    base, ef = exe_structs[name]
    sf = [(f['type'], f['name']) for f in s['fields']]
    st_report['compared'] += 1
    en = [n for _, n in ef]
    sn = [n for _, n in sf]
    if (s.get('base') or None) != (base.split(',')[0].strip() if base else None):
        st_report['base_diff'].append([name, s.get('base'), base])
    if en != sn:
        st_report['name_order_diff'].append(dict(struct=name, source=sn, exe=en,
                                                 only_source=[x for x in sn if x not in en],
                                                 only_exe=[x for x in en if x not in sn]))
        continue
    td = [[n, a, b] for (a, n), (b, _) in zip(sf, ef) if norm(a) != norm(b)]
    if td:
        st_report['type_diff'].append(dict(struct=name, diffs=td))
    else:
        st_report['identical'] += 1

json.dump(dict(events=ev_report, structs=st_report), open(outp, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
print('events: exe', ev_report['exe_count'], 'src', ev_report['src_client_count'],
      'value_mismatch', len(ev_report['value_mismatch']), 'only_src', len(ev_report['only_in_source']),
      'only_exe', len(ev_report['only_in_exe']))
print('structs: compared', st_report['compared'], 'identical', st_report['identical'],
      'name/order diff', len(st_report['name_order_diff']), 'type diff', len(st_report['type_diff']),
      'base diff', len(st_report['base_diff']), 'missing in exe', len(st_report['missing_in_exe']))


# ---------- serializer order from x2.exe.c (authoritative: compiled code) ----------
def call_args(seg):
    """return '<tmpl>(args)' : the text up to the parenthesis closing the call"""
    i = seg.find('(')
    if i < 0:
        return seg
    depth = 0
    for j in range(i, len(seg)):
        if seg[j] == '(':
            depth += 1
        elif seg[j] == ')':
            depth -= 1
            if depth == 0:
                return seg[:j + 1]
    return seg


def serializer_orders(cpath):
    C = open(cpath, encoding='latin1').read()
    fre = re.compile(r'^\w[^\n;]*SerializeHelper::(PutInto|GetFrom)\(KSerializer \*ks, (?:const )?(\w+) \*obj\)\n\{\n(.*?)^\}', re.S | re.M)
    out = {}
    for m in fre.finditer(C):
        kind, name, body = m.groups()
        toks = []
        alias = {}
        for a, mem in re.findall(r'\b(\w+) = \(?[^;=]*?&?(?:obj|v\d+)->(\w+)[^;]*;', body):
            if not a.startswith('v') or a not in ('obj',):
                alias.setdefault(a, mem)
        for seg in re.split(r'KSerializer::\w+\b|SerializeHelper::\w+\b', body)[1:]:
            seg = call_args(seg)
            mm = re.search(r'\b(?:obj|v\d+)(?:->|\[1\]\.)(\w+)|(obj\[1\])', seg)
            if not mm:
                for a, mem in alias.items():
                    if re.search(r'\b%s\b' % re.escape(a), seg):
                        toks.append((mem, '')); break
                else:
                    mm = None
                if not mm and toks and alias and any(re.search(r'\b%s\b' % re.escape(a), seg) for a in alias):
                    continue
            if mm:
                toks.append((mm.group(1) or '', mm.group(2) or ''))
            elif re.match(r'(?:<[^>]*>)?\(\s*ks,\s*(?:\([^()]*\))?\s*(?:obj|v\d+)\s*\)', seg):
                toks.append(('@0', ''))       # member at offset 0 accessed as the object pointer itself
        out.setdefault(name, {})[kind] = (toks, body)
    return out


if len(sys.argv) > 4:
    orders = serializer_orders(sys.argv[4])
    ser = dict(compared=0, match=0, tail_opaque=[], mismatch=[], exe_only=[], src_no_exe=[])
    for name, s in sorted(S['structs'].items()):
        if s.get('side') == 'server':
            continue
        if name not in orders:
            ser['src_no_exe'].append(name)
            continue
        fields = set(f['name'] for f in s['fields'])
        src_order = s['order']
        for kind in ('GetFrom', 'PutInto'):
            if kind not in orders[name]:
                continue
            toks, body = orders[name][kind]
            seq, seen, opaque = [], set(), 0
            for member, raw in toks:
                if raw or '[1]' in member:
                    opaque += 1
                    continue
                if member == '@0':
                    member = s['fields'][0]['name']
                if member in fields and member not in seen:
                    seen.add(member); seq.append(member)
            opaque += len(re.findall(r'obj\[1\]', body)) and 0
            ser['compared'] += 1
            if seq == src_order:
                ser['match'] += 1
            elif opaque and seq == src_order[:len(seq)]:
                ser['tail_opaque'].append([name, kind, src_order[len(seq):], len(re.findall(r'KSerializer::(?:Get|Put)', body.split('obj[1]', 1)[1])) + 1 if 'obj[1]' in body else 0])
            else:
                ser['mismatch'].append(dict(struct=name, kind=kind, source=src_order, exe=seq))
    ser['exe_only'] = sorted(n for n in orders if n not in S['structs'])
    rep = json.load(open(outp, encoding='utf-8'))
    rep['serializer'] = ser
    json.dump(rep, open(outp, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print('serializer: compared', ser['compared'], 'match', ser['match'], 'tail_opaque', len(ser['tail_opaque']),
          'mismatch', len(ser['mismatch']), 'src structs w/o exe serializer', len(ser['src_no_exe']),
          'exe-only serializers', len(ser['exe_only']))
