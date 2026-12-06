#!/usr/bin/env python3
"""Render data/db_sp_signatures_<c>.json into docs/ref_db_sp.md and data/stored_procs_used_<c>.txt.
usage: gen_db_ref.py <signatures.json> <out_ref.md> <out_sp_list.txt> <repo_root>
"""
import json, os, re, sys, glob
sigs_path, out_md, out_txt, repo = sys.argv[1:5]
G = json.load(open(sigs_path, encoding='utf-8'))
real = [g for g in G if re.fullmatch(r'[A-Za-z_][\w.]*', g['sp']) and not g['sp'].endswith('c_str')]
pseudo = [g for g in G if g not in real]

# SQL source available in the DB project?
have = {}
for f in glob.glob(os.path.join(repo, 'DataBase/Database2/Database2/Schema Objects/Stored Procedures/*.sql')):
    b = os.path.basename(f).split('.')
    have[(b[1] if b[0].lower() == 'dbo' else b[0]).lower()] = os.path.relpath(f, repo)

open(out_txt, 'w').write('\n'.join(sorted((g['sp'] for g in real), key=str.lower)) + '\n')

def p_str(p):
    if p.get('literal') is not None: return '`%s`' % p['literal']
    t = p['sql'].replace('|', '/')
    return '%s' % t
def c_str(c):
    name = re.sub(r'^.*(?:\.|->)', '', c['expr']).rstrip(';')
    return '%s:%s' % (name, c['sql'].replace('|', '/'))

lines = ['# ref — HK 使用的 Stored Procedures（自動產生）', '',
         '> 產生方式：`tools/db_callsites.py`（HK 前處理後的伺服器原始碼，排除註解）→ `data/db_sp_signatures_hk.json` → `tools/gen_db_ref.py`。',
         '> 欄位說明見 07 §3。`參數` = exec 字串中依序的引數 SQL 型別（反引號 = 格式字串中的常值）；`結果` = `1`（單列，`BeginFetch`）或 `N`（多列，`while Fetch`）+ 依序讀取的欄位 `C++成員名:型別`。',
         '> `int?` = `%d` 但 C++ 型別無法靜態判定（整數，寬度未知）；`src` = repo 的 `Database2` 有 SQL 原始碼。', '',
         '共 **%d** 個 SP，其中 HK 實際會執行（`HK`=✔，所屬 DB thread 由 HK config `AddDB` 建立）**%d** 個；另有 %d 個非 SP 的查詢：%s。' % (len(real), sum(1 for g in real if g.get('hk_live')), len(pseudo), '、'.join('`%s`' % g['sp'][:60] for g in pseudo)), '',
         '`DSN` 欄：HK 執行時連線的 file DSN（✘ 列則顯示原始碼歸類的 DB 種類）。', '',
         '| SP | HK | DSN | src | 參數 | 結果 | 呼叫點 |', '|---|---|---|---|---|---|---|']
for g in sorted(real, key=lambda x: x['sp'].lower()):
    ps = ', '.join(p_str(p) for p in g['params']) or '—'
    if any(p.get('repeat') for p in g['params']): ps += '（依元素重複）'
    res = '—'
    if g['results'] and g['results'][0]['cols']:
        grp = g['results'][0]
        res = ('1' if grp['mode'] == 'single' else 'N' if grp['mode'] == 'rows' else '?') + ': ' + ', '.join(c_str(c) for c in grp['cols'])
    elif g['results']:
        res = '（只呼叫 Fetch）'
    src = '✔' if g['sp'].lower() in have else ''
    sites = g['sites']
    site_s = sites[0].replace('KncWX2Server/', '') + ('（+%d）' % (len(sites) - 1) if len(sites) > 1 else '')
    var = ' ⚠️%d 種呼叫形式' % (g['variants'] + 1) if g['variants'] else ''
    dsn = '/'.join(d.replace('.dsn', '') for d in g.get('dsn', [])) or '/'.join(g['db']).lower()
    lines.append('| `%s` | %s | %s | %s | %s | %s | %s%s |' % (g['sp'], '✔' if g.get('hk_live') else '✘', dsn, src, ps, res, site_s, var))
open(out_md, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
print('live', sum(1 for g in real if g.get('hk_live')), 'live with src', sum(1 for g in real if g.get('hk_live') and g['sp'].lower() in have), 'SPs', len(real), 'pseudo', len(pseudo), 'with src', sum(1 for g in real if g['sp'].lower() in have))
