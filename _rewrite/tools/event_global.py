#!/usr/bin/env python3
"""A6: provenance of the OnlyGlobal/EventID_*_Global.h event IDs.

The three Global files are #included unconditionally at the end of each
EventID_*.h section, so every country gets the same IDs. Inside them the
feature/country markers are *commented-out* `//#ifdef SERV_X` lines. This tool
records, per event: section, id, the commented feature markers around it,
whether those macros are defined in the HK server/client builds, and who
sends/handles it in the HK tree (event_usage.json).

usage: event_global.py <repo>
writes _rewrite/data/event_global_hk.tsv and _rewrite/docs/ref_events_global.md
"""
import json, os, re, sys

repo = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
D = os.path.join(HERE, '..', 'data')
G = os.path.join(repo, 'KncWX2Server/Common/OnlyGlobal')


def defs(p):
    s = set()
    for line in open(p, encoding='utf-8', errors='replace'):
        m = re.match(r'#define\s+(\w+)', line)
        if m:
            s.add(m.group(1))
    return s


sdef = defs(os.path.join(D, 'server_defines_hk.h'))
cdef = defs(os.path.join(D, 'client_defines_hk.h'))
usage = json.load(open(os.path.join(D, 'event_usage.json')))
usage_tw = json.load(open(os.path.join(D, 'event_usage_tw.json')))
ids = {}
for line in open(os.path.join(D, 'eventids_hk.tsv'), encoding='utf-8'):
    sec, name, i = line.rstrip('\n').split('\t')
    ids[name] = int(i)

rows = []
for fname, sec in [('EventID_System_Global.h', 'SYS'), ('EventID_Client_Global.h', 'CLI'), ('EventID_Server_Global.h', 'SRV')]:
    stack = []
    for line in open(os.path.join(G, fname), encoding='cp949', errors='replace'):
        s = line.strip()
        m = re.match(r'//\s*#\s*if(n?def)?\s+(.*)', s)
        if m:
            cond = m.group(2).split('//')[0].strip()
            neg = m.group(1) == 'ndef'
            stack.append(('!' if neg else '') + cond)
            continue
        if re.match(r'//\s*#?\s*endif', s):
            if stack:
                stack.pop()
            continue
        if re.match(r'//\s*#\s*else', s) and stack:
            stack[-1] = 'else:' + stack[-1]
            continue
        m = re.match(r'_ENUM\s*\(\s*(\w+)\s*\)', s)
        if m:
            n = m.group(1)
            u = usage.get(n, {})
            rows.append(dict(sec=sec, file=fname, name=n, id=ids.get(n), markers=list(stack),
                             sent=u.get('sent_by', []), handled=u.get('handled_by', [])))


def macro_state(markers):
    out = []
    for mk in markers:
        if mk.startswith('else:'):
            out.append(mk + '(else)')
            continue
        neg = mk.startswith('!')
        names = re.findall(r'[A-Z][A-Z0-9_]{3,}', mk)
        st = []
        for n in names:
            a = n in sdef
            b = n in cdef
            st.append(f'{n}={"S" if a else "-"}{"C" if b else "-"}')
        out.append(('!' if neg else '') + ' '.join(st) if st else mk)
    return '; '.join(out)


with open(os.path.join(D, 'event_global_hk.tsv'), 'w', encoding='utf-8') as f:
    f.write('section\tid\tname\tmarkers\thk_macro_state\tsent_by\thandled_by\n')
    for r in rows:
        f.write(f"{r['sec']}\t{r['id']}\t{r['name']}\t{' / '.join(r['markers'])}\t{macro_state(r['markers'])}\t"
                f"{','.join(r['sent'])}\t{','.join(r['handled'])}\n")

# summary
def is_client(r):
    return 'X2Lib' in r['sent'] or 'X2Lib' in r['handled']


def is_hk_server(r):
    return any(x for x in r['sent'] + r['handled'] if x != 'X2Lib')


L = ['# ref_events_global · `OnlyGlobal/EventID_*_Global.h` 的事件來源（A6）', '',
     '> **自動產生**：`_rewrite/tools/event_global.py`。機器可讀：`_rewrite/data/event_global_hk.tsv`。', '',
     '* 三個 Global 檔分別在 `EventID_System.h` L46、`EventID_Client.h` L2269、`EventID_Server.h` L3346 **無條件** `#include`'
     '（各段的 `*_END`／`EVENT_EVENTID_SENTINEL` 之前），檔案內只有被註解掉的 `//#ifdef`，**所以所有國家的 ID 都相同**；HK 與 TW 的 tsv 一致就是這個原因。',
     '* 下表的「標記」是那些被註解掉的 `//#ifdef` 行（原作者用來標示功能來源），**不影響編號**。'
     '「HK 巨集」欄顯示該巨集在 HK server（S）／client（C）build 中是否定義——沒有定義代表 HK 程式中處理它的程式碼大多被 `#ifdef` 拿掉了。',
     '* 「使用者」欄取自 `event_usage.json`（HK 前處理後的樹）：`X2Lib` = client 會送或會處理；其他 = HK server 程序。兩者都空 = HK 中沒有任何程式碼使用（只佔編號）。', '']
for sec, fname in [('SYS', 'EventID_System_Global.h'), ('CLI', 'EventID_Client_Global.h'), ('SRV', 'EventID_Server_Global.h')]:
    rs = [r for r in rows if r['sec'] == sec]
    if not rs:
        L += [f'## {sec}：`{fname}`', '', '沒有任何 `_ENUM`（只有註解掉的範例）。', '']
        continue
    used_c = sum(1 for r in rs if is_client(r))
    used_s = sum(1 for r in rs if is_hk_server(r))
    dead = sum(1 for r in rs if not r['sent'] and not r['handled'])
    L += [f'## {sec}：`{fname}`', '',
          f'ID {rs[0]["id"]}..{rs[-1]["id"]}，{len(rs)} 個；client 使用 {used_c} 個、HK server 使用 {used_s} 個、完全沒有使用 {dead} 個。', '']
    # group by first marker
    # consecutive runs with the same innermost marker
    runs = []
    for r in rs:
        key = r['markers'][-1] if r['markers'] else '（無標記）'
        if runs and runs[-1][0] == key:
            runs[-1][1].append(r)
        else:
            runs.append((key, [r]))
    L += ['| 標記（最內層） | 個數 | ID 範圍 | HK 巨集 | client 使用 | HK server 使用 |', '|---|---:|---|---|---:|---:|']
    for k, g in runs:
        L.append(f"| `{k}` | {len(g)} | {g[0]['id']}..{g[-1]['id']} | {macro_state([k]) or '—'} | "
                 f"{sum(1 for r in g if is_client(r))} | {sum(1 for r in g if is_hk_server(r))} |")
    L += ['', '<details><summary>逐一列表</summary>', '', '| ID | 名稱 | 標記 | 送出 | 處理 |', '|---:|---|---|---|---|']
    for r in rs:
        L.append(f"| {r['id']} | `{r['name']}` | {' / '.join(r['markers']) or '—'} | {', '.join(r['sent']) or '—'} | {', '.join(r['handled']) or '—'} |")
    L += ['', '</details>', '']
open(os.path.join(HERE, '..', 'docs', 'ref_events_global.md'), 'w', encoding='utf-8').write('\n'.join(L))
def users(u, n):
    x = u.get(n, {})
    return set(x.get('sent_by', [])) | set(x.get('handled_by', []))
tw_diff = [(r['name'], sorted(users(usage, r['name'])), sorted(users(usage_tw, r['name']))) for r in rows
           if users(usage, r['name']) != users(usage_tw, r['name'])]
with open(os.path.join(HERE, '..', 'docs', 'ref_events_global.md'), 'a', encoding='utf-8') as f:
    f.write('\n## HK 與 TW 的差異\n\n編號完全相同；使用者（送出／處理的程式）不同的事件共 %d 個：\n\n' % len(tw_diff))
    f.write('| 名稱 | HK | TW |\n|---|---|---|\n')
    for n, a, b in tw_diff:
        f.write(f"| `{n}` | {', '.join(a) or '—'} | {', '.join(b) or '—'} |\n")
print('tw diff', len(tw_diff))
print('rows', len(rows), {s: sum(1 for r in rows if r['sec'] == s) for s in ('SYS', 'CLI', 'SRV')})
print('client-used', sum(1 for r in rows if is_client(r)), 'missing id', [r['name'] for r in rows if r['id'] is None])
