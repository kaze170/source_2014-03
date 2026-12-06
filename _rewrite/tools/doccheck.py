#!/usr/bin/env python3
"""doccheck.py — _rewrite/docs 的自動交叉驗證（E3）。

檢查項目（每一項輸出 `KIND\\tdoc:line\\tdetail`，最後印統計）：
  LINK     markdown 相對連結指向不存在的檔案
  XREF     「NN §a.b」或同文件「§a.b」找不到對應的編號標題
  ITEM     「99 X12」指向 99 中不存在的項目
  ERR      `ERR_*` 不在 NetError 表（data/neterror_hk.tsv）
  EVENT    事件名稱（EGS_/ECH_/ELG_/DBE_/ETR_/ERM_/ELOG_/ECN_/EGB_/ENX_ … _REQ/_ACK/_NOT）不在 eventids_hk.tsv
  SP       SP 名稱（gup_/mup_/lup_/P_[A-Z]…）不在 stored_procs_used_hk.txt / stored_procs_in_dbproject.txt
  SRCFILE  引用的原始碼檔名在 repo 找不到
  SRCLINE  行號超過檔案行數
  SRCBASE  （--ctx）只在另一棵樹（repo 原檔／hksrc）對得上：文件開頭宣告的行號基準與實際不符
  SRCCTX   （--ctx）同一句中的識別字沒有出現在引用行 ±W 行內（啟發式，只當提示）

用法：doccheck.py [--ctx] [--window N] [--only KIND,...] [docs...]
沒有指定 docs 時檢查 00–13、99（不含自動產生的 ref_*）。
行號基準：文件開頭 12 行提到 hksrc／展開樹 → 以 /tmp/hksrc（mk_country_tree.py 產生，可用 DOCCHECK_HKSRC 改路徑）為準，
否則以 repo 原檔為準；單一引用前 40 字元內寫「hksrc」或「repo」可覆寫。結束碼：有 SRCCTX／SRCBASE 以外的問題時為 1。
"""
import collections
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
DOCS = os.path.join(ROOT, '_rewrite', 'docs')
DATA = os.path.join(ROOT, '_rewrite', 'data')
SKIP_DIRS = {'.git', '_rewrite', 'node_modules'}
# 文件中定義過的簡稱（12 §7／§8）
ALIASES = {'lm.cpp': 'ktdglinemap.cpp', 'lm.h': 'ktdglinemap.h',
           'ps.cpp': 'ktdgparticlesystem.cpp', 'ps.h': 'ktdgparticlesystem.h',
           'mp.cpp': 'ktdgxmeshplayer.cpp', 'mp.h': 'ktdgxmeshplayer.h'}
# 已確認的例外：(kind, 名稱) → 理由
IGNORE = {
    ('EVENT', 'EGS_JOIN_FIELD_REQ'): '文件明寫原版沒有這個事件',
    ('SP', 'gup_get_tool_login_history'): '文件明寫 HK 沒有呼叫',
}
SRC_EXT = ('.cpp', '.h', '.lua', '.inl', '.c', '.hpp', '.ini', '.sql', '.fx')


def load_set(path, col=None, sep='\t'):
    out = set()
    if not os.path.exists(path):
        return out
    with open(path, encoding='utf-8') as f:
        for line in f:
            line = line.rstrip('\n')
            if not line or line.startswith('#'):
                continue
            parts = line.split(sep)
            if col is None:
                out.add(line.strip())
            elif len(parts) > col:
                out.add(parts[col])
    return out


HKSRC = os.environ.get('DOCCHECK_HKSRC', '/tmp/hksrc')


def index_sources(root=ROOT):
    idx = collections.defaultdict(list)
    if not os.path.isdir(root):
        return idx
    for dp, dns, fns in os.walk(root):
        dns[:] = [d for d in dns if d not in SKIP_DIRS]
        for fn in fns:
            if fn.lower().endswith(SRC_EXT):
                idx[fn.lower()].append(os.path.join(dp, fn))
    return idx


_line_cache = {}


def file_lines(path):
    if path not in _line_cache:
        raw = open(path, 'rb').read()
        for enc in ('utf-8-sig', 'cp949', 'cp1252'):
            try:
                txt = raw.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            txt = raw.decode('cp949', 'replace')
        _line_cache[path] = txt.split('\n')
    return _line_cache[path]


HEAD_RE = re.compile(r'^(#{1,6})\s+(.*)$')
NUM_RE = re.compile(r'^(?:[A-Z]\.\s*)?(\d+(?:\.\d+)*)[.\s]')


def doc_sections(path):
    secs = set()
    in_code = False
    for line in open(path, encoding='utf-8'):
        if line.startswith('```'):
            in_code = not in_code
        if in_code:
            continue
        m = HEAD_RE.match(line)
        if not m:
            continue
        t = m.group(2).strip()
        m2 = NUM_RE.match(t + ' ')
        if m2:
            secs.add(m2.group(1))
    return secs


def doc_items(path):
    items = set()
    for line in open(path, encoding='utf-8'):
        m = re.match(r'^\|\s*([A-Z]\d+(?:-[a-z])?)\s*\|', line)
        if m:
            items.add(m.group(1))
        for m in re.finditer(r'\b(U\d+)\b', line):
            items.add(m.group(1))
    return items


EVENT_RE = re.compile(r'\b(E(?:GS|CH|LG|TR|RM|LOG|CN|GB|NX|SR|PK|GASH|CS|SG|R|GL)_[A-Z0-9_]+?_(?:REQ|ACK|NOT))\b|\b(DBE_[A-Z0-9_]+)\b')
ERR_RE = re.compile(r'`(ERR_[A-Z0-9_]+)`')
SP_RE = re.compile(r'`((?:gup|mup|lup)_\w+|P_[A-Z][A-Za-z0-9]*_\w+|EBP_\w+)`')
SRC_RE = re.compile(r'([A-Za-z0-9_]+\.(?:cpp|h|lua|inl|ini|fx))`?\s*(?:L|:)\s*(\d+)(?:\s*[-–]\s*L?(\d+))?')
IDENT_RE = re.compile(r'`([A-Za-z_][A-Za-z0-9_:]{3,})(?:\(|`)')


def main(argv):
    ctx = '--ctx' in argv
    window = 15
    only = None
    docs = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--window':
            window = int(argv[i + 1]); i += 2; continue
        if a == '--only':
            only = set(argv[i + 1].split(',')); i += 2; continue
        if not a.startswith('--'):
            docs.append(a)
        i += 1
    if not docs:
        docs = sorted(os.path.join(DOCS, f) for f in os.listdir(DOCS)
                      if re.match(r'^\d\d_.*\.md$', f))
    all_docs = {f[:2]: os.path.join(DOCS, f) for f in os.listdir(DOCS) if re.match(r'^\d\d_.*\.md$', f)}
    secs = {k: doc_sections(v) for k, v in all_docs.items()}
    items99 = doc_items(all_docs['99'])
    errs = load_set(os.path.join(DATA, 'neterror_hk.tsv'), col=1)
    events = load_set(os.path.join(DATA, 'eventids_hk.tsv'), col=1)
    sps = load_set(os.path.join(DATA, 'stored_procs_used_hk.txt')) | load_set(os.path.join(DATA, 'stored_procs_in_dbproject.txt'))
    src = index_sources()
    hk = index_sources(HKSRC)  # mk_country_tree.py <repo> /tmp/hksrc hk 產生；不存在時只用 repo
    cnt = collections.Counter()

    def out(kind, where, detail):
        if only and kind not in only:
            return
        if (kind, detail.split()[0]) in IGNORE:
            return
        cnt[kind] += 1
        print(f'{kind}\t{where}\t{detail}')

    for path in docs:
        name = os.path.basename(path)
        me = name[:2]
        head = ''.join(open(path, encoding='utf-8').readlines()[:12])
        base_hk = bool(re.search(r'hksrc|展開樹|展開後', head))
        trees = [hk, src] if base_hk else [src, hk]
        in_code = False
        for ln, line in enumerate(open(path, encoding='utf-8'), 1):
            if line.startswith('```'):
                in_code = not in_code
                continue
            where = f'{name}:{ln}'
            # links
            for m in re.finditer(r'\]\(([^)#\s]+)(#[^)]*)?\)', line):
                tgt = m.group(1)
                if tgt.startswith('http'):
                    continue
                if not os.path.exists(os.path.normpath(os.path.join(os.path.dirname(path), tgt))):
                    out('LINK', where, tgt)
            if in_code:
                continue
            # cross refs: "NN §a.b" / "NN（§a）" / bare "§a.b"
            # 同一行內沒寫文件編號的 § 沿用前面最近一次出現的文件（"09 §12.1、§12.7"、"[09](09_x.md) §3"）
            marks = [(m.start(), m.group(1) or m.group(2)) for m in re.finditer(r'(?<![\d.§])(\d\d)\s*[§（(]|\b(\d\d)_[A-Za-z]\w*\.md', line)]
            for m in re.finditer(r'(?:(?<![\d.])(\d\d)\s*)?§\s*(\d+(?:\.\d+)*)', line):
                d = m.group(1)
                s = m.group(2)
                if not d:
                    # 候選：前面最近的文件 → 本文件 → 表格列最後一欄的文件編號（99 的「文件」欄）
                    prev = [x for x in marks if x[0] < m.start()]
                    cand = ([prev[-1][1]] if prev else []) + [me]
                    last = re.findall(r'\|\s*(\d\d)(?:[、,／/ ]+\d\d)*\s*\|\s*$', line)
                    if last:
                        cand.append(last[-1])
                    d = next((c for c in cand if c in secs and s in secs[c]), cand[0])
                if d not in secs:
                    continue
                if s not in secs[d] and s.split('.')[0] not in secs[d]:
                    out('XREF', where, f'{d} §{s}')
                elif s not in secs[d]:
                    out('XREF', where, f'{d} §{s}（只有 §{s.split(".")[0]}）')
            for m in re.finditer(r'\b99\s+([A-F]\d+(?:-[a-z])?|U\d+)\b', line):
                if m.group(1) not in items99:
                    out('ITEM', where, m.group(1))
            for m in ERR_RE.finditer(line):
                if m.group(1) not in errs:
                    out('ERR', where, m.group(1))
            for m in EVENT_RE.finditer(line):
                e = m.group(1) or m.group(2)
                if e.endswith('_') or '*' in e:
                    continue
                if e not in events:
                    out('EVENT', where, e)
            for m in SP_RE.finditer(line):
                sp = m.group(1)
                if sp.endswith('_') or '*' in sp:
                    continue
                if sp not in sps:
                    out('SP', where, sp)
            for m in SRC_RE.finditer(line):
                fn, a, b = m.group(1), int(m.group(2)), m.group(3)
                key = ALIASES.get(fn.lower(), fn.lower())
                if not src.get(key) and fn.lower().endswith('.lua'):
                    continue  # client Lua 在 KOM 內（不在 repo），行號無法在這裡檢查
                if not src.get(key):
                    out('SRCFILE', where, fn)
                    continue
                last = int(b) if b else a
                # 單一引用可以覆寫文件基準：檔名前 40 字元內最後出現的「hksrc」或「repo」
                pre = line[max(0, m.start() - 40): m.start()]
                tags = [(pre.rfind('hksrc'), 'hk'), (pre.rfind('repo'), 'repo')]
                pos, tag = max(tags)
                tr = trees
                if pos >= 0:
                    tr = [hk, src] if tag == 'hk' else [src, hk]
                if not tr[0].get(key):
                    tr = [src, hk]  # hksrc 只含 .cpp/.h/.inl
                prim = tr[0][key]
                n = max(len(file_lines(c)) for c in prim)
                if last > n:
                    out('SRCLINE', where, f'{fn} L{last} > {n}' + ('（hksrc）' if prim is not src.get(key) else ''))
                    continue
                if ctx:
                    # 只取引用位置前後 100 字元內的識別字
                    seg_txt = line[max(0, m.start() - 100): m.end() + 100]
                    ids = [x for x in IDENT_RE.findall(seg_txt) if x.lower() != fn.lower() and not x.endswith(('.cpp', '.h'))
                           and len(x.split('::')[-1]) >= 6]
                    if not ids:
                        continue

                    def hit(cands):
                        for c in cands or []:
                            L = file_lines(c)
                            seg = '\n'.join(L[max(0, a - 1 - window): min(len(L), last + window)])
                            if any(x.split('::')[-1] in seg for x in ids):
                                return True
                        return False
                    if hit(tr[0].get(key)):
                        continue
                    if hit(tr[1].get(key)):
                        out('SRCBASE', where, f'{fn} L{a}: 只在{"hksrc" if tr[0] is src else "repo 原檔"}對得上（文件宣告的是另一棵樹）')
                        continue
                    out('SRCCTX', where, f'{fn} L{a}: {", ".join(ids[:4])}')
    print('# ' + ' '.join(f'{k}={v}' for k, v in sorted(cnt.items())) if cnt else '# clean')
    # SRCCTX／SRCBASE 是啟發式提示，不影響結束碼
    return 1 if any(k not in ('SRCCTX', 'SRCBASE') for k in cnt) else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
