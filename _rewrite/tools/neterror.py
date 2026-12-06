#!/usr/bin/env python3
"""Generate the NetError table used by HK/TW (A5).

HK/TW (SERV_COUNTRY_TWHK + SERV_SEPARATE_NET_ERROR) include
KncWX2Server/Common/Neterror/NetError_def_TW.h (NOT Common/NetError_def.h,
which is an older prefix of the same list with 40 fewer codes).

usage: neterror.py <repo> [x2.exe]
writes _rewrite/data/neterror_hk.tsv and _rewrite/docs/ref_errors.md.
If x2.exe is given, the szErrorStrF pointer table inside the exe is located
and compared string-by-string with the header.
"""
import os, re, struct, sys

repo = sys.argv[1]
exe = sys.argv[2] if len(sys.argv) > 2 else None
HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(repo, 'KncWX2Server/Common/Neterror/NetError_def_TW.h')
OLD = os.path.join(repo, 'KncWX2Server/Common/NetError_def.h')


def parse(path):
    t = open(path, encoding='utf-8-sig').read()
    body = t[t.index('enum NetErrorEnum'):]
    body = body[body.index('{') + 1:body.index('};')]
    enum, v = [], -1
    for line in body.split('\n'):
        code, _, cmt = line.partition('//')
        code = code.strip().rstrip(',').strip()
        if not code:
            continue
        m = re.match(r'(\w+)\s*(?:=\s*(\w+))?$', code)
        if not m:
            raise SystemExit(f'cannot parse enum line: {line!r}')
        v = int(m.group(2), 0) if m.group(2) else v + 1
        enum.append((v, m.group(1), cmt.strip()))
    tables = {}
    for name in ('szErrorStr', 'szErrorStrF'):
        s = t[t.index(name + '[]'):]
        s = s[s.index('{') + 1:s.index('};')]
        tables[name] = [x.encode('latin-1', 'backslashreplace').decode('unicode_escape') if '\\' in x else x
                        for x in re.findall(r'L"((?:[^"\\]|\\.)*)"', s)]
    return enum, tables


enum, tables = parse(SRC)
ko, tw = tables['szErrorStr'], tables['szErrorStrF']
assert [v for v, _, _ in enum] == list(range(len(enum))), 'enum not dense'
assert len(ko) == len(tw) == len(enum), (len(ko), len(tw), len(enum))
old_enum, _ = parse(OLD)
old = {n: v for v, n, _ in old_enum}
added = [n for _, n, _ in enum if n not in old]
moved = [(n, old[n], v) for v, n, _ in enum if n in old and old[n] != v]

exe_note = 'x2.exe 未比對'
if exe:
    import pefile
    pe = pefile.PE(exe, fast_load=True)
    base = pe.OPTIONAL_HEADER.ImageBase
    img = pe.get_memory_mapped_image()

    def wstr(va):
        o = va - base
        e = o
        while img[e:e + 2] != b'\0\0':
            e += 2
        return img[o:e].decode('utf-16le')

    needle = tw[1].encode('utf-16le') + b'\0\0'
    found = None
    for m in re.finditer(re.escape(needle), img):
        for p in re.finditer(re.escape(struct.pack('<I', base + m.start())), img):
            t0 = p.start() - 4
            if wstr(struct.unpack('<I', img[t0:t0 + 4])[0]) == tw[0]:
                found = t0
    assert found is not None, 'szErrorStrF table not found in exe'
    exe_tw = [wstr(struct.unpack('<I', img[found + 4 * i:found + 4 * i + 4])[0]) for i in range(len(tw))]
    nxt = struct.unpack('<I', img[found + 4 * len(tw):found + 4 * len(tw) + 4])[0]
    mism = [i for i in range(len(tw)) if exe_tw[i] != tw[i]]
    exe_note = (f'x2.exe：`szErrorStrF` 指標表位於 VA 0x{base + found:08X}，{len(tw)} 個字串'
                f'{"全部與原始碼相同" if not mism else f"，{len(mism)} 個不同：{mism[:20]}"}'
                f'（下一個 dword 0x{nxt:08X} 已不是字串指標）')
    print(exe_note)

D = os.path.join(HERE, '..', 'data')
with open(os.path.join(D, 'neterror_hk.tsv'), 'w', encoding='utf-8') as f:
    f.write('id\tname\tko\ttw\n')
    for (v, n, _), k, w in zip(enum, ko, tw):
        f.write(f'{v}\t{n}\t{k}\t{w}\n'.replace('\r', ' '))


def esc(s):
    return s.replace('|', '\\|').replace('\n', ' ') if s else '（空字串）'


L = ['# ref_errors · NetError 錯誤碼（HK／TW）', '',
     '> **自動產生**：`_rewrite/tools/neterror.py`（來源 `KncWX2Server/Common/Neterror/NetError_def_TW.h`）。機器可讀版：`_rewrite/data/neterror_hk.tsv`。', '',
     '* HK／TW 定義了 `SERV_SEPARATE_NET_ERROR`，server（`Common/NetError.h`）與 client（`X2Lib/X2NetError.h`）都 include **`Neterror/NetError_def_TW.h`**。'
     '`Common/NetError_def.h` 是較舊的版本，**不要用**。',
     f'* 共 {len(enum)} 個值（0..{len(enum) - 1}，最後一個 `ERR_SENTINEL` 不是真正的錯誤）；enum 連續、沒有指定值。',
     f'* 與舊的 `Common/NetError_def.h` 相比：新增 {len(added)} 個（{", ".join(f"`{a}`" for a in added[:6])}…），'
     f'插在 `ERR_ACCOUNT_BLOCK_03` 之前，所以 {len(moved)} 個（`ERR_ACCOUNT_BLOCK_01..04`、`ERR_SENTINEL`）的編號 +{moved[0][2] - moved[0][1] if moved else 0}。',
     '* 封包裡的錯誤碼是 `int`（`m_iOK` 等）。`NET_OK = 0` 是成功。',
     '* Client 顯示訊息用 `NetError::GetErrStrF( id )` = 下表「訊息（HK client）」欄（繁體中文）；超出範圍時顯示 `ERR_SENTINEL` 的字串（空字串）。韓文欄是 `GetErrStr`，只出現在 log。',
     f'* {exe_note}。', '',
     '| ID | 名稱 | 訊息（HK client，`szErrorStrF`） | 原始韓文（`szErrorStr`） |', '|---:|---|---|---|']
for (v, n, _), k, w in zip(enum, ko, tw):
    L.append(f'| {v} | `{n}` | {esc(w)} | {esc(k)} |')
open(os.path.join(HERE, '..', 'docs', 'ref_errors.md'), 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('codes', len(enum), 'added', len(added), 'moved', len(moved))
