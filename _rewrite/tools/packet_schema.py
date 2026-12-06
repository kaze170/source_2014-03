#!/usr/bin/env python3
"""Extract a machine-readable packet schema from a preprocessed (gcc -E) packet TU.

Input : all.i  (see build_packet_schema.sh) - Common/System/Client(+Global) packets,
        then a line '#pragma SERVER_ONLY_BEGIN', then Server packets.
Output: JSON { structs: {name: {fields:[{name,type}], order:[...], side, ...}},
               typedefs: {alias: target}, enums: [...] }

Serialization order is taken from SERIALIZE_DEFINE_PUT (verified identical to GET).
"""
import json, re, sys

src = open(sys.argv[1], encoding='latin1').read()
out_path = sys.argv[2]

split = src.find('#pragma SERVER_ONLY_BEGIN')
if split < 0:
    split = len(src)

def side_of(pos):
    return 'client+server' if pos < split else 'server'

def strip_comments(s):
    s = re.sub(r'/\*.*?\*/', ' ', s, flags=re.S)
    s = re.sub(r'//[^\n]*', ' ', s)
    return s

def match_brace(s, i):
    """s[i] == '{' ; return index of matching '}'"""
    depth = 0
    j = i
    while j < len(s):
        c = s[j]
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return j
        elif c == '"':
            j += 1
            while s[j] != '"':
                if s[j] == '\\':
                    j += 1
                j += 1
        j += 1
    raise ValueError('unbalanced')

def top_level_statements(body):
    """Split struct body into top-level statements, dropping nested {...} blocks
    (method bodies, nested enum bodies are captured separately)."""
    stmts = []
    nested = []
    cur = ''
    i = 0
    while i < len(body):
        c = body[i]
        if c == '{':
            j = match_brace(body, i)
            nested.append((cur.strip(), body[i + 1:j]))
            cur += ' {BLOCK} '
            i = j + 1
            # a method body ends the statement; enum/struct needs the following ';'
            head = cur.strip()
            if not re.match(r'^(enum|struct|union|class)\b', head) and '(' in head:
                stmts.append(cur.strip())
                cur = ''
            continue
        if c == ';':
            stmts.append(cur.strip())
            cur = ''
        else:
            cur += c
        i += 1
    if cur.strip():
        stmts.append(cur.strip())
    return stmts, nested

ACCESS = re.compile(r'^(public|private|protected)\s*:\s*')

def parse_enum(head, body):
    m = re.match(r'enum\s*(\w*)', head)
    name = m.group(1) if m else ''
    items = []
    val = -1
    known = {}
    for part in body.split(','):
        part = part.strip()
        if not part:
            continue
        if '=' in part:
            k, v = [x.strip() for x in part.split('=', 1)]
            try:
                val = eval(re.sub(r'\b(\w+)\b', lambda mm: str(known[mm.group(1)]) if mm.group(1) in known else mm.group(1), v).replace('L', ''), {}, {})
            except Exception:
                val = v
        else:
            k = part
            val = val + 1 if isinstance(val, int) else f'{val}+1'
        known[k] = val
        items.append([k, val])
    return {'name': name, 'items': items}

def parse_struct_body(body):
    body = strip_comments(body)
    stmts, nested = top_level_statements(body)
    fields = []
    enums = []
    for head, nb in nested:
        h = ACCESS.sub('', head.strip())
        if h.startswith('enum'):
            enums.append(parse_enum(h, nb))
    for st in stmts:
        st = ACCESS.sub('', st.strip())
        while ACCESS.match(st):
            st = ACCESS.sub('', st)
        if not st or '{BLOCK}' in st and st.startswith(('enum', 'struct', 'union')):
            continue
        if '(' in st or st.startswith(('typedef', 'friend', 'using', 'static', 'enum', 'template')):
            continue
        st = re.sub(r'\s+', ' ', st)
        st = re.sub(r'\s*=.*$', '', st)  # in-class init (rare)
        # split "type a, b" ; type may contain template commas -> find last top-level space before names
        depth = 0
        cut = None
        for idx, ch in enumerate(st):
            if ch == '<':
                depth += 1
            elif ch == '>':
                depth -= 1
            elif ch == ' ' and depth == 0:
                cut = idx
        # names part = after the last top-level space unless commas present
        # handle 'type a, b'
        m = re.match(r'^(.*?[\w>\*&\s])\s*((?:\w+\s*(?:\[[^\]]*\])*\s*,\s*)*\w+\s*(?:\[[^\]]*\])*)$', st)
        if not m:
            fields.append({'name': '?', 'type': st, 'unparsed': True})
            continue
        typ = m.group(1).strip()
        typ = re.sub(r'\s*<\s*', '<', typ)
        typ = re.sub(r'\s*>\s*', '>', typ).replace('> >', '>>')
        typ = re.sub(r'\s*,\s*', ',', typ)
        for nm in m.group(2).split(','):
            nm = nm.strip()
            arr = re.findall(r'\[([^\]]*)\]', nm)
            nm = re.sub(r'\[.*', '', nm).strip()
            f = {'name': nm, 'type': typ}
            if arr:
                f['array'] = arr
            fields.append(f)
    return fields, enums

structs = {}
typedefs = {}
global_enums = []

clean = src
# DECL_PACKET / DECL_DATA / struct K...
for m in re.finditer(r'\b(DECL_PACKET|DECL_DATA)\s*\(\s*(\w+)\s*\)\s*(?::\s*public\s+(\w+)\s*)?\{', clean):
    kind, ident, base = m.group(1), m.group(2), m.group(3)
    name = 'K' + ident if kind == 'DECL_PACKET' else ident
    i = m.end() - 1
    j = match_brace(clean, i)
    fields, enums = parse_struct_body(clean[i + 1:j])
    if name in structs:
        structs[name].setdefault('dup', 0)
        structs[name]['dup'] += 1
        continue
    structs[name] = {'kind': kind, 'base': base, 'fields': fields, 'enums': enums, 'side': side_of(m.start())}

for m in re.finditer(r'(?<![\w:])struct\s+(K\w+)\s*(?::\s*public\s+(\w+)\s*)?\{', clean):
    name = m.group(1)
    if name in structs:
        continue
    i = m.end() - 1
    j = match_brace(clean, i)
    fields, enums = parse_struct_body(clean[i + 1:j])
    structs[name] = {'kind': 'struct', 'base': m.group(2), 'fields': fields, 'enums': enums, 'side': side_of(m.start())}

# top-level typedefs (outside braces) - approximate: scan typedef statements at depth 0
depth = 0
i = 0
toplevel = []
buf = []
for ch in clean:
    if ch == '{':
        depth += 1
    elif ch == '}':
        depth -= 1
    elif depth == 0:
        buf.append(ch)
toplevel = ''.join(buf)
for m in re.finditer(r'\btypedef\s+([^;]+?)\s+(\w+)\s*;', toplevel):
    typedefs[m.group(2)] = re.sub(r'\s+', ' ', m.group(1)).strip()
for m in re.finditer(r'\btypedef\s+([^;]+?)\s+(\w+)\s*;', clean):
    typedefs.setdefault(m.group(2), re.sub(r'\s+', ' ', m.group(1)).strip())

# top-level enums
for m in re.finditer(r'\benum\s*(\w*)\s*\{', clean):
    # only if not inside a struct we already parsed: crude - record all, dedupe by name
    i = m.end() - 1
    j = match_brace(clean, i)
    e = parse_enum('enum ' + m.group(1), strip_comments(clean[i + 1:j]))
    e['side'] = side_of(m.start())
    global_enums.append(e)

# serialization order
ser = {}
for m in re.finditer(r'SERIALIZE_DEFINE_(PUT|GET)\s*\(\s*(\w+)\s*,\s*obj\s*,\s*ks\s*\)\s*\{', clean):
    i = m.end() - 1
    j = match_brace(clean, i)
    body = clean[i + 1:j]
    order = re.findall(r'\b(?:PUT|GET)\s*\(\s*([\w\.\[\]]+)\s*\)', body)
    ser.setdefault(m.group(2), {})[m.group(1)] = order

problems = []
for name, d in ser.items():
    if d.get('PUT') != d.get('GET'):
        problems.append(f'PUT/GET order mismatch: {name}: {d.get("PUT")} vs {d.get("GET")}')
    if name in structs:
        structs[name]['order'] = d.get('PUT') or d.get('GET') or []
    else:
        problems.append(f'serializer without struct: {name}')

for name, st in structs.items():
    if 'order' not in st:
        continue
    fnames = {f['name'] for f in st['fields']}
    for o in st['order']:
        if re.sub(r'\[\d+\]$', '', o) not in fnames:
            base = st.get('base')
            problems.append(f'{name}: serialized field {o} not found in struct fields' + (f' (base {base})' if base else ''))
    for f in st['fields']:
        if f['name'] not in st['order'] and not any(o.startswith(f['name'] + '[') for o in st['order']):
            f['not_serialized'] = True

json.dump({'structs': structs, 'typedefs': typedefs, 'enums': global_enums, 'problems': problems},
          open(out_path, 'w'), indent=1, ensure_ascii=False)
print('structs', len(structs), 'with serializer', sum(1 for s in structs.values() if 'order' in s),
      'typedefs', len(typedefs), 'enums', len(global_enums), 'problems', len(problems))
for p in problems[:40]:
    print(' ', p)
