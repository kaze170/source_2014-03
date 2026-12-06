#!/usr/bin/env python3
"""Byte-level wire-format check: source schema vs. the compiled HK client.

For every packet struct that the shipped client can deserialize
(SerializeHelper::GetFrom(KSerializer*, T*) in data/x2.exe.c, Hex-Rays output with PDB
names), compute the fully flattened sequence of wire primitives
    1 / 2 / 4 / 8  (fixed-size numbers),  W (wstring),  A (std::string),  C (container: u32 count + items)
and compare it with the same flattening of data/packet_schema_hk.json ('order' + field types).
Nested structs are expanded recursively on both sides; containers are atomic.

usage: exe_wire_check.py <x2.exe.c> <x2.exe.h> <rewrite_dir> <out.json>
"""
import json, re, sys

cpath, hpath, rw, outp = sys.argv[1:5]
C = open(cpath, encoding='latin1').read()
H = open(hpath, encoding='latin1').read()
S = json.load(open(rw + '/data/packet_schema_hk.json', encoding='utf-8'))
TD = S['typedefs']

PRIM = {}
for t in ('char', 'signed char', 'bool', 'unsigned __int8', 'unsigned char', 'BYTE', 'byte', 'u_char', 'UCHAR', 'UINT8', '__int8'):
    PRIM[t] = '1'
for t in ('__int16', 'short', 'unsigned __int16', 'unsigned short', 'USHORT', 'u_short', 'WORD', 'wchar_t'):
    PRIM[t] = '2'
for t in ('int', 'unsigned int', 'long', 'unsigned long', 'float', 'UINT', 'u_int', 'DWORD', 'UINT32', '__int32', 'unsigned __int32', 'ULONG'):
    PRIM[t] = '4'
for t in ('__int64', 'unsigned __int64', 'double', 'long double', '__time64_t', 'UidType', '_QWORD'):
    PRIM[t] = '8'
for t in ('std::wstring', 'std::allocator<wchar_t>', 'wstring'):
    PRIM[t] = 'W'
for t in ('std::string', 'std::allocator<char>', 'string'):
    PRIM[t] = 'A'
CONT = re.compile(r'^(std::)?(vector|list|map|set|deque|multimap|multiset|_Tree_val|_Tree_node|allocator<std::_Tree_node)\b|^std::_Tree|^std::allocator<std::_Tree')


def resolve_td(t):
    for _ in range(5):
        t2 = TD.get(t)
        if t2 is None:
            break
        t = t2
    return t.strip()


# ---------- source side ----------
memo_src = {}


def flat_src(name, depth=0):
    if name in memo_src:
        return memo_src[name]
    s = S['structs'].get(name)
    if s is None or depth > 20:
        return ['?' + name]
    ftype = {f['name']: f['type'] for f in s['fields']}
    out = []
    if s.get('base'):
        out += flat_src(s['base'], depth + 1)
    for o in s['order']:
        t = resolve_td(ftype.get(re.sub(r'\[\d+\]$', '', o), '?'))
        out += flat_type_src(t, depth)
    memo_src[name] = out
    return out


def flat_type_src(t, depth):
    t = resolve_td(t)
    if t in PRIM:
        return [PRIM[t]]
    if re.match(r'(std::)?(vector|list|map|set|deque|multimap|multiset)\s*<', t):
        return ['C']
    if re.match(r'(std::)?pair\s*<', t):
        inner = t[t.index('<') + 1:t.rindex('>')]
        depth_ = 0
        for i, ch in enumerate(inner):
            depth_ += ch == '<'
            depth_ -= ch == '>'
            if ch == ',' and depth_ == 0:
                return flat_type_src(inner[:i].strip(), depth) + flat_type_src(inner[i + 1:].strip(), depth)
    if t in S['structs']:
        return flat_src(t, depth + 1)
    return ['?' + t]


# ---------- exe side ----------
struct_re = re.compile(r'^struct (?:__cppobj )?(?:__unaligned )?(?:__declspec\(align\(\d+\)\) )?(\w+)(?: : ([\w:, <>]+))?\n\{\n(.*?)^\};', re.S | re.M)
EXE = {}
for m in struct_re.finditer(H):
    fields = {}
    for line in m.group(3).splitlines():
        line = re.sub(r'__unaligned |__declspec\(align\(\d+\)\) ', '', line.strip())
        mm = re.match(r'(.+?)\s*\b(\w+)(\[\d+\])*;$', line)
        if mm:
            fields[mm.group(2)] = mm.group(1).strip()
    EXE.setdefault(m.group(1), fields)

fre = re.compile(r'^\w[^\n;]*SerializeHelper::GetFrom\(KSerializer \*ks, (\w+) \*obj\)\n\{\n(.*?)^\}', re.S | re.M)
BODIES = {m.group(1): m.group(2) for m in fre.finditer(C)}


def call_args(seg):
    i = seg.find('(')
    if i < 0:
        return seg
    d = 0
    for j in range(i, len(seg)):
        d += seg[j] == '('
        d -= seg[j] == ')'
        if seg[j] == ')' and d == 0:
            return seg[:j + 1]
    return seg


def member_type(struct, path):
    t = struct
    for p in path:
        p = re.sub(r'\[\d+\]', '', p)
        f = EXE.get(t) or {}
        if p in f:
            t = f[p].replace('struct ', '').strip()
            continue
        # x2.exe.h only forward-declares some types (e.g. KRoomInfo): fall back to the source schema
        ss = S['structs'].get(t)
        sf = {x['name']: x['type'] for x in ss['fields']} if ss else {}
        if p not in sf:
            return None
        t = resolve_td(sf[p])
    return t


def prim_of(t):
    t = t.replace('const ', '').strip()
    if t.endswith('*'):
        t = t[:-1].strip()
    if t in PRIM:
        return PRIM[t]
    if t == 'FOLDED24':
        return 'n'
    if 'basic_string<wchar_t' in t:
        return 'W'
    if 'basic_string<char' in t:
        return 'A'
    return None


pre = re.compile(r'^\w[^\n;]*SerializeHelper::PutInto\(KSerializer \*ks, (?:const )?(\w+) \*obj\)\n\{\n(.*?)^\}', re.S | re.M)
PUTS = {m.group(1): m.group(2) for m in pre.finditer(C)}

CONT_TAGS = ('eTAG_VECTOR', 'eTAG_LIST', 'eTAG_DEQUE', 'eTAG_SET', 'eTAG_MULTISET', 'eTAG_MAP', 'eTAG_MULTIMAP')
CONT_T = re.compile(r'^(?:const )?(?:std::)?(vector|list|map|set|deque|multimap|multiset|_Tree_val|_Tree_node|_Vector_val|insert_iterator|back_insert_iterator)\b|^std::_Tree|^std::allocator<std::_Tree|^std::_Vector')


def split_calls(body):
    """Yield (fn, template_or_None, args_string) for every KSerializer::/SerializeHelper:: call,
    with bracket-balanced template and argument parsing (no nesting limit)."""
    for m in re.finditer(r'\b(KSerializer|SerializeHelper)::(\w+)', body):
        i = m.end()
        tmpl = None
        while i < len(body) and body[i] in ' \t\n':
            i += 1
        if i < len(body) and body[i] == '<':
            d, j = 0, i
            while j < len(body):
                d += body[j] == '<'
                d -= body[j] == '>'
                if d == 0:
                    break
                j += 1
            tmpl = body[i + 1:j].strip()
            i = j + 1
        while i < len(body) and body[i] in ' \t\n':
            i += 1
        if i >= len(body) or body[i] != '(':
            continue            # declaration / not a call
        d, j = 0, i
        while j < len(body):
            d += body[j] == '('
            d -= body[j] == ')'
            if d == 0:
                break
            j += 1
        yield m.group(1) + '::' + m.group(2), tmpl, ' '.join(body[i + 1:j].split())


def strip_ks(args):
    # first argument is ks / this
    d = 0
    for i, ch in enumerate(args):
        d += ch in '(<'
        d -= ch in ')>'
        if ch == ',' and d == 0:
            return args[i + 1:].strip()
    return ''


def lead_cast(expr):
    """'(T *)rest' -> ('T *', 'rest'); handles nested parens/templates in T."""
    if not expr.startswith('('):
        return None, expr
    d = 0
    for i, ch in enumerate(expr):
        d += ch == '('
        d -= ch == ')'
        if d == 0:
            inner = expr[1:i].strip()
            if re.match(r'^(const )?[\w:<>, ]+\*+$', inner):
                return inner, expr[i + 1:].strip()
            return None, expr
    return None, expr


def is_cont_type(t):
    return bool(t) and bool(CONT_T.search(t.replace('const ', '').strip()))


memo_exe = {}


def flat_exe(name, bodies, depth=0):
    key = (id(bodies), name)
    if key in memo_exe:
        return memo_exe[key]
    if name not in bodies or depth > 20:
        return None
    memo_exe[key] = None
    body = bodies[name]
    head = body.split('\n\n', 1)[0] if '\n\n' in body else ''
    decl = {}
    for ln in head.splitlines():
        mm = re.match(r'\s+(.+?)\s*\b(\w+)(\[\d+\])?; //', ln)
        if mm:
            decl[mm.group(2)] = mm.group(1).strip()
    # Hex-Rays reuses the 'obj' parameter as a loop variable/count (obj = v3; v3 = obj;): only aliases made
    # before the first reassignment of obj are real aliases of the struct pointer
    m_re = re.search(r'(?<![\w.>])obj = ', body)
    cut = m_re.start() if m_re else len(body)
    obj_alias = {'obj'} | set(re.findall(r'\b(\w+) = obj;', body[:cut]))
    oa = '|'.join(sorted(obj_alias))
    mem_alias = {}
    for v, rest in re.findall(r'\b(\w+) = (?:\([^()]*\))?&(?:' + oa + r')->([\w.]+)', body):
        mem_alias.setdefault(v, rest)
    for v in re.findall(r'\b(\w+)\.container = (?:\([^()]*\))?&(?:' + oa + r')->', body):
        mem_alias.setdefault(v, '?')       # insert_iterator into an obj member (GetRange target)
    for v in decl:
        if v.startswith('p_m_'):
            mem_alias.setdefault(v, v[2:])

    def obj_rooted(expr):
        if re.search(r'\b(?:' + oa + r')\s*->', expr) or re.search(r'\b(?:' + oa + r')\s*\[', expr):
            return True
        if re.search(r'\)\s*(?:' + oa + r')\b', expr) or re.fullmatch(r'\(?(?:' + oa + r')\)?', expr):
            return True
        return any(re.search(r'\b' + re.escape(v) + r'\b', expr) for v in mem_alias)

    def expr_type(expr):
        """static C type of the argument expression (what selects the Get/Put overload)."""
        cast, rest = lead_cast(expr)
        if cast == 'ByteOrder **':
            return 'std::string'
        if cast == 'ByteOrder *':           # Put(short/ushort/int/uint/float) were folded: size from the value
            expr, cast = rest, None
            mm = re.match(r'^(LODWORD|HIDWORD)\(', expr)
            if mm:
                return 'int'
            mm = re.match(r'^(LOWORD|HIWORD)\(', expr)
            if mm:
                return 'short'
            c2, r2 = lead_cast(expr)
            if c2 is None and expr.startswith('(') and re.match(r'^\((?:unsigned )?[\w ]+\)', expr):
                c2 = re.match(r'^\(([\w ]+)\)', expr).group(1)
                return c2
        if re.match(r'^(BYTE\d|LOBYTE|HIBYTE|SBYTE\d|SLOBYTE|SHIBYTE)\(', expr):
            return 'char'
        if re.match(r'^\*\(ByteOrder \*\*\)', expr):
            return 'FOLDED24'                # value passed to the folded Put(short|ushort|int|uint|float)
        mm = re.match(r'^\*\((_QWORD|_DWORD|_WORD|_BYTE|__int64|int|__int16|char) \*\)', expr)
        if mm:
            return {'_QWORD': '__int64', '_DWORD': 'int', '_WORD': 'short', '_BYTE': 'char'}.get(mm.group(1), mm.group(1))
        if cast:
            return cast
        mm = re.match(r'^\(((?:unsigned |signed )?(?:__int8|__int16|__int64|char|bool|short|int|float|double))\)', expr)
        if mm:
            return mm.group(1)
        e = expr.lstrip('&').strip()
        mm = re.match(r'\(?(\w+)\)?(?:\[\d+\])?\s*(?:->|\.)\s*([\w.\[\]]+)', e)
        if mm and mm.group(1) in obj_alias:
            path = [x for x in re.sub(r'\[\d+\]', '', mm.group(2)).split('.') if not x.startswith('_')]
            return member_type(name, path)
        mm = re.match(r'\(?(\w+)\)?(\s*[+-]\s*\d+)?$', e)
        if mm:
            v = mm.group(1)
            if v in obj_alias:      # whole struct pointer == its first field
                first = next(iter(EXE.get(name, {}).values()), None)
                if first is None and name in S['structs']:
                    first = resolve_td(S['structs'][name]['fields'][0]['type'])
                return first
            if v in decl:
                return decl[v]
            if v in mem_alias:
                return member_type(name, mem_alias[v].split('.'))
        return None

    derived = set(re.findall(r'\b(\w+) = (?:\([^()]*\))?(?:' + oa + r')->[\w.]*(?:_Mysize|_Mylast|_Myfirst|_Myhead)\b', body))

    for _ in range(3):
        for v, rhs in re.findall(r'\n\s*(\w+) = ([^;\n]+);', body):
            if v in derived or v in obj_alias:
                continue
            arrows = re.findall(r'\b(\w+)\s*->', rhs)
            if any(x not in obj_alias for x in arrows):
                continue
            ids = set(re.findall(r'\b[A-Za-z_]\w*\b', rhs))
            if ids & derived or (arrows and re.search(r'_Mysize|_Mylast|_Myfirst', rhs)):
                derived.add(v)

    def count_like(expr):
        e = expr
        c, r = lead_cast(e)
        if c:
            e = r
        e = e.strip()
        return (e in derived or re.fullmatch(r'&?(?:obj\w*|' + oa + r')', e) is not None and not e.startswith('&' + 'obj->')
                or '_Mysize' in e or '_Mylast' in e or e == 'Mysize')

    calls = list(split_calls(body))
    out, pending, seen_cont = [], False, False
    for ci, (fn, tmpl, args) in enumerate(calls):
        meth = fn.split('::')[1]
        if meth in ('ReadAndCheckTag', 'WriteTag'):
            if any(t in args for t in CONT_TAGS):
                if not seen_cont:
                    pending = True
                else:
                    # inside a body that already has an inlined loop: only a tag followed by a count read
                    # or an obj-rooted range/template read starts a new top-level container
                    nxt = next(((f2, t2, a2) for f2, t2, a2 in calls[ci + 1:] if f2.split('::')[1] not in ('ReadAndCheckTag', 'WriteTag')), None)
                    if nxt:
                        e2 = strip_ks(nxt[2])
                        if count_like(e2) or obj_rooted(e2):
                            pending = True
            continue
        if meth in ('BeginReading', 'BeginWriting', 'EndReading', 'EndWriting'):
            continue
        expr = strip_ks(args)
        is_range = meth in ('GetRange', 'PutRange')
        cont_tmpl = tmpl is not None and (re.match(r'(?:std::)?(vector|list|map|set|deque|multimap|multiset|pair)\b', tmpl)
                                          or (meth in ('GetFrom', 'PutInto') and not tmpl.startswith('K')))
        if pending:
            out.append('C'); pending = False
            if not (is_range or cont_tmpl):
                seen_cont = True          # inlined element loop follows
            continue
        if seen_cont and not obj_rooted(expr):
            continue                      # element read of an inlined loop (may appear textually anywhere)
        if is_range or cont_tmpl:
            out.append('C'); continue
        if tmpl is not None:                    # Get<KStruct>(ks, &x) / GetFrom<KStruct>
            t = tmpl.split(',')[0].strip()
            if meth in ('GetFrom', 'PutInto') and tmpl.count(',') >= 1:
                out.append('C'); continue
            sub = flat_exe(t, bodies, depth + 1)
            out += sub if sub is not None else flat_src(t)
            continue
        t = expr_type(expr)
        t0 = t.replace('const ', '').rstrip('*').strip() if t else None
        if meth in ('GetFrom', 'PutInto'):      # nested user struct
            if t0 and (t0 in bodies or t0 in S['structs']):
                sub = flat_exe(t0, bodies, depth + 1)
                out += sub if sub is not None else flat_src(t0)
            else:
                out.append('?S:' + expr[:40])
            continue
        p = prim_of(t) if t else None
        if p:
            out.append(p)
        elif is_cont_type(t0):
            out.append('C')
        elif t0 and t0 in S['structs']:
            sub = flat_exe(t0, bodies, depth + 1)
            out += sub if sub is not None else flat_src(t0)
        elif meth in ('Put', 'Get') and t0 == 'ByteOrder':
            out.append('?BO:' + expr[:40])   # resolved below for Put
        else:
            out.append('?' + str(t) + ':' + expr[:40])
    memo_exe[key] = out
    return out


rep = dict(compared=0, identical=0, unresolved=[], different=[], no_exe_reader=[],
           writer_only=dict(compared=0, identical=0, other=[]), no_exe_serializer=[])
for name, s in sorted(S['structs'].items()):
    if s.get('side') == 'server':
        continue
    if name not in BODIES:
        rep['no_exe_reader'].append(name)
        continue
    src = flat_src(name)
    exe = flat_exe(name, BODIES)
    rep['compared'] += 1
    if exe == src:
        rep['identical'] += 1
    elif any(x.startswith('?') for x in exe + src):
        rep['unresolved'].append(dict(struct=name, src=''.join(x if len(x) == 1 else '[' + x + ']' for x in src),
                                      exe=''.join(x if len(x) == 1 else '[' + x + ']' for x in exe)))
    else:
        rep['different'].append(dict(struct=name, src=''.join(src), exe=''.join(exe)))
for name in rep['no_exe_reader']:
    if name not in PUTS:
        rep['no_exe_serializer'].append(name)
        continue
    src, exe = flat_src(name), flat_exe(name, PUTS)
    rep['writer_only']['compared'] += 1
    if src == exe:
        rep['writer_only']['identical'] += 1
    else:
        f = lambda l: ''.join(x if len(x) == 1 else '[' + x + ']' for x in l)
        rep['writer_only']['other'].append(dict(struct=name, src=f(src), exe=f(exe)))
def eq(src, exe):
    return len(src) == len(exe) and all(a == b or (b == 'n' and a in '24') for a, b in zip(src, exe))


rep['writer_all'] = dict(compared=0, identical=0, identical_mod_folded=0, other=[])
for name, s_ in sorted(S['structs'].items()):
    if s_.get('side') == 'server' or name not in PUTS:
        continue
    src, exe = flat_src(name), flat_exe(name, PUTS)
    rep['writer_all']['compared'] += 1
    if src == exe:
        rep['writer_all']['identical'] += 1
    elif eq(src, exe):
        rep['writer_all']['identical_mod_folded'] += 1
    else:
        f = lambda l: ''.join(x if len(x) == 1 else '[' + x + ']' for x in l)
        rep['writer_all']['other'].append(dict(struct=name, src=f(src), exe=f(exe)))
print('all PutInto: compared', rep['writer_all']['compared'], 'identical', rep['writer_all']['identical'],
      'identical modulo folded 2/4-byte Put', rep['writer_all']['identical_mod_folded'], 'other', len(rep['writer_all']['other']))
json.dump(rep, open(outp, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
print('writer-only structs: compared', rep['writer_only']['compared'], 'identical', rep['writer_only']['identical'],
      'other', len(rep['writer_only']['other']), '; no exe serializer at all', len(rep['no_exe_serializer']))
print('compared', rep['compared'], 'identical', rep['identical'], 'different', len(rep['different']),
      'unresolved', len(rep['unresolved']), 'no exe reader', len(rep['no_exe_reader']))
