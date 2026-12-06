#!/usr/bin/env python3
"""DB-thread event reachability (99 D5).

usage: dbthread_reach.py <country_tree e.g. /tmp/hksrc> <db_callsites_hk.json> <out.json>

For every event handled in a *DBThread*.cpp of the country-preprocessed tree:
  * handler   = IMPL_ON_FUNC(X) / IMPL_ON_FUNC_NOPARAM(X) / _IMPL_ON_FUNC(X, T)
  * dispatched = CASE(X) / CASE_NOPARAM(X) / _CASE(X, T) / `case X:` in the same file
  * senders   = every other occurrence of the identifier X in any .cpp/.h of the tree
                (comments removed; handler/dispatch/enum/declaration lines excluded).
An event with no sender is unreachable; the stored procedures that are called
only from unreachable handlers do not need to be implemented.
Limitations: a sender inside dead code (GM-only command, disabled feature,
unreachable function) still counts as a sender.
"""
import json, os, re, sys, collections

tree, callsites_path, out_path = sys.argv[1:4]

def strip_comments(src):
    # keep line structure; remove // and /* */ (string-literal aware enough for this code base)
    out, i, n = [], 0, len(src)
    while i < n:
        c = src[i]
        if c == '"' or c == "'":
            j = i + 1
            while j < n and src[j] != c:
                j += 2 if src[j] == '\\' else 1
            out.append(src[i:j + 1]); i = j + 1
        elif src.startswith('//', i):
            j = src.find('\n', i); j = n if j < 0 else j
            i = j
        elif src.startswith('/*', i):
            j = src.find('*/', i + 2); j = n if j < 0 else j + 2
            out.append('\n' * src.count('\n', i, j)); i = j
        else:
            out.append(c); i += 1
    return ''.join(out)

files = {}
for root, _, fs in os.walk(tree):
    for f in fs:
        if f.lower().endswith(('.cpp', '.h')):
            p = os.path.join(root, f)
            with open(p, encoding='utf-8-sig', errors='replace') as fh:
                files[os.path.relpath(p, tree)] = strip_comments(fh.read())

H_RE = re.compile(r'^\s*(?:_IMPL_ON_FUNC|IMPL_ON_FUNC_NOPARAM|IMPL_ON_FUNC)\s*\(\s*(\w+)', re.M)
D_RE = re.compile(r'^\s*(?:_CASE|CASE_NOPARAM|CASE)\s*\(\s*(\w+)|^\s*case\s+(\w+)\s*:', re.M)
EXCL = re.compile(r'^\s*(?:_IMPL_ON_FUNC|IMPL_ON_FUNC\w*|DECL_ON_FUNC\w*|_DECL_ON_FUNC|_CASE|CASE\w*|case\b|_ENUM\b|DECL_PACKET|DECL_DATA|typedef\b|#)')

handlers = collections.defaultdict(set)      # event -> files
dispatch = collections.defaultdict(set)
for p, src in files.items():
    if 'DBThread' not in os.path.basename(p) or 'DBThreadManager' in p or not p.endswith('.cpp'):
        continue
    for m in H_RE.finditer(src):
        handlers[m.group(1)].add(p)
    for m in D_RE.finditer(src):
        dispatch[m.group(1) or m.group(2)].add(p)

events = sorted(handlers)
tok = re.compile(r'\b(' + '|'.join(map(re.escape, events)) + r')\b')
senders = collections.defaultdict(list)
for p, src in files.items():
    for ln, line in enumerate(src.split('\n'), 1):
        if EXCL.match(line):
            continue
        for m in tok.finditer(line):
            senders[m.group(1)].append(f'{p}:{ln}')

cs = json.load(open(callsites_path))
sp_by_event = collections.defaultdict(set)
sp_all_events = collections.defaultdict(set)
for c in cs:
    if not c.get('hk_live'):
        continue
    f = c.get('func') or '?'
    sp_all_events[c['sp']].add(f)
    sp_by_event[f].add(c['sp'])

res = {}
for e in events:
    res[e] = {
        'handler_files': sorted(handlers[e]),
        'dispatched': bool(dispatch.get(e)),
        'senders': senders.get(e, [])[:20],
        'sender_count': len(senders.get(e, [])),
        'sps': sorted(sp_by_event.get(e, [])),
    }
unreach = {e for e, r in res.items() if r['sender_count'] == 0 or not r['dispatched']}
dead_sps = sorted(sp for sp, evs in sp_all_events.items()
                  if evs and all(ev in unreach for ev in evs))
summary = {
    'handled_events': len(events),
    'no_sender': sorted(e for e in events if res[e]['sender_count'] == 0),
    'not_dispatched': sorted(e for e in events if not res[e]['dispatched']),
    'sps_only_from_unreachable': dead_sps,
}
json.dump({'summary': summary, 'events': res}, open(out_path, 'w'), ensure_ascii=False, indent=1)
print(f"handled {len(events)} | no sender {len(summary['no_sender'])} | not dispatched "
      f"{len(summary['not_dispatched'])} | SPs only from unreachable {len(dead_sps)}")
