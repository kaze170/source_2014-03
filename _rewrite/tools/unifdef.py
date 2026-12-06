#!/usr/bin/env python3
"""Strip inactive #if/#ifdef branches from a source file using a gcc -dM macro dump.

usage: unifdef.py <defines.h> <file> [file...]      (output to stdout)
       unifdef.py <defines.h> -o <outdir> <file...>

* <defines.h>: e.g. _rewrite/data/client_defines_hk.h or server_defines_hk.h
* Only conditionals are evaluated; other directives (#define inside the file) are
  also honoured for subsequent conditionals in the same file.
* Expressions that cannot be evaluated are kept verbatim (both branches) and marked.
* Source encoding is auto-detected the same way as cat.py.
"""
import re, sys, os

def load_text(p):
    b = open(p, 'rb').read()
    for enc in ('utf-8-sig', 'cp949', 'big5', 'cp1252'):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            pass
    return b.decode('latin1')

def load_defs(p):
    d = {}
    for l in open(p, encoding='latin1'):
        m = re.match(r'#define\s+([A-Za-z_]\w*)(\([^)]*\))?\s*(.*)$', l.rstrip('\n'))
        if m:
            d[m.group(1)] = m.group(3).strip()
    return d

TOK = re.compile(r'defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)|([A-Za-z_]\w*)|(0[xX][0-9a-fA-F]+|\d+)[uUlL]*|(&&|\|\||==|!=|<=|>=|<<|>>|[!()<>+\-*/%&|^~?:])')

def ev(expr, defs, depth=0):
    expr = re.sub(r'//.*$', '', expr)
    expr = re.sub(r'/\*.*?\*/', '', expr)
    out = []
    pos = 0
    expr = expr.strip()
    while pos < len(expr):
        if expr[pos].isspace():
            pos += 1; continue
        m = TOK.match(expr, pos)
        if not m:
            raise ValueError(expr)
        pos = m.end()
        if m.group(1) or m.group(2):
            out.append('1' if (m.group(1) or m.group(2)) in defs else '0')
        elif m.group(3):
            v = defs.get(m.group(3))
            if v is None or v == '':
                out.append('0')
            elif depth < 5:
                out.append(str(int(ev(v, defs, depth + 1))))
            else:
                out.append('0')
        elif m.group(4):
            out.append(str(int(m.group(4), 0)))
        else:
            t = m.group(5)
            out.append({'&&': ' and ', '||': ' or ', '!': ' not '}.get(t, t))
    s = ''.join(out).replace(' not =', '!=')
    return int(eval(s, {}, {}))

def first_word(rest):
    m = re.match(r'\s*(\w+)', rest)
    return m.group(1) if m else ''

def _pad(out, before, nlines, is_code):
    kept = out[before:]
    del out[before:]
    if is_code and kept:
        out.append(kept[0])
        out.extend([''] * (nlines - 1))
    else:
        out.extend([''] * nlines)


def process(text, defs, keep_lines=False):
    """keep_lines=True: removed/directive lines become '' so output line i == input line i."""
    defs = dict(defs)
    lines = text.splitlines()
    out = []
    # stack entries: [parent_active, this_branch_active, any_taken, unknown]
    stack = []
    active = True
    i = 0
    while i < len(lines):
        line = lines[i]
        full = line
        start = i
        before = len(out)
        while full.endswith('\\') and i + 1 < len(lines):
            i += 1
            full = full[:-1] + ' ' + lines[i]
        m = re.match(r'\s*#\s*(ifdef|ifndef|if|elif|else|endif|define|undef)\b(.*)$', full)
        if not m:
            if active:
                out.append(full)
            if keep_lines:
                _pad(out, before, i - start + 1, True)
            i += 1
            continue
        d, rest = m.group(1), m.group(2)
        if d in ('ifdef', 'ifndef', 'if'):
            unknown = False
            if d == 'ifdef':
                c = first_word(rest) in defs
            elif d == 'ifndef':
                c = first_word(rest) not in defs
            else:
                try:
                    c = bool(ev(rest, defs))
                except Exception:
                    c, unknown = True, True
            stack.append([active, c, c, unknown])
            if unknown and active:
                out.append(full + '   /* unifdef: UNKNOWN, kept */')
            active = active and c
        elif d == 'elif':
            top = stack[-1]
            if top[3]:
                if top[0]: out.append(full)
                active = top[0]
            else:
                try:
                    c = (not top[2]) and bool(ev(rest, defs))
                except Exception:
                    c = not top[2]
                top[1] = c; top[2] = top[2] or c
                active = top[0] and c
        elif d == 'else':
            top = stack[-1]
            if top[3]:
                if top[0]: out.append(full)
                active = top[0]
            else:
                c = not top[2]
                top[1] = c; top[2] = True
                active = top[0] and c
        elif d == 'endif':
            top = stack.pop() if stack else [True, True, True, False]
            if top[3] and top[0]:
                out.append(full)
            active = top[0]
        elif d == 'define':
            if active:
                mm = re.match(r'\s*([A-Za-z_]\w*)(\([^)]*\))?\s*(.*)$', rest)
                if mm:
                    defs[mm.group(1)] = re.sub(r'//.*$', '', mm.group(3)).strip()
                out.append(full)
        elif d == 'undef':
            if active:
                defs.pop(first_word(rest), None)
                out.append(full)
        if keep_lines:
            _pad(out, before, i - start + 1, False)
        i += 1
    return '\n'.join(out) + '\n'

if __name__ == '__main__':
    defs = load_defs(sys.argv[1])
    args = sys.argv[2:]
    outdir = None
    if args and args[0] == '-o':
        outdir = args[1]; args = args[2:]
    for p in args:
        r = process(load_text(p), defs)
        if outdir:
            o = os.path.join(outdir, os.path.basename(p))
            os.makedirs(outdir, exist_ok=True)
            open(o, 'w', encoding='utf-8').write(r)
        else:
            sys.stdout.write(r)
