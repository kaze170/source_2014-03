#!/usr/bin/env python3
"""Map every event ID to its payload type and the places that handle / send it.

Sources scanned (raw source, all #ifdef branches - so treat as superset):
  server : CASE / _CASE / CASE_NOPARAM / IMPL_ON_FUNC / _IMPL_ON_FUNC / IMPL_ON_FUNC_NOPARAM
           SendPacket / SendID / SendToXXX(..., EVENT, var)  (var type resolved backwards; `kPacket_` = the
           type of the enclosing IMPL_ON_FUNC( EV ) / _IMPL_ON_FUNC( EV, KType ) handler)
  client : Handler_<EVENT>(...) body -> 'Kxxx kVar; DeSerialize(pBuff, &kVar)'
           SendPacket(EVENT, var) / SendID(EVENT)
Usage: event_usage.py <repo_root> <eventids.tsv> <out.json>
"""
import json, os, re, sys, collections

root, ev_tsv, out = sys.argv[1:4]

def read(p):
    b = open(p, 'rb').read()
    if b.startswith(b'\xef\xbb\xbf'):
        b = b[3:]
    for enc in ('utf-8', 'cp949'):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    return b.decode('latin1')

events = {}
for line in open(ev_tsv):
    sec, name, num = line.rstrip('\n').split('\t')
    events[name] = {'id': int(num), 'section': sec}

def strip_comments(s):
    s = re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group(0).count('\n'), s, flags=re.S)
    return re.sub(r'//[^\n]*', '', s)

usage = collections.defaultdict(lambda: {'handlers': [], 'senders': [], 'types': collections.Counter()})

SERVER_DIRS = ['LoginServer', 'ChannelServer', 'GameServer', 'CenterServer', 'GlobalServer', 'Common']

def comp_of(path):
    rel = os.path.relpath(path, root).replace('\\', '/')
    parts = rel.split('/')
    if parts[0] == 'KncWX2Server':
        return parts[1]
    return parts[0]

decl_re = None

impl_hdr_re = re.compile(r'\b(_IMPL_ON_FUNC|IMPL_ON_FUNC)\s*\(\s*(\w+)\s*(?:,\s*([\w:<>, ]+?))?\s*\)')

def resolve_var_type(text, pos, var):
    """search backwards from pos for a declaration of var"""
    window = text[max(0, pos - 20000):pos]
    k = window.rfind('\n}')  # end of previous function (column-0 brace)
    if k >= 0:
        window = window[k:]
    if var == 'kPacket_':
        # handler parameter declared by the macro: IMPL_ON_FUNC( EV ) -> KEV, _IMPL_ON_FUNC( EV, KType ) -> KType
        hs = list(impl_hdr_re.finditer(window))
        if hs:
            h = hs[-1]
            return h.group(3).strip() if h.group(1) == '_IMPL_ON_FUNC' and h.group(3) else 'K' + h.group(2)
    ms = list(re.finditer(r'(?<![\w.>])((?:const\s+)?(?:std::)?[A-Za-z_][\w:]*(?:<[^;(){}]*?>)?)\s*[&*]?\s+' + re.escape(var) + r'\s*(?:;|=|\(|\[)', window))
    for m in reversed(ms):
        t = m.group(1).replace('const ', '').strip()
        if t in ('return', 'else', 'case', 'delete', 'new', 'goto', 'sizeof'):
            continue
        return t
    # function parameter "Type& var"
    ms = list(re.finditer(r'([A-Za-z_][\w:]*(?:<[^;(){}]*?>)?)\s*&\s*' + re.escape(var) + r'\b', window))
    if ms:
        return ms[-1].group(1)
    return None

case_re = re.compile(r'\b(_CASE|CASE|CASE_NOPARAM|_IMPL_ON_FUNC|IMPL_ON_FUNC|IMPL_ON_FUNC_NOPARAM)\s*\(\s*(\w+)\s*(?:,\s*([\w:<>, ]+?))?\s*\)')
send_re = re.compile(r'\b(SendPacket|SendID|SendChPacket|SendChID|SendTRPacket|SendTRID|SendToGSCharacter|SendToGSUser|SendToCnUser|SendToCnServer|SendToLoginServer|SendToGameServer|SendToCnRoom|SendToChannel|SendToUser|SendToGlobalServer|SendToAccountDB|SendToGameDB|SendToLogDB|BroadCast\w*|SendToAll\w*|SendTo\w+)\s*\(([^;]*?)\)\s*;')

def scan_server(path):
    text = strip_comments(read(path))
    comp = comp_of(path)
    for m in case_re.finditer(text):
        kind, ev, typ = m.group(1), m.group(2), m.group(3)
        if ev not in events:
            continue
        if kind in ('CASE_NOPARAM', 'IMPL_ON_FUNC_NOPARAM'):
            t = '<none>'
        elif kind in ('CASE', 'IMPL_ON_FUNC'):
            t = 'K' + ev
        else:
            t = typ.strip()
        if True:  # CASE* = dispatch entry, *IMPL_ON_FUNC* = handler definition; both mean "received here"
            usage[ev]['handlers'].append({'comp': comp, 'file': os.path.relpath(path, root), 'type': t})
        usage[ev]['types'][t] += 1
    scan_sends(text, path, comp)

def scan_sends(text, path, comp):
    for m in send_re.finditer(text):
        fn, args = m.group(1), m.group(2)
        a = [x.strip() for x in re.split(r',(?![^<]*>)', args)]
        evi = [i for i, x in enumerate(a) if x in events]
        if not evi:
            continue
        ev = a[evi[0]]
        rest = a[evi[0] + 1:]
        t = '<none>'
        if fn not in ('SendID', 'SendChID', 'SendTRID') and rest:
            var = rest[0]
            vm = re.match(r'^&?\s*([A-Za-z_]\w*)$', var)
            if vm:
                t = resolve_var_type(text, m.start(), vm.group(1)) or '?'
            elif re.match(r'^-?\d+$', var):
                t = 'int-literal'
            elif var in ('true', 'false'):
                t = 'bool-literal'
            elif var.startswith('L"'):
                t = 'std::wstring-literal'
            else:
                t = 'expr:' + var[:40]
        usage[ev]['senders'].append({'comp': comp, 'file': os.path.relpath(path, root), 'fn': fn, 'type': t})
        if t not in ('?',) and not t.startswith('expr:'):
            usage[ev]['types'][t] += 1

handler_def = re.compile(r'::Handler_(\w+)\s*\(([^)]*)\)\s*\{')
def scan_client(path):
    text = strip_comments(read(path))
    comp = comp_of(path)
    for m in handler_def.finditer(text):
        ev = m.group(1)
        if ev not in events:
            continue
        # brace-match the handler body
        depth, j = 1, m.end()
        while j < len(text) and depth:
            if text[j] == '{': depth += 1
            elif text[j] == '}': depth -= 1
            j += 1
        body = text[m.end():j]
        d = re.search(r'DeSerialize\s*\(\s*\w+\s*,\s*&\s*(\w+)\s*\)', body)
        if not d and 'lParam' not in body and 'pBuff' not in body:
            continue  # not a receive handler (e.g. Handler_XXX_REQ = sender helper)
        t = '<none>'
        if d:
            t = resolve_var_type(text, m.end() + d.start(), d.group(1)) or '?'
        usage[ev]['handlers'].append({'comp': comp, 'file': os.path.relpath(path, root), 'type': t})
        if t != '?':
            usage[ev]['types'][t] += 1
    scan_sends(text, path, comp)

for d in SERVER_DIRS:
    for r, _, fs in os.walk(os.path.join(root, 'KncWX2Server', d)):
        if '.svn' in r:
            continue
        for f in fs:
            if f.lower().endswith(('.cpp', '.h')):
                scan_server(os.path.join(r, f))
for d in ['X2Lib', 'X2', 'KTDXLIB', 'X2ServerProtocol']:
    for r, _, fs in os.walk(os.path.join(root, d)):
        if '.svn' in r:
            continue
        for f in fs:
            if f.lower().endswith(('.cpp', '.h')):
                scan_client(os.path.join(r, f))

res = {}
for ev, info in events.items():
    u = usage.get(ev)
    res[ev] = {'id': info['id'], 'section': info['section']}
    if u:
        res[ev]['types'] = dict(u['types'])
        recv = collections.Counter(h['type'] for h in u['handlers'] if h['type'] != '?')
        send = collections.Counter(x['type'] for x in u['senders'] if x['type'] != '?' and not x['type'].startswith('expr:'))
        res[ev]['recv_types'] = dict(recv)
        res[ev]['send_types'] = dict(send)
        # Client-facing events: the authoritative receiver is the client-session class
        # (GSUser*/ChannelUser*/X2Lib), not e.g. a Korean-only billing thread.
        if info['section'] == 'CLI_BEGIN':
            pri = collections.Counter(h['type'] for h in u['handlers'] if h['type'] != '?' and
                                      re.search(r'(GSUser|ChannelUser|LoginUser|CnUser|GlobalUser|X2Lib|X2ServerProtocol)', h['file']))
            if pri:
                recv = pri
        if recv:
            res[ev]['payload'] = recv.most_common(1)[0][0]
            res[ev]['payload_src'] = 'receiver'
        elif send:
            res[ev]['payload'] = send.most_common(1)[0][0]
            res[ev]['payload_src'] = 'sender'
        res[ev]['handled_by'] = sorted({h['comp'] for h in u['handlers']})
        res[ev]['sent_by'] = sorted({s['comp'] for s in u['senders']})
        res[ev]['handler_files'] = sorted({h['file'] for h in u['handlers']})
json.dump(res, open(out, 'w'), indent=1, ensure_ascii=False)
n_used = sum(1 for v in res.values() if v.get('types'))
conflicts = {k: v['recv_types'] for k, v in res.items() if len(v.get('recv_types', {})) > 1}
print('events', len(res), 'with usage', n_used, 'receiver-side conflicts', len(conflicts))
for k, v in list(conflicts.items())[:80]:
    print(' ', k, v)
