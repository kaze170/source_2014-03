#!/usr/bin/env python3
"""Show the HK-active C++ handler code around each call of a stored procedure (D4 helper).

usage: sp_context.py [--defs server_defines_hk.h] [--window N|0] [--raw] SP [SP...]  > out.md
       (--window: lines from each call to the next query, default 45; 0 = whole function)
       sp_context.py --list FILE   (one SP name per line)

For every call site listed in data/db_sp_signatures_hk.json the source file is
run through unifdef.py with the HK server macro dump, then the enclosing
function (IMPL_ON_FUNC / _IMPL_ON_FUNC / Class::Method) is printed with
comments, START_LOG/LOG_SUCCESS chains and blank lines removed (unless --raw).
Line numbers refer to the original repo file (unifdef keep_lines mode).
Call sites are located by searching the SP name in each file listed in the
signature json (its stored line numbers are post-preprocessing and not used).
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
import unifdef  # noqa: E402

_cache = {}


def active_lines(path, defs):
    if path not in _cache:
        text = unifdef.load_text(os.path.join(ROOT, path)).replace('\r\n', '\n')
        out = unifdef.process(text, defs, keep_lines=True)
        _cache[path] = strip_comments_keep_lines(out.split('\n'))
    return _cache[path]


def strip_comments_keep_lines(lines):
    """Remove // and /* */ comments, keeping one output line per input line."""
    res, inblk = [], False
    for l in lines:
        o, i = '', 0
        while i < len(l):
            if inblk:
                j = l.find('*/', i)
                if j < 0:
                    i = len(l)
                    break
                inblk, i = False, j + 2
                continue
            if l.startswith('//', i):
                break
            if l.startswith('/*', i):
                inblk, i = True, i + 2
                continue
            if l[i] == '"':
                j = i + 1
                while j < len(l) and l[j] != '"':
                    j += 2 if l[j] == '\\' else 1
                o += l[i:j + 1]
                i = j + 1
                continue
            o += l[i]
            i += 1
        res.append(o.rstrip())
    return res


FUNC_RE = re.compile(r'^(_?IMPL_ON_FUNC\w*\s*\(|[A-Za-z_][\w:<>,\s\*&]*::~?\w+\s*\()')


def enclosing_function(lines, idx):
    s = idx
    while s > 0 and not FUNC_RE.match(lines[s]):
        s -= 1
    depth, started, e = 0, False, s
    for k in range(s, len(lines)):
        for ch in lines[k]:
            if ch == '{':
                depth += 1
                started = True
            elif ch == '}':
                depth -= 1
        if started and depth <= 0:
            e = k
            break
    return s, e


LOG_START = re.compile(r'^\s*(START_LOG|LOG_SUCCESS|LOG_FAIL|START_LOG_WITH_NAME|CTIME_LOG)\b')


def compress(seg):
    out, inlog = [], False
    for no, l in seg:
        if inlog:
            if 'END_LOG' in l or l.rstrip().endswith(';'):
                inlog = False
            continue
        if LOG_START.match(l):
            if 'END_LOG' not in l and not l.rstrip().endswith(';'):
                inlog = True
            continue
        if not l.strip():
            continue
        out.append((no, l))
    return out


def main(argv):
    defs_path = os.path.join(ROOT, '_rewrite', 'data', 'server_defines_hk.h')
    raw = False
    window = 45
    names = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--defs':
            defs_path = argv[i + 1]
            i += 2
            continue
        if a == '--window':
            window = int(argv[i + 1])
            i += 2
            continue
        if a == '--raw':
            raw = True
        elif a == '--list':
            names += open(argv[i + 1]).read().split()
            i += 2
            continue
        else:
            names.append(a)
        i += 1
    if not names:
        print(__doc__)
        return 2
    defs = unifdef.load_defs(defs_path)
    sig = {x['sp']: x for x in json.load(open(os.path.join(ROOT, '_rewrite', 'data', 'db_sp_signatures_hk.json')))}
    for n in names:
        print('## %s\n' % n)
        x = sig.get(n)
        if not x:
            print('(not in db_sp_signatures_hk.json)\n')
            continue
        print('params: ' + ', '.join('%s %s' % (p['sql'], p['expr']) for p in x['params']))
        for r in x['results']:
            print('result(%s): ' % r['mode'] + ', '.join('%s %s' % (c['sql'], c['expr']) for c in r['cols']))
        seen = set()
        pat = re.compile(r'\b%s\b' % re.escape(n))
        files = []
        for site in x['sites']:
            f = site.rsplit(':', 1)[0]
            if f not in files:
                files.append(f)
        for path in files:
            lines = active_lines(path, defs)
            hits = [k for k, l in enumerate(lines) if pat.search(l)]
            if not hits:
                print('\n### %s — no active reference in HK build\n' % path)
            for ln in hits:
                s, e = enclosing_function(lines, ln)
                if window:
                    # header line + [call .. next query / function end], at most `window` code lines
                    q = ln
                    while q > s and not re.search(r'DO_QUERY|\bSP_|BEGIN_FETCH|CALL_SP|L"exec', lines[q]) and ln - q < 8:
                        q -= 1
                    seg = compress(list(zip(range(q + 1, e + 2), lines[q:e + 1])))
                    cut = []
                    for k, (no, l) in enumerate(seg):
                        if k > 0 and re.search(r'DO_QUERY|L"exec dbo\.', l) and no > ln + 1:
                            break
                        cut.append((no, l))
                        if len(cut) >= window:
                            cut.append((0, '      ...'))
                            break
                    seg = [(s + 1, lines[s])] + ([(0, '      ...')] if q > s + 1 else []) + cut
                    key = (path, ln)
                else:
                    key = (path, s)
                    seg = list(zip(range(s + 1, e + 2), lines[s:e + 1]))
                    if not raw:
                        seg = compress(seg)
                if key in seen:
                    continue
                seen.add(key)
                print('\n### %s:%d (function L%d–L%d)\n\n```cpp' % (path, ln + 1, s + 1, e + 1))
                for no, l in seg:
                    print(('%5d %s' % (no, l.replace('\t', '    '))) if no else l)
                print('```')
        print()
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
