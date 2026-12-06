#!/usr/bin/env python3
"""Inventory of the C++ -> Lua API surface (lua_tinker + luabind) and of what
scripts actually call.

usage: lua_bindings.py <repo_root> <out.json> [decompiled_lua_dir]
Output JSON:
  classes : {cpp_class: {lua_name, component, methods:[...], members:[...], bases:[...]}}
  globals : {lua_global_name: [{component, file, expr}]}
  functions: {lua_name: [{component, file, target}]}
  script_calls (optional): {method_name: count} for ':Method(' calls in decompiled Lua
"""
import collections, json, os, re, sys

root, out = sys.argv[1], sys.argv[2]
lua_dir = sys.argv[3] if len(sys.argv) > 3 else None

def read(p):
    b = open(p, 'rb').read()
    if b.startswith(b'\xef\xbb\xbf'): b = b[3:]
    for enc in ('utf-8', 'cp949'):
        try: return b.decode(enc)
        except UnicodeDecodeError: pass
    return b.decode('latin1')

def comp(p):
    rel = os.path.relpath(p, root).replace('\\', '/').split('/')
    return rel[1] if rel[0] == 'KncWX2Server' else rel[0]

classes = collections.defaultdict(lambda: {'lua_name': None, 'components': set(), 'methods': set(), 'members': set(), 'bases': set()})
globals_ = collections.defaultdict(list)
functions = collections.defaultdict(list)

R_ADD = re.compile(r'lua_tinker::class_add\s*<\s*([\w:]+)\s*>\s*\(\s*[^,]+,\s*"(\w+)"')
R_DEF = re.compile(r'lua_tinker::class_def\s*<\s*([\w:]+)\s*>\s*\(\s*[^,]+,\s*"(\w+)"\s*,\s*&?\s*([\w:]+)')
R_MEM = re.compile(r'lua_tinker::class_mem\s*<\s*([\w:]+)\s*>\s*\(\s*[^,]+,\s*"(\w+)"')
R_INH = re.compile(r'lua_tinker::class_inh\s*<\s*([\w:]+)\s*,\s*([\w:]+)\s*>')
R_DECL = re.compile(r'lua_tinker::decl\s*\(\s*[^,]+,\s*"(\w+)"\s*,\s*([^;]+?)\)\s*;')
R_FDEF = re.compile(r'lua_tinker::def\s*\(\s*[^,]+,\s*"(\w+)"\s*,\s*&?\s*([\w:]+)')
R_LB_CLASS = re.compile(r'class_\s*<\s*([\w:]+)[^>]*>\s*\(\s*"(\w+)"\s*\)')
R_LB_DEF = re.compile(r'\.def\s*\(\s*"(\w+)"\s*,\s*&?\s*([\w:]+)')

for d in ['X2Lib', 'KTDXLIB', 'X2', 'KncWX2Server']:
    for r, _, fs in os.walk(os.path.join(root, d)):
        if '.svn' in r: continue
        for f in fs:
            if not f.lower().endswith(('.cpp', '.h', '.inl')): continue
            p = os.path.join(r, f)
            t = read(p)
            if 'lua_tinker' not in t and 'luabind' not in t: continue
            t = re.sub(r'/\*.*?\*/', ' ', t, flags=re.S)
            t = re.sub(r'//[^\n]*', '', t)
            c = comp(p)
            for m in R_ADD.finditer(t):
                classes[m.group(1)]['lua_name'] = m.group(2); classes[m.group(1)]['components'].add(c)
            for m in R_DEF.finditer(t):
                classes[m.group(1)]['methods'].add(m.group(2)); classes[m.group(1)]['components'].add(c)
            for m in R_MEM.finditer(t):
                classes[m.group(1)]['members'].add(m.group(2))
            for m in R_INH.finditer(t):
                classes[m.group(1)]['bases'].add(m.group(2))
            for m in R_DECL.finditer(t):
                globals_[m.group(1)].append({'component': c, 'file': os.path.relpath(p, root), 'expr': re.sub(r'\s+', ' ', m.group(2))[:80]})
            for m in R_FDEF.finditer(t):
                functions[m.group(1)].append({'component': c, 'file': os.path.relpath(p, root), 'target': m.group(2)})
            if 'luabind' in t:
                for m in R_LB_CLASS.finditer(t):
                    classes[m.group(1)]['lua_name'] = m.group(2); classes[m.group(1)]['components'].add(c)
                for m in R_LB_DEF.finditer(t):
                    functions.setdefault(m.group(1), []).append({'component': c, 'file': os.path.relpath(p, root), 'target': m.group(2), 'luabind': True})

res = {
    'classes': {k: {'lua_name': v['lua_name'], 'components': sorted(v['components']), 'methods': sorted(v['methods']),
                    'members': sorted(v['members']), 'bases': sorted(v['bases'])} for k, v in sorted(classes.items())},
    'globals': {k: v for k, v in sorted(globals_.items())},
    'functions': {k: v for k, v in sorted(functions.items())},
}
if lua_dir:
    calls = collections.Counter()
    gl = collections.Counter()
    for f in os.listdir(lua_dir):
        t = open(os.path.join(lua_dir, f), encoding='latin1').read()
        calls.update(re.findall(r':(\w+)\(', t))
        gl.update(re.findall(r'\b(g_p\w+)\b', t))
    bound = set()
    for v in res['classes'].values(): bound |= set(v['methods'])
    res['script_calls'] = dict(calls.most_common())
    res['script_calls_unbound'] = sorted(k for k in calls if k not in bound)
    res['script_globals'] = dict(gl.most_common())
json.dump(res, open(out, 'w'), indent=1, ensure_ascii=False)
print('classes', len(res['classes']), 'methods', sum(len(v['methods']) for v in res['classes'].values()),
      'globals', len(res['globals']), 'functions', len(res['functions']))
if lua_dir:
    print('script method names', len(res['script_calls']), 'unbound', len(res['script_calls_unbound']))
    print(res['script_calls_unbound'][:60])
