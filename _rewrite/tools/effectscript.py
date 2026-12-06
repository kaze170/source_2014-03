#!/usr/bin/env python3
"""Parser for the KTDX text effect scripts (docs/12_client_assets.md §8).

Two grammars share one tokenizer (CKTDGParticleSystem::CParticleEmitterTokenizer
and CKTDGXMeshPlayer::CXMeshPlayerTokenizer are byte-for-byte the same logic):

  * ParticleSystem  "<name>" <ver> { EventSequence "<seq>" { props... events... } ... }
  * XMeshPlayer     "<name>" <ver> { Templet "<tpl>" { props... events... } ... }

The parser mirrors the client: keyword tables (DetermineTokenType), the
property -> setter dispatch of ProcessEventSequenceBlock / ProcessTempletBlock,
the value grammars (number | Random(a,b), XYZ(), XY(), RGBA(), "string",
enum names, TRUE/FALSE) and the time specifiers.  Any construct the HK client
(Release_HK defines) would throw on is reported as an error, with the token's
line number.

Usage:
  effectscript.py json  <file.txt>            dump parsed structure (cp949 input)
  effectscript.py check <file.txt...>         parse, print errors
  effectscript.py stats <kom...>              parse every particle / XMeshPlayer
                                              .txt member, count keywords/errors
"""
import collections
import json
import os
import sys

# ---------------------------------------------------------------- tokenizer

(REAL, EQUALS, COMMA, OPAREN, CPAREN, OBRACE, CBRACE, QUOTE) = range(1, 9)
UNKNOWN = 'Unknown'


class Tok:
    __slots__ = ('v', 't', 'line')

    def __init__(self, v, t, line):
        self.v, self.t, self.line = v, t, line

    def __repr__(self):
        return 'Tok(%r,%r,%d)' % (self.v, self.t, self.line)


def _isspace(c):
    # C isspace() for the "C" locale; the client is built with MBCS, bytes
    # >= 0x80 are never space.
    return c in b' \t\n\v\f\r'


def tokenize(data, classify):
    """Exact port of Tokenize(): states WS / TEXT / QUOTE / COMMENT.

    * '//' or '--' at the start of a token, or '//' inside a text token,
      starts a comment up to '\\n'.
    * Inside text: ( ) , " { } / end the current token; ( ) , { } are emitted
      as one-char tokens, '"' starts a quote, a lone '/' is emitted as a token.
    * A quote token keeps both quote characters; it ends at the next '"'
      (no escapes, may span lines).
    * Iteration stops at a NUL byte (C string) or at the end of data.
    """
    out = []
    WS, TEXT, QUOTE_, COMMENT = 1, 2, 3, 4
    cs = WS
    cur = bytearray()
    line = 1
    tok_line = 1
    n = len(data)
    i = 0

    def add():
        if cur:
            v = bytes(cur)
            out.append(Tok(v, classify(v), tok_line))

    while i < n and data[i] != 0:
        c = data[i]
        if cs == WS:
            if not _isspace(c):
                cur[:] = bytes([c])
                tok_line = line
                if c == 0x2f and i + 1 < n and data[i + 1] == 0x2f:
                    cs = COMMENT
                elif c == 0x2d and i + 1 < n and data[i + 1] == 0x2d:
                    cs = COMMENT
                else:
                    cs = QUOTE_ if c == 0x22 else TEXT
        elif cs == TEXT:
            if _isspace(c):
                add()
                cs = WS
            elif c in b'(),"{}/':
                if c == 0x2f and i + 1 < n and data[i + 1] == 0x2f:
                    # NB: the client does NOT flush the pending token here; it
                    # is overwritten when the comment ends -> text glued to a
                    # '//' comment is silently dropped.
                    cs = COMMENT
                else:
                    add()
                    if c == 0x22:
                        # client keeps the old value (see note below)
                        cs = QUOTE_
                    else:
                        cur[:] = bytes([c])
                        tok_line = line
                        add()
                        cur[:] = b''
            else:
                cur.append(c)
        elif cs == COMMENT:
            if c == 0x0a:
                cur[:] = b''
                cs = WS
        elif cs == QUOTE_:
            cur.append(c)
            if c == 0x22:
                add()
                cs = WS
        if c == 0x0a:
            line += 1
        i += 1
    add()
    return out
# Note on 'text"quote"': the client calls AddToken(token) and switches to
# InQuote *without* clearing token.m_strValue and without storing the opening
# '"', so the next token becomes 'textquote"' (typed by its first byte, i.e.
# usually Unknown).  Emulated exactly above.
# Note on bytes >= 0x80: the client calls isspace() on a signed char; MSVC's
# table lookup with a negative index is undefined.  We treat them as non-space;
# they only occur inside comments / quoted strings in shipped data.


def _upper(b):
    # MakeUpperCase -> toupper() per byte, ASCII only in the C locale.
    return bytes(x - 32 if 0x61 <= x <= 0x7a else x for x in b)


def _base_type(v):
    c = v[0]
    if 0x30 <= c <= 0x39 or c == 0x2d:
        return REAL
    return {0x3d: EQUALS, 0x2c: COMMA, 0x28: OPAREN, 0x29: CPAREN,
            0x7b: OBRACE, 0x7d: CBRACE, 0x22: QUOTE}.get(c)


# ---- particle keyword table (CParticleEmitterTokenizer::DetermineTokenType,
#      HK defines: PARTICLE_SPHERICAL_EMIT_TEST, PARTICLE_STRETCH_TEST,
#      PARTICLE_NOTAPPLY_UNITSCALE, ADD_ALPHATESTENABLE all ON)
P_KW = {
    b'PARTICLESYSTEM': 'KwSystem', b'EVENTSEQUENCE': 'KwBlock',
    b'RANDOM': 'KwRandom', b'XYZ': 'KwXYZ', b'RGBA': 'KwRGBA',
    b'FADE': 'KwFade', b'INITIAL': 'KwInitial', b'FINAL': 'KwFinal',
    b'FROM': 'KwFrom', b'XY': 'KwXY', b'SO': 'KwSo', b'AT': 'KwAt', b'TO': 'KwTo',
    b'SOURCEBLENDMODE': 'SeqBlend', b'DESTBLENDMODE': 'SeqBlend',
    b'CULLMODE': 'SeqCull', b'PARTICLETYPE': 'SeqParticleType',
    b'MESHRENDERTYPE': 'SeqMeshRenderType', b'BILLBOARDTYPE': 'SeqBillboard',
}
for k in (b'USELAND', b'TRACE', b'ZWRITEENABLE', b'ZENABLE', b'RESOLUTIONCONVERT',
          b'APPLYUNITSCALE', b'ALPHATEST', b'FORCELAYER'):
    P_KW[k] = 'SeqBool'
for k in (b'MESH', b'SKINMESH', b'CHANGETEXXET', b'MULTITEXXET', b'ANIXET',
          b'TRACEPARTICLELIST', b'FINALPARTICLELIST', b'ANINAME'):
    P_KW[k] = 'SeqString'
for k in (b'LIFETIME', b'EMITRATE', b'SPHERICAL_EMITRADIUS', b'SPHERICAL_EMITAZIMUTH',
          b'SPHERICAL_EMITPOLAR', b'NUMPARTICLES', b'TRIGGERCOUNT', b'TRIGGERTIME',
          b'DRAWCOUNT', b'LANDPOS', b'LAYER', b'SCREWVALUE', b'SCREWROTATESPEED'):
    P_KW[k] = 'SeqNumber'
for k in (b'GRAVITY', b'EMITRADIUS', b'EMITRADIUSMIN', b'SPHERICAL_EMITROTATION',
          b'BLACKHOLEPOS', b'LIGHTPOS', b'ADDROTATEREL'):
    P_KW[k] = 'SeqVector'
for k in (b'DIRSPEED', b'BLACKHOLETIME', b'EVENTTIMER', b'RESETCRASH', b'STRETCH', b'SCALE'):
    P_KW[k] = 'EvNumber'
for k in (b'TEX0UV', b'TEX1UV', b'TEX2UV'):
    P_KW[k] = 'EvVector2'
for k in (b'VELOCITY', b'POSITION', b'ROTATE', b'SIZE', b'CRASH'):
    P_KW[k] = 'EvVector'
P_KW[b'COLOR'] = 'EvColor'
P_KW[b'TEXTURE'] = 'EvString'
# EventFactory: POSITION is classified as a vector property but *does* exist
P_EVENTS = {b'SIZE', b'SCALE', b'EVENTTIMER', b'COLOR', b'VELOCITY', b'POSITION',
            b'ROTATE', b'DIRSPEED', b'BLACKHOLETIME', b'RESETCRASH', b'CRASH',
            b'TEXTURE', b'TEX0UV', b'TEX1UV', b'TEX2UV', b'STRETCH'}

# ---- XMeshPlayer keyword table (CXMeshPlayerTokenizer::DetermineTokenType,
#      HK: EVENT_SCENE on, FIX_TEMP_MESH_BILLBOARD off)
M_KW = {
    b'XMESHPLAYER': 'KwSystem', b'TEMPLET': 'KwBlock', b'RANDOM': 'KwRandom',
    b'XYZ': 'KwXYZ', b'RGBA': 'KwRGBA', b'FADE': 'KwFade', b'GLOBAL': 'KwGlobal',
    b'DIE': 'KwDie', b'ANIM': 'KwAnim', b'INITIAL': 'KwInitial', b'FINAL': 'KwFinal',
    b'FROM': 'KwFrom', b'XY': 'KwXY', b'SO': 'KwSo', b'AT': 'KwAt', b'TO': 'KwTo',
    b'SOURCEBLENDMODE': 'SeqBlend', b'DESTBLENDMODE': 'SeqBlend',
    b'LIFETYPE': 'SeqLifeType', b'DIETYPE': 'SeqLifeType', b'MESHTYPE': 'SeqMeshType',
    b'RENDERTYPE': 'SeqRenderType', b'CARTOONTEXTYPE': 'SeqCartoonTexType',
    b'CULLMODE': 'SeqCull', b'BILLBOARDTYPE': 'SeqBillboard',
}
for k in (b'USEDIEEVENT', b'ZENABLE', b'ZWRITEENABLE', b'USELAND',
          b'SET_LAND_HEIGHT_ON_START', b'CRASHLAND', b'USESLASHTRACE', b'FORCELAYER',
          b'APPLYUNITSCALE', b'ALPHATEST'):
    M_KW[k] = 'SeqBool'
for k in (b'PLAYCOUNT', b'LIFETIME', b'DIEPLAYCOUNT', b'DIELIFETIME', b'OUTLINEWIDE',
          b'LIGHTFLOWWIDE', b'DRAWCOUNT', b'LANDPOS', b'LAYER', b'ELASTICCOEFF',
          b'ELASTICCOEFF_X', b'SLASH_TRACE_TYPE', b'SLASH_TRACE_CURVE_TYPE',
          b'NOT_CHECK_LAND_TIME'):
    M_KW[k] = 'SeqNumber'
for k in (b'MESHNAME', b'CHANGETEXXET', b'MULTITEXXET', b'ANIPACKAGE',
          b'SLASH_TRACE_TEXTURE'):
    M_KW[k] = 'SeqString'
for k in (b'LIGHTPOS', b'GRAVITY', b'BLACKHOLEPOS'):
    M_KW[k] = 'SeqVector'
for k in (b'COLOR', b'OUTLINECOLOR'):
    M_KW[k] = 'EvColor'
for k in (b'ANINAME', b'TEXTURECHANGE', b'SOUND'):
    M_KW[k] = 'EvString'
for k in (b'ANISPEED', b'DIRSPEED', b'BLACKHOLETIME', b'RESETCRASH', b'LIGHTFLOWIMPACT'):
    M_KW[k] = 'EvNumber'
for k in (b'SIZE', b'VELOCITY', b'ROTATE', b'CRASH', b'POSITION', b'LIGHTFLOWPOINT'):
    M_KW[k] = 'EvVector'
for k in (b'TEX0UV', b'TEX1UV', b'TEX2UV'):
    M_KW[k] = 'EvVector2'
M_KW[b'SLASHTRACE'] = 'EvBool'
M_KW[b'RENDER_TYPE'] = 'EvRenderType'
M_EVENTS = {b'ANINAME', b'ANISPEED', b'SLASHTRACE', b'COLOR', b'OUTLINECOLOR', b'SIZE',
            b'POSITION', b'VELOCITY', b'TEX0UV', b'TEX1UV', b'TEX2UV', b'ROTATE',
            b'DIRSPEED', b'BLACKHOLETIME', b'CRASH', b'RESETCRASH', b'LIGHTFLOWIMPACT',
            b'LIGHTFLOWPOINT', b'SOUND', b'RENDER_TYPE'}   # no TEXTURECHANGE


def _classifier(kw):
    def classify(v):
        t = _base_type(v)
        if t is not None:
            return t
        u = _upper(v)
        if u in kw:
            return kw[u]
        if u.startswith(b'D3DBLEND_'):
            return 'BlendValue'
        if u.startswith(b'D3DCULL_') and b'CULLMODE' in kw:
            return 'CullValue'
        return UNKNOWN
    return classify


# The XMeshPlayer table has no D3DCULL_ token type: CULLMODE values are matched
# by string in ProcessCullMode (only CCW/CW/NONE).  Particle uses CullMode type.
_P_CLASSIFY = _classifier(P_KW)


def _m_classify(v):
    t = _base_type(v)
    if t is not None:
        return t
    u = _upper(v)
    if u in M_KW:
        return M_KW[u]
    if u.startswith(b'D3DBLEND_'):
        return 'BlendValue'
    return UNKNOWN


BLEND = {b'D3DBLEND_ZERO': 1, b'D3DBLEND_ONE': 2, b'D3DBLEND_SRCCOLOR': 3,
         b'D3DBLEND_INVSRCCOLOR': 4, b'D3DBLEND_SRCALPHA': 5, b'D3DBLEND_INVSRCALPHA': 6,
         b'D3DBLEND_DESTALPHA': 7, b'D3DBLEND_INVDESTALPHA': 8, b'D3DBLEND_DESTCOLOR': 9,
         b'D3DBLEND_INVDESTCOLOR': 10, b'D3DBLEND_SRCALPHASAT': 11,
         b'D3DBLEND_BOTHSRCALPHA': 12, b'D3DBLEND_BOTHINVSRCALPHA': 13,
         b'D3DBLEND_BLENDFACTOR': 14, b'D3DBLEND_INVBLENDFACTOR': 15}
P_CULL = {b'D3DCULL_NONE': 1, b'D3DCULL_CW': 2, b'D3DCULL_CCW': 3,
          b'D3DCULL_FORCE_DWORD': 0x7fffffff}
M_CULL = {b'D3DCULL_CCW': 3, b'D3DCULL_CW': 2, b'D3DCULL_NONE': 1}
BILLBOARD = {b'BT_ALL': 'BT_ALL', b'BT_NONE': 'BT_NONE', b'BT_X': 'BT_X',
             b'BT_Y': 'BT_Y', b'BT_Z': 'BT_Z'}
P_TYPE = {b'PT_3D_PLANE': 0, b'PT_2D_PLANE': 1, b'PT_MESH': 2, b'PT_SKINMESH': 3}
P_MESH_RENDER = {b'RT_REAL_COLOR', b'RT_CARTOON', b'RT_CARTOON_BLACK_EDGE',
                 b'RT_CARTOON_COLOR_EDGE'}
M_RENDER = {b'RT_REAL_COLOR', b'RT_CARTOON_BLACK_EDGE', b'RT_CARTOON_COLOR_EDGE',
            b'RT_CARTOON', b'RT_LIGHT_FLOW_WORLD_X', b'RT_LIGHT_FLOW_WORLD_Y',
            b'RT_LIGHT_FLOW_WORLD_Z', b'RT_LIGHT_FLOW_WORLD_POINT',
            b'RT_LIGHT_FLOW_LOCAL_X', b'RT_LIGHT_FLOW_LOCAL_Y', b'RT_LIGHT_FLOW_LOCAL_Z',
            b'RT_LIGHT_FLOW_LOCAL_POINT', b'RT_CARTOON_FADE', b'RT_CARTOON_FADE_NONTEX',
            b'RT_BLACK_EDGE', b'RT_COLOR_EDGE'}
M_LIFE = {b'LT_PLAY_COUNT': 0, b'LT_TIME': 1, b'LT_MANUAL': 2}
M_MESH = {b'X_MESH': 0, b'X_SKIN_MESH': 1}
M_CTT = {b'CTT_NORMAL': 0, b'CTT_RED': 1}
XAP = {b'XAP_LOOP', b'XAP_ONE', b'XAP_ONE_WAIT'}

# Events whose FadeAllowed() returns true (others throw on "fade so").
P_FADE = {b'SIZE', b'SCALE', b'COLOR', b'VELOCITY', b'POSITION', b'ROTATE',
          b'DIRSPEED', b'TEX0UV', b'TEX1UV', b'TEX2UV', b'STRETCH', b'CRASH',
          b'RESETCRASH'}
M_FADE = {b'CRASH', b'COLOR', b'OUTLINECOLOR', b'SIZE', b'POSITION', b'VELOCITY',
          b'TEX0UV', b'TEX1UV', b'TEX2UV', b'ROTATE', b'DIRSPEED', b'LIGHTFLOWIMPACT',
          b'LIGHTFLOWPOINT'}


class ScriptError(Exception):
    pass


def _atof(b):
    """C atof(): longest valid prefix, 0.0 if none."""
    s = b.decode('latin-1')
    best = 0.0
    for j in range(len(s), 0, -1):
        try:
            best = float(s[:j])
            break
        except ValueError:
            continue
    return best


class Parser:
    def __init__(self, toks, kind):
        self.t = toks
        self.i = 0
        self.kind = kind  # 'particle' | 'xmesh'

    # NextToken(): ++iter, throws "Unexpected end-of-file." at end
    def cur(self):
        if self.i >= len(self.t):
            raise ScriptError('Unexpected end-of-file.')
        return self.t[self.i]

    def next(self):
        self.i += 1
        if self.i >= len(self.t):
            raise ScriptError('Unexpected end-of-file.')
        return self.t[self.i]

    def err(self, msg):
        tok = self.t[self.i] if self.i < len(self.t) else None
        where = ('line %d near %r' % (tok.line, tok.v.decode('cp949', 'replace'))) if tok else 'EOF'
        raise ScriptError('%s (%s)' % (msg, where))

    # ---- values
    def number(self):
        tk = self.cur()
        if tk.t == 'KwRandom':
            if self.next().t != OPAREN: self.err('Expecting ( after Random')
            if self.next().t != REAL: self.err('Expecting first number within Random')
            lo = _atof(self.cur().v)
            if self.next().t != COMMA: self.err('Expecting comma within Random')
            if self.next().t != REAL: self.err('Expecting second number within Random')
            hi = _atof(self.cur().v)
            if self.next().t != CPAREN: self.err('Missing close paren on Random')
            self.next()
            return [lo, hi]
        if tk.t == REAL:
            v = _atof(tk.v)
            self.next()
            return v
        self.err('Expecting either Random(...) or a number value')

    def vec(self, kw, n):
        if self.cur().t != kw: self.err('Expecting %s(...)' % kw[2:])
        if self.next().t != OPAREN: self.err('Expecting (')
        comps = []
        for j in range(n):
            self.next()
            comps.append(self.number())
            if j < n - 1 and self.cur().t != COMMA: self.err('components must be separated by a comma')
        if self.cur().t != CPAREN: self.err('Expecting ) to close vector')
        self.next()
        return comps

    def enum(self, table, what):
        key = self.cur().v
        # particle ProcessParticleType / MeshRenderType / Billboard / Bool compare
        # the *already upper-cased* token text (DetermineTokenType upper-cases
        # every non-punctuation token).
        u = _upper(key)
        if u not in table: self.err('Invalid %s' % what)
        self.next()
        return u.decode()

    def boolean(self):
        u = _upper(self.cur().v)
        if u not in (b'TRUE', b'FALSE'): self.err('Invalid bool')
        self.next()
        return u == b'TRUE'

    def string(self):
        v = self.cur().v
        if v[:1] == b'"' and v[-1:] == b'"' and len(v) >= 2:
            v = v[1:-1]
        elif v[:1] == b'"':
            v = v[1:]
        self.next()
        return v.decode('cp949', 'replace')

    def quoted(self):
        if self.cur().t != QUOTE: self.err('Expected quoted string')
        return self.string()

    def equals(self):
        if self.next().t != EQUALS: self.err('Expected equals sign')
        self.next()

    # ---- top level
    def parse(self):
        if len(self.t) < 2: raise ScriptError('This script is too small to be valid.')
        if self.cur().t != 'KwSystem': self.err('First word must be the system keyword')
        if self.next().t != QUOTE: self.err('Must name the system')
        name = self.string()
        if self.cur().t != REAL: self.err('Must have version number')
        ver = _atof(self.cur().v)
        if self.next().t != OBRACE: self.err('Missing opening brace')
        blocks = []
        out = {'kind': self.kind, 'name': name, 'version': ver, 'blocks': blocks}
        self.next()
        while self.cur().t != CBRACE:
            if self.cur().t != 'KwBlock': self.err('Unexpected token in system block')
            blocks.append(self.block())
        # trailing tokens after the final '}' are ignored by the client
        self.i += 1
        out['trailing_tokens'] = max(0, len(self.t) - self.i)
        return out

    def block(self):
        if self.next().t != QUOTE: self.err('Must name block')
        name = self.string()
        if self.cur().t != OBRACE: self.err('Expected opening brace for block')
        self.next()
        props = collections.OrderedDict()
        events = []
        started = False
        lifetime_max = 0.0
        while self.cur().t != CBRACE:
            tk = self.cur()
            t = tk.t
            key = _upper(tk.v).decode()
            if isinstance(t, str) and t.startswith('Seq'):
                if started: self.err('Cannot specify any sequence properties after specifying events')
                self.equals()
                val = self.seq_value(t)
                if key in ('TRACEPARTICLELIST', 'FINALPARTICLELIST'):
                    props.setdefault(key, []).append(val)
                else:
                    props[key] = val
                if self.kind == 'particle' and key == 'LIFETIME':
                    lifetime_max = val[1] if isinstance(val, list) else val
            elif self.kind == 'particle' and t in ('KwFade', 'KwAt', 'KwFrom', 'KwTo', 'KwInitial', 'KwFinal'):
                started = True
                events.append(self.event(None, lifetime_max))
            elif self.kind == 'xmesh' and t in ('KwGlobal', 'KwDie', 'KwAnim'):
                started = True
                area = t[2:].lower()
                self.next()
                events.append(self.event(area, 0.0))
            else:
                self.err('Unexpected token in block')
        self.next()
        return {'name': name, 'props': props, 'events': events}

    def seq_value(self, t):
        if t == 'SeqNumber':
            return self.number()
        if t == 'SeqVector':
            return self.vec('KwXYZ', 3)
        if t == 'SeqBlend':
            if self.cur().t != 'BlendValue': self.err('Expecting alpha blend mode')
            u = _upper(self.cur().v)
            if u not in BLEND: self.err('Invalid alpha blending mode')
            self.next()
            return u.decode()
        if t == 'SeqCull':
            if self.kind == 'particle':
                if self.cur().t != 'CullValue': self.err('Expecting cull mode')
                return self.enum(P_CULL, 'cull mode')
            return self.enum(M_CULL, 'cull mode')
        if t == 'SeqBillboard':
            return self.enum(BILLBOARD, 'billboard type')
        if t == 'SeqBool':
            return self.boolean()
        if t == 'SeqString':
            return self.string()
        if t == 'SeqParticleType':
            return self.enum(P_TYPE, 'particle type')
        if t == 'SeqMeshRenderType':
            return self.enum(P_MESH_RENDER, 'mesh render type')
        if t == 'SeqLifeType':
            return self.enum(M_LIFE, 'life type')
        if t == 'SeqMeshType':
            return self.enum(M_MESH, 'mesh type')
        if t == 'SeqRenderType':
            return self.enum(M_RENDER, 'render type')
        if t == 'SeqCartoonTexType':
            return self.enum(M_CTT, 'cartoon tex type')
        self.err('Unknown sequence property type')

    def time(self, lifetime_max):
        fade = False
        final = False
        if self.cur().t == 'KwFade':
            if self.next().t != 'KwSo': self.err('Expecting "so" after "fade"')
            fade = True
            self.next()
        t = self.cur().t
        if t == 'KwFrom':
            self.next()
            a = self.number()
            if self.cur().t != 'KwTo': self.err('Expecting "To" after "From"')
            self.next()
            b = self.number()
            lo = a[0] if isinstance(a, list) else a
            hi = b[1] if isinstance(b, list) else b
            rng = [lo, hi]
        elif t == 'KwAt':
            self.next()
            a = self.number()
            rng = a if isinstance(a, list) else [a, a]
        elif t == 'KwInitial':
            if fade: self.err('Cannot use "fade so" modifier on "initial" times')
            rng = [0.0, 0.0]
            self.next()
        elif t == 'KwFinal':
            if self.kind == 'particle':
                rng = [0.0, lifetime_max]   # Particle: [InitialTime, Lifetime.max]
            else:
                rng = [0.0, 0.0]            # XMeshPlayer: m_bFinal flag instead
                final = True
            self.next()
        else:
            self.err('Expected time specifier')
        return rng, fade, final

    def event(self, area, lifetime_max):
        rng, fade, final = self.time(lifetime_max)
        tk = self.cur()
        if not (isinstance(tk.t, str) and tk.t.startswith('Ev')):
            self.err('Expecting property after time specifier')
        key = _upper(tk.v)
        known = P_EVENTS if self.kind == 'particle' else M_EVENTS
        if key not in known: self.err('Unknown event type')
        fade_ok = P_FADE if self.kind == 'particle' else M_FADE
        if fade and key not in fade_ok: self.err('Fading is not supported on this event')
        self.equals()
        t = tk.t
        extra = None
        if t == 'EvNumber':
            val = self.number()
        elif t == 'EvVector':
            val = self.vec('KwXYZ', 3)
        elif t == 'EvVector2':
            val = self.vec('KwXY', 2)
        elif t == 'EvColor':
            val = self.vec('KwRGBA', 4)
        elif t == 'EvString':
            val = self.quoted() if self.kind == 'particle' else self.string()
            if self.kind == 'xmesh' and key == b'ANINAME':
                if self.cur().t != COMMA: self.err('Expected comma sign')
                self.next()
                u = _upper(self.cur().v)
                if u not in XAP: self.err('Invalid AniName play type')
                extra = u.decode()
                self.next()
        elif t == 'EvBool':
            val = self.boolean()
        elif t == 'EvRenderType':
            val = self.enum(M_RENDER, 'render type')
        else:
            self.err('bad event type')
        ev = {'prop': key.decode(), 'time': rng, 'fade': fade, 'value': val}
        if area:
            ev['area'] = area
        if final:
            ev['final'] = True
        if extra:
            ev['playType'] = extra
        return ev


def parse(data):
    """Return parsed dict; raises ScriptError.  Kind chosen by the first word."""
    first = data.lstrip()[:16].upper()
    if first.startswith(b'XMESHPLAYER'):
        toks = tokenize(data, _m_classify)
        return Parser(toks, 'xmesh').parse()
    toks = tokenize(data, _P_CLASSIFY)
    return Parser(toks, 'particle').parse()


def is_effect_script(data):
    h = data.lstrip(b'\xef\xbb\xbf \t\r\n')[:16].upper()
    return h.startswith(b'PARTICLESYSTEM') or h.startswith(b'XMESHPLAYER')


# ---------------------------------------------------------------- commands

def _stats(paths):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import kom
    import kom_pack
    cnt = collections.Counter()
    seen = set()
    errs = []
    names = collections.Counter()
    for p in paths:
        _, files = kom.read_kom(p)
        for at, raw in files:
            nm = at['Name']
            if not nm.lower().endswith('.txt'):
                continue
            key = (nm.lower(), at.get('Checksum'), at.get('Size'))
            if key in seen:
                continue
            seen.add(key)
            try:
                data = kom_pack.decode_member(at, raw)
            except Exception as e:  # noqa
                cnt[('decode_error',)] += 1
                errs.append('%s\t%s\tdecode %s' % (os.path.basename(p), nm, e))
                continue
            if not is_effect_script(data):
                cnt[('not_effect',)] += 1
                continue
            try:
                d = parse(data)
            except ScriptError as e:
                cnt[('parse_error',)] += 1
                errs.append('%s\t%s\t%s' % (os.path.basename(p), nm, e))
                continue
            k = d['kind']
            cnt[(k, '#files')] += 1
            cnt[(k, '#blocks')] += len(d['blocks'])
            if d['trailing_tokens']:
                cnt[(k, '#files_with_trailing_tokens')] += 1
            for b in d['blocks']:
                names[(k, b['name'])] += 1
                for pk in b['props']:
                    cnt[(k, 'prop', pk)] += 1
                for ev in b['events']:
                    cnt[(k, 'event', ev.get('area', '-'), ev['prop'], 'fade' if ev['fade'] else 'set')] += 1
    cnt[('dup_block_names', 'particle')] = sum(1 for (k, _), c in names.items() if k == 'particle' and c > 1)
    cnt[('dup_block_names', 'xmesh')] = sum(1 for (k, _), c in names.items() if k == 'xmesh' and c > 1)
    for k in sorted(cnt, key=lambda x: tuple(map(str, x))):
        print('\t'.join(map(str, k)) + '\t' + str(cnt[k]))
    for e in errs:
        print('ERR\t' + e, file=sys.stderr)
    print('errors\t%d' % len(errs))


def _selftest():
    s = (b'ParticleSystem "T" 1.00\r\n{\r\n  EventSequence "A" -- c\r\n  {\r\n'
         b'    Lifetime = Random(1, 2)\r\n    ParticleType = PT_3D_PLANE\r\n'
         b'    SourceBlendMode = D3DBLEND_ONE // x\r\n    Mesh = "a.Y"\r\n'
         b'    Initial Color = RGBA(1,1,1,1)\r\n'
         b'    Fade so Final Size = XYZ(0, Random(-1,1), 0)\r\n  }\r\n}\r\n')
    d = parse(s)
    b = d['blocks'][0]
    assert b['props']['LIFETIME'] == [1.0, 2.0]
    assert b['events'][1]['time'] == [0.0, 2.0] and b['events'][1]['fade']
    assert b['events'][1]['value'][1] == [-1.0, 1.0]
    m = (b'XMESHPLAYER "G" 1.00\n{\n TEMPLET "X"\n {\n  MeshName = "a.X"\n'
         b'  LifeType = LT_PLAY_COUNT\n  CullMode = D3DCULL_NONE\n'
         b'  Global Initial AniName = "Go", XAP_ONE\n'
         b'  Die Fade so From 0.5 to 1 Size = XYZ(0,0,0)\n }\n}\n')
    d = parse(m)
    e = d['blocks'][0]['events']
    assert e[0]['playType'] == 'XAP_ONE' and e[1]['area'] == 'die' and e[1]['time'] == [0.5, 1.0]
    for bad in (b'ParticleSystem "T" 1 { EventSequence "A" { Initial Color = RGBA(1,1,1,1) Lifetime = 1 } }',
                b'XMESHPLAYER "G" 1 { TEMPLET "X" { Initial Size = XYZ(0,0,0) } }',
                b'ParticleSystem "T" 1 { EventSequence "A" { Fade so Initial Size = XYZ(0,0,0) } }'):
        try:
            parse(bad)
        except ScriptError:
            continue
        raise AssertionError(bad)
    print('selftest OK')


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd = argv[1]
    if cmd == 'selftest':
        _selftest()
        return 0
    if cmd == 'json':
        d = parse(open(argv[2], 'rb').read())
        json.dump(d, sys.stdout, ensure_ascii=False, indent=1)
        print()
        return 0
    if cmd == 'check':
        bad = 0
        for p in argv[2:]:
            try:
                d = parse(open(p, 'rb').read())
                print('%s\tOK\t%s\t%d blocks' % (p, d['kind'], len(d['blocks'])))
            except ScriptError as e:
                bad += 1
                print('%s\tERR\t%s' % (p, e))
        return 1 if bad else 0
    if cmd == 'stats':
        _stats(argv[2:])
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
