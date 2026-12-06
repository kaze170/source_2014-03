#!/usr/bin/env python3
"""sp_flow.py — 列出一組 handler（含其遞迴呼叫的同類別成員函式）在 HK 編譯條件下實際執行的 SP。

用法：
  sp_flow.py [--defs server_defines_hk.h] [--tsv] ENTRY...
  sp_flow.py --list entries.txt [--md]   # --md：輸出含參數／結果欄位的 markdown 表

ENTRY 格式：`相對路徑:行號`（函式內任一行），或 `相對路徑:函式名`（例如
`KncWX2Server/GameServer/GSGameDBThread.cpp:Query_SelectUnit`、
`...GSGameDBThread.cpp:DBE_GAME_CREATE_UNIT_REQ`）。

遞迴規則：函式本體中出現 `Query_\\w+(`、`Get\\w+(`、`m_kSP.\\w+(` 而且在同一檔案
（或 Common/ODBC/StoredProcedure.cpp）中找得到定義者，就展開。
輸出每個 SP 的第一個出現位置（原始行號；使用 unifdef keep_lines，與原檔一致）、
所屬函式與是否有 repo SQL（stored_procs_in_dbproject.txt）。
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sp_context  # noqa: E402
import unifdef  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DATA = os.path.join(ROOT, '_rewrite', 'data')
SPROC = 'KncWX2Server/Common/ODBC/StoredProcedure.cpp'

EXEC_RE = re.compile(r'exec\s+(?:dbo\.)?(\w+)', re.I)
CALL_RE = re.compile(r'(?:m_kSP\s*\.\s*)?\b((?:Query_|Get)\w+)\s*\(')

_cache = {}


def lines_of(path, defs):
    if path not in _cache:
        raw = sp_context.active_lines(os.path.join(ROOT, path), defs)
        _cache[path] = sp_context.strip_comments_keep_lines(raw)
    return _cache[path]


def func_index(path, defs):
    """name -> start line idx (definitions only)."""
    L = lines_of(path, defs)
    idx = {}
    for i, l in enumerate(L):
        if not sp_context.FUNC_RE.match(l):
            continue
        m = re.match(r'^_?IMPL_ON_FUNC\w*\s*\(\s*(\w+)', l)
        if m:
            idx.setdefault(m.group(1), i)
            continue
        m = re.search(r'::(~?\w+)\s*\(', l)
        if m:
            idx.setdefault(m.group(1), i)
    return idx


def resolve(entry, defs):
    path, _, where = entry.rpartition(':')
    L = lines_of(path, defs)
    if where.isdigit():
        i = int(where) - 1
    else:
        fi = func_index(path, defs)
        if where not in fi:
            raise SystemExit(f'找不到函式 {where} in {path}')
        i = fi[where]
    s, e = sp_context.enclosing_function(L, i)
    return path, s, e


def walk(entries, defs):
    seen_funcs = set()
    out = []  # (sp, path, line, funcname)
    seen_sp = set()
    stack = [resolve(x, defs) for x in entries]
    while stack:
        path, s, e = stack.pop(0)
        if (path, s) in seen_funcs:
            continue
        seen_funcs.add((path, s))
        L = lines_of(path, defs)
        head = L[s].strip()
        m = re.match(r'^_?IMPL_ON_FUNC\w*\s*\(\s*(\w+)', head) or re.search(r'::(~?\w+)\s*\(', head)
        fname = m.group(1) if m else head[:40]
        for k in range(s + 1, e + 1):
            for mm in EXEC_RE.finditer(L[k]):
                sp = mm.group(1)
                if sp not in seen_sp:
                    seen_sp.add(sp)
                    out.append((sp, path, k + 1, fname))
            for mm in CALL_RE.finditer(L[k]):
                callee = mm.group(1)
                for p in (path, SPROC):
                    fi = func_index(p, defs)
                    if callee in fi:
                        cs, ce = sp_context.enclosing_function(lines_of(p, defs), fi[callee])
                        stack.append((p, cs, ce))
                        break
    return out


def _short(expr):
    if expr is None:
        return '?'
    expr = re.sub(r'^(kPacket_?|kAck|kReq|kInfo|kPacket\.m_kUserAuthAck)\.', '', expr)
    return expr.replace('m_kUnitInfo.', '').replace('m_kAccountInfo.', '')


def print_md(res, src):
    import json
    sig = {e['sp']: e for e in json.load(open(os.path.join(DATA, 'db_sp_signatures_hk.json'), encoding='utf-8'))}
    print('| # | SP | repo SQL | 首次呼叫 | 參數 | 結果 |')
    print('|---|---|---|---|---|---|')
    for n, (sp, path, line, fn) in enumerate(res, 1):
        e = sig.get(sp)
        if e:
            ps = ', '.join(f"{p['sql']} `{_short(p['expr'])}`" for p in e['params']) or '—'
            rs = []
            for r in e['results']:
                cols = ', '.join(f"{c['sql']} `{_short(c['expr'])}`" for c in r['cols'])
                rs.append(f"{r['mode']}: {cols}")
            rr = '<br>'.join(rs) or '—'
        else:
            ps = rr = '（json 無）'
        tag = '有' if sp in src else '—'
        print(f'| {n} | `{sp}` | {tag} | {os.path.basename(path)}:{line} `{fn}` | {ps} | {rr} |')


def main(argv):
    defs_path = os.path.join(DATA, 'server_defines_hk.h')
    tsv = False
    md = False
    entries = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--defs':
            defs_path = argv[i + 1]
            i += 2
            continue
        if a == '--tsv':
            tsv = True
        elif a == '--md':
            md = True
        elif a == '--list':
            with open(argv[i + 1], encoding='utf-8') as f:
                entries += [x.split('#')[0].strip() for x in f if x.split('#')[0].strip()]
            i += 2
            continue
        else:
            entries.append(a)
        i += 1
    defs = unifdef.load_defs(defs_path)
    src = set(open(os.path.join(DATA, 'stored_procs_in_dbproject.txt'), encoding='utf-8').read().split())
    res = walk(entries, defs)
    if md:
        print_md(res, src)
        return
    for sp, path, line, fn in res:
        tag = 'SQL' if sp in src else 'nosrc'
        if tsv:
            print(f'{sp}\t{tag}\t{path}:{line}\t{fn}')
        else:
            print(f'{sp:45s} {tag:5s} {os.path.basename(path)}:{line} ({fn})')


if __name__ == '__main__':
    main(sys.argv[1:])
