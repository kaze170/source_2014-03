#!/usr/bin/env python3
"""Extract every stored-procedure call site from a country-preprocessed server tree.

usage: db_callsites.py <country_src_root> <packet_schema.json> <out_callsites.json> <out_signatures.json>

For each call (DO_QUERY / DO_QUERY_NO_PROFILE / DO_QUERY_NO_ARG / hand-built "exec dbo.X " strings):
  * SP name, file, line, enclosing function (IMPL_ON_FUNC event or Class::Method), DB thread class
  * parameter list: format token (%d, N'%s', '%s', %f ...) + C++ argument expression + resolved C++ type
  * result reads following the call until the next query in the same function:
      groups of FETCH_DATA( a >> b >> ... ) under `if(BeginFetch())` (single row) or `while(Fetch())` (rows)
    with resolved C++ types -> SQL column types.
Type resolution: function parameters, local declarations, iterators/foreach element types,
struct members from packet_schema.json plus a light parser over every header in the tree.
Unresolvable types are reported as "?" (never guessed).
"""
import json, os, re, sys
from collections import defaultdict, OrderedDict

ROOT, SCHEMA, OUT_SITES, OUT_SIGS = sys.argv[1:5]
SRV = os.path.join(ROOT, 'KncWX2Server')

# ---------------------------------------------------------------- source helpers
def strip_comments(s):
    """Blank out comments (keep newlines and string literals) so offsets/lines stay valid."""
    out = []; i = 0; n = len(s)
    while i < n:
        c = s[i]
        if c == '/' and i + 1 < n and s[i+1] == '/':
            j = s.find('\n', i)
            j = n if j < 0 else j
            out.append(' ' * (j - i)); i = j
        elif c == '/' and i + 1 < n and s[i+1] == '*':
            j = s.find('*/', i + 2)
            j = n if j < 0 else j + 2
            out.append(re.sub(r'[^\n]', ' ', s[i:j])); i = j
        elif c == '"' or c == "'":
            j = i + 1
            while j < n and s[j] != c:
                if s[j] == '\\': j += 1
                if j < n and s[j] == '\n': break
                j += 1
            out.append(s[i:j+1]); i = j + 1
        else:
            out.append(c); i += 1
    return ''.join(out)

def mask_strings(s):
    """Replace string/char literal contents with spaces (for brace/paren matching)."""
    return re.sub(r'L?"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'', lambda m: m.group(0)[0] + ' ' * (len(m.group(0)) - 2) + m.group(0)[-1] if len(m.group(0)) >= 2 else m.group(0), s)

def match_paren(ms, i, o='(', c=')'):
    d = 0
    for j in range(i, len(ms)):
        if ms[j] == o: d += 1
        elif ms[j] == c:
            d -= 1
            if d == 0: return j
    return -1

def split_top(s, sep=','):
    ms = mask_strings(s); parts = []; d = 0; last = 0
    for i, ch in enumerate(ms):
        if ch in '([{<' and not (ch == '<' and not re.search(r'[\w:]\s*$', ms[:i])): d += 1
        elif ch in ')]}>' and not (ch == '>' and (d == 0 or ms[i-1] == '-')): d -= 1
        elif ch == sep and d == 0:
            parts.append(s[last:i]); last = i + 1
    parts.append(s[last:])
    return [p.strip() for p in parts]

def concat_literals(s):
    lits = re.findall(r'L?"((?:\\.|[^"\\])*)"', s)
    return ''.join(lits) if lits else None

# ---------------------------------------------------------------- type tables
schema = json.load(open(SCHEMA, encoding='utf-8'))
STRUCTS = {}   # name -> {member: type}, plus bases
BASES = {}
for name, st in schema['structs'].items():
    STRUCTS[name] = OrderedDict((f['name'], f['type']) for f in st['fields'])
    if st.get('base'): BASES[name] = st['base']
TYPEDEFS = dict(schema.get('typedefs', {}))
TYPEDEFS.setdefault('UidType', '__int64')

KEYWORDS = set('return else goto case delete new throw if while for switch do sizeof typedef using namespace public private protected break continue default operator template typename struct class enum const static virtual inline volatile mutable explicit friend'.split())

DECL_RE = re.compile(r'(?<![\w.>:])((?:const\s+|unsigned\s+|signed\s+)*(?:[A-Za-z_][\w]*::)*[A-Za-z_]\w*(?:\s*<[^;{}()]*?>)?(?:\s*::\s*(?:const_)?(?:iterator|reverse_iterator|value_type))?)\s*([&*]+\s*|\s+)([A-Za-z_]\w*)\s*(?=[=;\[(,)]|:(?!:))')

def parse_header_structs():
    """Light struct/class member parser over all headers (fills structs not in packet_schema)."""
    for dp, dn, fn in os.walk(SRV):
        for f in fn:
            if not f.lower().endswith(('.h', '.hpp', '.inl')): continue
            try: s = open(os.path.join(dp, f), encoding='utf-8', errors='replace').read()
            except Exception: continue
            s = strip_comments(s); ms = mask_strings(s)
            for m in re.finditer(r'\b(?:struct|class)\s+(?:\w+\s+)?([A-Za-z_]\w*)\s*(?::\s*(?:public|protected|private)?\s*([\w:]+)[^{;]*)?\{', ms):
                name = m.group(1); end = match_paren(ms, m.end() - 1, '{', '}')
                if end < 0: continue
                body = s[m.end():end]; mb = ms[m.end():end]
                # depth-1 only
                flat = []; d = 0
                for i, ch in enumerate(mb):
                    if ch == '{': d += 1
                    elif ch == '}': d -= 1; continue
                    if d == 0: flat.append(body[i])
                flat = ''.join(flat)
                mem = STRUCTS.get(name)
                if mem is None:
                    mem = OrderedDict(); STRUCTS[name] = mem
                    if m.group(2): BASES.setdefault(name, m.group(2).split('::')[-1])
                for stmt in flat.split(';'):
                    stmt = stmt.strip()
                    if '(' in stmt or not stmt or stmt.startswith(('typedef', 'enum', 'friend', 'using', 'public', 'private', 'protected')): continue
                    stmt = re.sub(r'^(?:public|private|protected)\s*:\s*', '', stmt)
                    dm = re.match(r'^(?:static\s+|mutable\s+|const\s+)*(.+?)\s*([&*]*)\s*\b([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:=.*)?$', stmt, re.S)
                    if dm and dm.group(3) not in mem:
                        t = re.sub(r'\s+', ' ', dm.group(1)).strip()
                        if ',' in t or t in KEYWORDS: continue
                        mem[dm.group(3)] = t + dm.group(2)
parse_header_structs()

METHOD_RET = defaultdict(set)
def parse_method_returns():
    rx = re.compile(r'(?:^|\n)[ \t]*(?:virtual\s+|static\s+|inline\s+|__forceinline\s+)*((?:const\s+)?(?:unsigned\s+)?[A-Za-z_][\w:]*(?:\s*<[^;{}()]*?>)?\s*[*&]?)\s+[*&]?([A-Za-z_]\w*)\s*\([^;{}()]*\)\s*(?:const)?\s*(?:[;{]|throw)')
    for dp, dn, fn in os.walk(SRV):
        for f in fn:
            if not f.lower().endswith(('.h', '.hpp', '.inl')): continue
            try: t = strip_comments(open(os.path.join(dp, f), encoding='utf-8', errors='replace').read())
            except Exception: continue
            for m in rx.finditer(t):
                rt = re.sub(r'\s+', ' ', m.group(1)).strip()
                if rt.split()[0] in KEYWORDS or rt in ('void',): continue
                METHOD_RET[m.group(2)].add(rt)
parse_method_returns()

def norm_type(t):
    if t is None: return None
    t = re.sub(r'\bconst\b|\bIN\b|\bOUT\b', '', t)
    t = re.sub(r'\s+', ' ', t).strip().rstrip('&').strip()
    for _ in range(5):
        base = t.split('::')[-1] if t.startswith(('std::', 'boost::')) is False else t
        if t in TYPEDEFS and TYPEDEFS[t] != t: t = norm_type(TYPEDEFS[t])
        else: break
    return t

def container_elem(t):
    t = norm_type(t) or ''
    m = re.match(r'(?:std::)?(?:vector|list|deque|set|multiset)\s*<\s*(.+?)\s*>\s*(?:::\s*(?:const_)?(?:reverse_)?iterator)?$', t)
    if m: return m.group(1)
    m = re.match(r'(?:std::)?(?:map|multimap)\s*<\s*(.+)>\s*(?:::\s*(?:const_)?(?:reverse_)?iterator)?$', t)
    if m:
        kv = split_top(m.group(1))
        if len(kv) == 2: return 'std::pair<%s,%s>' % (kv[0], kv[1])
    return None

def member_type(st, mem):
    st = norm_type(st)
    if st is None: return None
    if st.endswith('*'): st = st[:-1].strip()
    m = re.match(r'std::pair\s*<\s*(.+)\s*>$', st)
    if m:
        kv = split_top(m.group(1))
        if mem == 'first': return kv[0]
        if mem == 'second': return kv[1] if len(kv) > 1 else None
    seen = 0
    while st and seen < 10:
        if st in STRUCTS and mem in STRUCTS[st]: return STRUCTS[st][mem]
        st = BASES.get(st); seen += 1
    return None

def resolve(expr, scope):
    """Resolve the C++ type of an argument / fetch expression. Returns normalized type or '?'."""
    e = expr.strip()
    e = re.sub(r'^\(\s*\*\s*(\w+)\s*\)', r'\1->', e)  # (*vit).m -> vit->m  (approx)
    e = e.replace('->.', '->')
    m = re.match(r'^(?:static_cast|reinterpret_cast|const_cast)\s*<\s*(.+?)\s*>\s*\(', e)
    if m: return norm_type(m.group(1))
    m = re.match(r'^\(\s*((?:unsigned\s+)?[A-Za-z_][\w:]*)\s*\)\s*\S', e)
    if m and m.group(1) not in scope: return norm_type(m.group(1))
    if re.match(r'^-?\d+$', e): return 'int(literal)'
    if re.match(r'^L?"', e): return 'literal-string'
    m = re.match(r'^(.*)\.c_str\(\)$', e)
    if m:
        t = resolve(m.group(1), scope)
        return t if t != '?' else 'std::wstring?'
    m = re.match(r'^(?:KncUtil::)?toWideString\(', e)
    if m: return 'std::wstring'
    # KSimObject::GetUID() returns UidType (Common/SimObject.h L31); also via KBaseServer::GetKObj()->GetUID()
    if re.match(r'^(?:(?:\w+::)*\w+\(\)\s*->\s*|\w+(?:\.|->))?(?:GetUID|GetCharUID|GetCharUID_Final|GetUnitUID)\(\)$', e): return '__int64'
    if re.match(r'^(?:\w+(?:\.|->))?size\(\)$', e): return 'size_t'
    if re.match(r'^(?:[A-Za-z_]\w*::)+[A-Z][A-Z0-9_]+$', e) or re.match(r'^[A-Z][A-Z0-9_]{2,}$', e): return 'int(enum const)'
    if re.match(r'^-?\d+\.\d*f?$', e): return 'double(literal)'
    mc = re.search(r'(?:\.|->|::|^)([A-Za-z_]\w*)\s*\([^()]*\)$', e)
    if mc and not re.match(r'^(?:static_cast|reinterpret_cast|const_cast)', e):
        rts = {norm_type(x) for x in METHOD_RET.get(mc.group(1), ())}
        if len(rts) == 1: return rts.pop()
        if rts: return '?(' + '|'.join(sorted(rts)) + ')'
    # chain a.b->c[0].d
    toks = re.findall(r'(\.|->)?\s*([A-Za-z_]\w*)\s*((?:\[[^\]]*\])*)\s*(\(\s*\))?', e)
    if not toks or ''.join(t[0] + t[1] + t[2] + (t[3] or '') for t in toks).replace(' ', '') != re.sub(r'\s+', '', e):
        return '?'
    first = toks[0][1]
    if toks[0][0]: return '?'
    t = scope.get(first)
    if t is None:
        t = None
        # member of this class (m_xxx) -> unknown class context
        return '?'
    if toks[0][2]:
        t = container_elem(t) or (norm_type(t)[:-1] if norm_type(t).endswith('*') else re.sub(r'\[.*$', '', t))
    for sep, name, idx, call in toks[1:]:
        if call:
            return '?'
        if t and sep == '->' and container_elem(t):  # iterator->member
            t = container_elem(t)
        t2 = member_type(t, name)
        if t2 is None: return '?'
        t = t2
        if idx:
            t = container_elem(t) or re.sub(r'\[.*$', '', t)
    return norm_type(t) or '?'

# C++ -> SQL-ish column/param type
def sql_type(t, fmt=None):
    if fmt is not None:
        if fmt.startswith("N'"): base = 'nvarchar'
        elif fmt.startswith("'"): base = 'varchar'
        elif fmt.endswith('f'): base = 'float'
        else: base = None
    else: base = None
    if t is None or t == '?' or t.endswith('?'):
        return base or ('int?' if fmt and fmt.endswith('d') else '?')
    tt = t.replace('unsigned ', 'u').replace(' ', '')
    MAP = {'bool': 'bit', 'char': 'tinyint', 'uchar': 'tinyint', 'UCHAR': 'tinyint', 'BYTE': 'tinyint', 'byte': 'tinyint',
           'short': 'smallint', 'ushort': 'smallint', 'USHORT': 'smallint', 'WORD': 'smallint',
           'int': 'int', 'uint': 'int', 'UINT': 'int', 'long': 'int', 'ulong': 'int', 'DWORD': 'int', 'u_int': 'int', 'u_short': 'smallint', 'u_char': 'tinyint', 'ushort': 'smallint', 'UINT32': 'int', 'INT32': 'int', 'uint32': 'int', 'int32': 'int', 'UINT16': 'smallint', 'WCHAR*': 'nvarchar', 'int(literal)': 'int',
           '__int64': 'bigint', 'INT64': 'bigint', 'LONGLONG': 'bigint', 'ULONGLONG': 'bigint', 'u__int64': 'bigint', 'UINT64': 'bigint', 'longlong': 'bigint', 'time_t': 'datetime(time_t)', 'size_t': 'int',
           'float': 'real', 'double': 'float', 'std::wstring': 'nvarchar', 'wchar_t*': 'nvarchar', 'std::string': 'varchar', 'char*': 'varchar',
           'KSerBuffer': 'varbinary', 'int(enum const)': 'int', 'double(literal)': 'float', 'wchar_t': 'nchar(1)', 'literal-string': base or 'literal'}
    if tt in MAP:
        r = MAP[tt]
        if base == 'nvarchar' and r not in ('nvarchar', 'varchar'): return 'nvarchar(' + r + ')'
        return r
    if tt.startswith(('SEnum::', 'CX', 'K')) or re.match(r'^[A-Z_]+$', tt) or '::' in tt:
        return (base or 'int') + '(enum ' + t + ')' if fmt is None or fmt.endswith('d') else base
    return base or t

# ---------------------------------------------------------------- per-file scan
FUNC_HDR = re.compile(r'(?:^|\n)[ \t]*(IMPL_ON_FUNC\s*\(\s*(\w+)\s*\)|_IMPL_ON_FUNC\s*\(\s*(\w+)\s*,\s*([^)]+?)\s*\)|IMPL_ON_FUNC_NOPARAM\s*\(\s*(\w+)\s*\)|[^\n;{}#]*?\b((?:\w+::)+~?\w+)\s*\(([^;{}]*)\)\s*(?:const)?)\s*\{')

def db_kind(fname):
    b = os.path.basename(fname)
    for k, v in (('Account', 'ACCOUNT'), ('GameDB', 'GAME'), ('LogDB', 'LOG'), ('Billing', 'BILLING'), ('SMS', 'SMS'), ('Relay', 'RELAY'), ('NXWeb', 'NX_WEB')):
        if k in b: return v
    return 'OTHER'

def scope_for(hdr_params, body_before, packet_type):
    scope = {}
    if packet_type: scope['kPacket_'] = packet_type
    for p in split_top(hdr_params or ''):
        m = re.match(r'^(?:IN|OUT|const|\s)*(.+?)\s*([&*]*)\s*([A-Za-z_]\w*)(?:\s*=.*)?$', p)
        if m: scope[m.group(3)] = (m.group(1) + ('*' if '*' in m.group(2) else '')).strip()
    for m in DECL_RE.finditer(body_before):
        t, ptr, n = m.group(1), m.group(2), m.group(3)
        if t.split()[0] in KEYWORDS or t in KEYWORDS: continue
        scope[n] = t + ('*' if '*' in ptr else '')
    # BOOST_FOREACH / BOOST_TEST_FOREACH( const T& x, cont )
    for m in re.finditer(r'(?:BOOST_TEST_FOREACH|BOOST_FOREACH)\s*\(\s*(?:const\s+)?([^,()]+?)\s*&?\s*,\s*(\w+)\s*,', body_before):
        scope[m.group(2)] = m.group(1).rstrip('&').strip()          # BOOST_TEST_FOREACH( const T&, name, cont )
    for m in re.finditer(r'(?:BOOST_TEST_FOREACH|BOOST_FOREACH)\s*\(\s*(?:const\s+)?([\w:<>, ]+?)\s*&?\s+(\w+)\s*,', body_before):
        scope.setdefault(m.group(2), m.group(1))                  # BOOST_FOREACH( const T& name, cont )
    # multi-declarators: "int a, b = 0, c;"
    for m in re.finditer(r'(?:^|[;{}]\s*)((?:const\s+|unsigned\s+)*[A-Za-z_][\w:]*(?:\s*<[^;{}()]*?>)?)\s+([A-Za-z_]\w*(?:\s*=\s*[^,;()]+)?(?:\s*,\s*[*&]?\s*[A-Za-z_]\w*(?:\s*\[[^\]]*\])?(?:\s*=\s*[^,;()]+)?)+)\s*;', body_before):
        t = m.group(1)
        if t.split()[0] in KEYWORDS: continue
        for d in m.group(2).split(','):
            dm = re.match(r'\s*([*&]?)\s*([A-Za-z_]\w*)', d)
            if dm: scope.setdefault(dm.group(2), t + ('*' if dm.group(1) == '*' else ''))
    return scope

TOKEN_RE = re.compile(r"(N?\\?'%[-+0-9.]*(?:I64)?[a-zA-Z]\\?'|%[-+0-9.]*(?:I64)?[a-zA-Z])")

def parse_fmt(fmt):
    return [t.replace("\\'", "'") for t in TOKEN_RE.findall(fmt)]

def fmt_items(fmt):
    """Split a format string into SQL argument items: ('tok', token) or ('lit', literal)."""
    f = fmt.replace("\\'", "'")
    items = []; cur = ''; q = False
    for ch in f:
        if ch == "'": q = not q
        if ch == ',' and not q: items.append(cur.strip()); cur = ''
        else: cur += ch
    if cur.strip() or items: items.append(cur.strip())
    out = []
    for it in items:
        toks = TOKEN_RE.findall(it)
        if toks: out.append(('tok', toks[0].replace("\\'", "'"), it))
        elif it: out.append(('lit', it, it))
    return out

# only files compiled by the HK build: VS2003 *_2003.vcproj, configuration Release_HK (defines SERV_COUNTRY_HK)
COMPILED = set()
def _vcproj_files(proj, conf='Release_HK|Win32'):
    vp = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'KncWX2Server', proj, proj + '_2003.vcproj')
    if not os.path.exists(vp): return
    t = open(vp, 'rb').read().decode('cp949', 'replace')
    for fm in re.finditer(r'<File\s+RelativePath="([^"]+)"\s*(/>|>(.*?)</File>)', t, re.S):
        path, body = fm.group(1), fm.group(3) or ''
        fc = re.search(r'<FileConfiguration\s+Name="' + re.escape(conf) + r'"([^>]*)', body)
        if fc and re.search(r'ExcludedFromBuild="TRUE"', fc.group(1), re.I): continue
        yield os.path.normpath(os.path.join('KncWX2Server', proj, path.replace('\\', '/'))).lower()
for proj in ('LoginServer', 'ChannelServer', 'CenterServer', 'GameServer', 'GlobalServer'):
    COMPILED.update(_vcproj_files(proj))
SKIPPED = []
sites = []
for dp, dn, fn in os.walk(SRV):
    for f in sorted(fn):
        if not f.endswith('.cpp'): continue
        path = os.path.join(dp, f)
        raw = open(path, encoding='utf-8', errors='replace').read()
        if 'exec dbo.' not in raw and 'DO_QUERY' not in raw: continue
        rel = os.path.relpath(path, ROOT)
        if COMPILED and os.path.normpath(rel).lower() not in COMPILED:
            SKIPPED.append(rel); continue
        s = strip_comments(raw); ms = mask_strings(s)
        # function spans
        funcs = []
        for m in FUNC_HDR.finditer(ms):
            ob = m.end() - 1
            cb = match_paren(ms, ob, '{', '}')
            if cb < 0: continue
            hdr = s[m.start():m.end()]
            if m.group(2): name, ptype, params = m.group(2), 'K' + m.group(2), None
            elif m.group(3): name, ptype, params = m.group(3), m.group(4).strip(), None
            elif m.group(5): name, ptype, params = m.group(5), None, None
            else: name, ptype, params = m.group(6), None, s[m.start(7):m.end(7)] if m.group(7) is not None else ''
            if re.match(r'^(if|while|for|switch)$', name.split('::')[-1]): continue
            funcs.append((ob, cb, name, ptype, params))
        # query call sites
        calls = []
        for m in re.finditer(r'\b(DO_QUERY_NO_PROFILE|DO_QUERY_NO_ARG|DO_QUERY)\s*\(', ms):
            op = m.end() - 1; cp = match_paren(ms, op)
            if cp < 0: continue
            calls.append((m.start(), cp + 1, m.group(1), s[op+1:cp]))
        for m in re.finditer(r'(\w+)\s*=\s*L"exec dbo\.(\w+) ?"', s):
            calls.append((m.start(), m.end(), 'HANDBUILT', m.group(2) + '\x00' + m.group(1)))
        calls.sort()
        for idx, (cs, ce, kind, inner) in enumerate(calls):
            fx = next((fx for fx in funcs if fx[0] < cs < fx[1]), None)
            fstart, fend, fname, ptype, params = fx if fx else (0, len(s), '?', None, None)
            nxt = next((c[0] for c in calls[idx+1:] if c[0] < fend), fend)
            line = s.count('\n', 0, cs) + 1
            scope = scope_for(params, s[fstart:cs], ptype)
            site = OrderedDict(sp=None, file=rel, line=line, func=fname, packet=ptype, db=db_kind(f), kind=kind, params=[], fetch=[], notes=[])
            if kind == 'HANDBUILT':
                sp, var = inner.split('\x00')
                site['sp'] = sp
                seg = s[ce:nxt]
                for am in re.finditer(re.escape(var) + r'\s*\+=\s*boost::str\(\s*boost::wformat\(\s*L"([^"]*)"\s*\)\s*((?:%\s*[^;]+?)?)\s*\)\s*;', seg):
                    loop = 'loop' if re.search(r'\bfor\s*\(', seg[max(0, am.start()-300):am.start()]) else ''
                    scope = scope_for(params, s[fstart:ce + am.start()], ptype)
                    args = [a for a in split_top(am.group(2), '%') if a]
                    for tok, a in zip(parse_fmt(am.group(1)), args):
                        ty = resolve(a, scope)
                        site['params'].append(OrderedDict(fmt=tok, expr=a, ctype=ty, sql=sql_type(ty, tok), repeat=bool(loop)))
                site['notes'].append('hand-built query string (+= per element)')
                scan_from = ce
            else:
                parts = split_top(inner)
                q = concat_literals(parts[0]) or parts[0]
                mm = re.match(r'\s*exec\s+(?:dbo\.)?((?:\w+\.dbo\.)?\w+)', q)
                site['sp'] = mm.group(1) if mm else q
                if kind != 'DO_QUERY_NO_ARG' and len(parts) >= 3:
                    fmt = concat_literals(parts[1])
                    if fmt == '' and mm and TOKEN_RE.search(q[mm.end():]):
                        fmt = q[mm.end():].strip(); site['notes'].append('format tokens embedded in query literal')
                    if fmt is None: site['notes'].append('non-literal format: ' + parts[1])
                    args = [a for a in split_top(','.join(parts[2:]), '%') if a]
                    items = fmt_items(fmt or '')
                    ntok = sum(1 for it in items if it[0] == 'tok')
                    if ntok != len(args): site['notes'].append('fmt/arg count mismatch %d/%d' % (ntok, len(args)))
                    ai = 0
                    for it in items:
                        if it[0] == 'lit':
                            lit = it[1]
                            site['params'].append(OrderedDict(fmt=lit, expr=None, ctype='literal', sql=('nvarchar' if lit.startswith("N'") else 'varchar' if lit.startswith("'") else 'int' if re.match(r'^-?\d+$', lit) else 'literal'), literal=lit))
                            continue
                        a = args[ai] if ai < len(args) else None; ai += 1
                        ty = resolve(a, scope) if a else '?'
                        site['params'].append(OrderedDict(fmt=it[1], expr=a, ctype=ty, sql=sql_type(ty, it[1])))
                    for a in args[ai:]:
                        site['params'].append(OrderedDict(fmt=None, expr=a, ctype=resolve(a, scope), sql='?'))
                scan_from = ce
            # fetch groups
            seg = s[scan_from:nxt]; mseg = ms[scan_from:nxt]
            groups = []; cur = None
            for fm in re.finditer(r'\b(BeginFetch|Fetch)\s*\(\s*\)|\bFETCH_DATA(?:_PTR)?\s*\(', mseg):
                if fm.group(1):
                    cur = OrderedDict(mode='single' if fm.group(1) == 'BeginFetch' else 'rows', cols=[]); groups.append(cur)
                else:
                    op = fm.end() - 1; cp = match_paren(mseg, op)
                    body = seg[op+1:cp]
                    if fm.group(0).startswith('FETCH_DATA_PTR'): body = body.split(',', 1)[1] if ',' in body else body
                    if cur is None:
                        cur = OrderedDict(mode='?', cols=[]); groups.append(cur)
                    fscope = scope_for(params, s[fstart:scan_from + fm.start()], ptype)
                    for v in [x.strip() for x in body.split('>>') if x.strip()]:
                        ty = resolve(v, fscope)
                        cur['cols'].append(OrderedDict(expr=v, ctype=ty, sql=sql_type(ty)))
            site['fetch'] = [g for g in groups if g['cols']] or ([{'mode': groups[0]['mode'], 'cols': []}] if groups else [])
            sites.append(site)

# ---------------------------------------------------------------- merge hand-built strings with their executing DO_QUERY_NO_ARG(var.c_str())
merged = []
for st in sites:
    m = re.match(r'^(\w+)\.c_str\(\)$', st['sp'] or '') if st['kind'] == 'DO_QUERY_NO_ARG' else None
    if m:
        hb = [h for h in sites if h['kind'] == 'HANDBUILT' and h['file'] == st['file'] and h['func'] == st['func'] and h['line'] < st['line']]
        if hb:
            h = hb[-1]
            h['fetch'] = st['fetch']; h['notes'].append('executed by DO_QUERY_NO_ARG at line %d' % st['line'])
            continue
    merged.append(st)
sites = merged

# ---------------------------------------------------------------- HK liveness: thread class created by CreateDBThread for a DC_* that the HK config AddDB()s
REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
LIVE_CLASSES = {}   # class -> (server, DC, dsn, threads)
for proj, main, cfg in (('LoginServer', 'LoginServer.cpp', 'config_lg'), ('ChannelServer', 'ChannelServer.cpp', 'config_ch'),
                        ('CenterServer', 'CnServer.cpp', 'config_cn'), ('GameServer', 'GameServer.cpp', 'config_gs'),
                        ('GlobalServer', 'GlobalServer.cpp', 'config_gb')):
    src = open(os.path.join(SRV, proj, main), encoding='cp949', errors='replace').read() if os.path.exists(os.path.join(SRV, proj, main)) else ''
    body = re.search(r'KThread\*\s*CreateDBThread\s*\(.*?\n\}', strip_comments(src), re.S)
    dc2cls = {}
    if body:
        for m in re.finditer(r'case\s+KDBLayer::(DC_\w+)\s*:\s*return\s+new\s+(\w+)', body.group(0)): dc2cls[m.group(1)] = m.group(2)
    cf = os.path.join(REPO, 'KncWX2Server', proj, 'config', 'TW', cfg + '_HK_SERVICE.lua')
    lua = re.sub(r'--\[\[.*?\]\]|--[^\n]*', '', open(cf, encoding='utf-8-sig', errors='replace').read(), flags=re.S) if os.path.exists(cf) else ''
    for m in re.finditer(r"DBLayer:AddDB\(\s*(DC_\w+)\s*,\s*'([^']+)'\s*,\s*(\d+)", lua):
        if m.group(1) in dc2cls: LIVE_CLASSES[dc2cls[m.group(1)]] = (proj, m.group(1), m.group(2), int(m.group(3)))
LIVE_FILES = {cls[1:] + '.cpp': v for cls, v in LIVE_CLASSES.items()}
for st in sites:
    v = LIVE_FILES.get(os.path.basename(st['file']))
    st['hk_live'] = bool(v)
    if v: st['dsn'] = v[2]

# ---------------------------------------------------------------- aggregate per SP
sigs = OrderedDict()
for st in sorted(sites, key=lambda x: (x['sp'].lower(), x['file'], x['line'])):
    g = sigs.setdefault(st['sp'], OrderedDict(sp=st['sp'], db=set(), hk_live=False, dsn=set(), sites=[], params=None, results=None, variants=0))
    g['db'].add(st['db']); g['hk_live'] |= st['hk_live']; g['dsn'] |= {st['dsn']} if st.get('dsn') else set(); g['sites'].append('%s:%d' % (st['file'], st['line']))
    psig = [p['sql'] for p in st['params']]
    rsig = [[c['sql'] for c in grp['cols']] for grp in st['fetch']]
    if g['params'] is None:
        g['params'] = st['params']; g['results'] = st['fetch']
    else:
        if psig != [p['sql'] for p in g['params']] or rsig != [[c['sql'] for c in grp['cols']] for grp in g['results']]:
            g['variants'] += 1
            # prefer the variant with more resolved info
            def score(ps, fs): return sum(1 for p in ps if '?' not in p['sql']) + sum(1 for grp in fs for c in grp['cols'] if '?' not in c['sql'])
            if score(st['params'], st['fetch']) > score(g['params'], g['results']):
                g['params'] = st['params']; g['results'] = st['fetch']
for g in sigs.values(): g['db'] = sorted(g['db']); g['dsn'] = sorted(g['dsn'])

json.dump(sites, open(OUT_SITES, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
json.dump(list(sigs.values()), open(OUT_SIGS, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# ---------------------------------------------------------------- stats
np = sum(len(s['params']) for s in sites); npu = sum(1 for s in sites for p in s['params'] if '?' in p['sql'])
nc = sum(len(g['cols']) for s in sites for g in s['fetch']); ncu = sum(1 for s in sites for g in s['fetch'] for c in g['cols'] if '?' in c['sql'])
print('skipped (not in *_2003.vcproj Release_HK):', SKIPPED)
print('call sites', len(sites), 'distinct SPs', len(sigs))
print('params', np, 'unresolved', npu, '| result cols', nc, 'unresolved', ncu)
print('sites with notes', sum(1 for s in sites if s['notes']))
print('HK live thread classes', {k: v[1:] for k, v in sorted(LIVE_CLASSES.items())})
print('HK live: sites', sum(1 for x in sites if x['hk_live']), 'SPs', sum(1 for g in sigs.values() if g['hk_live']))
print('SPs with differing call variants', sum(1 for g in sigs.values() if g['variants']))
print('by db', dict(sorted(defaultdict(int, {k: sum(1 for g in sigs.values() if k in g['db']) for k in set(d for g in sigs.values() for d in g['db'])}).items())))
