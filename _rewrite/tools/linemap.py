#!/usr/bin/env python3
"""Line-map script reader (docs/12_client_assets.md §7).

Line maps are ordinary Lua chunks (LuaJIT bytecode inside the KOM; use the
ljdec output, e.g. /tmp/hk/lua/*LineMap*.lua) that call methods on the global
`g_pLineMap`.  This tool evaluates the restricted Lua subset those files use
(method calls with literal / table / D3DXVECTOR3(...) / ENUM.NAME / TRUE /
FALSE arguments) and then applies the *client* semantics of
CKTDGLineMap::AddLine_LUA & co. for the HK build:

  * line index = order of successful AddLine_LUA calls (LINE_NUM is ignored);
  * LINE_DEPTH != 0 -> the line is discarded (LINKED_LINEMAP_JUMP_MONSTER_TEST
    is not defined in HK) and does NOT consume an index;
  * IS_UNDERWATER -> dust type forced to LDT_WATER_SPLASH;
  * KLuaManager bool = (int)number != 0; Lua booleans are *not* numbers and
    fall back to the default.

Usage:
  linemap.py json  <file.lua>        dump the evaluated line map
  linemap.py stats <file.lua|dir...> aggregate key/enum counts & anomalies
  linemap.py selftest
"""
import collections
import json
import math
import os
import re
import sys

ENUMS = {
    'LINE_TYPE': {'LT_INVALID': -1, 'LT_NORMAL': 0, 'LT_WALL': 1, 'LT_POTAL': 2,
                  'LT_HOLE': 3, 'LT_JUMP_UP_REL': 4, 'LT_JUMP_UP_ABS': 5,
                  'LT_BUNGEE': 6, 'LT_MONSTER_ROAD': 7, 'LT_UNIT_ROAD': 8,
                  'LT_OTHER_ROAD': 9, 'LT_CLIFF': 10},
    'LINE_DUST_TYPE': {'LDT_DEFALT_DUST': 0, 'LDT_WATER_SPLASH': 1},
    'LINEMAP_DIRECTION_OPTION': {'LDO_NONE': 0, 'LDO_LEFT': 1, 'LDO_RIGHT': 2},
    'LINE_CAMERA_TYPE': {'LCT_INVALID': 0, 'LCT_ABSOULTE_POSITION': 1,
                         'LCT_RELATIE_POSITION': 2},
    'TRIGGER_MESH_ACTION_TYPE': {'TAT_MESH_NONE': 0, 'TAT_MESH_CHANGE_ANIM': 1,
                                 'TAT_MESH_CHANGE_SPEED': 2},
    'TRIGGER_LINE_ACTION_TYPE': {'TAT_LINE_NONE': 0, 'TAT_LINE_CHANGE_ENABLE': 1,
                                 'TAT_LINE_CHANGE_SPEED': 2,
                                 'TAT_LINE_CHANGE_JUMPSPEED': 3,
                                 'TAT_LINE_CHANGE_CAMERA': 4,
                                 'TAT_LINE_CHANGE_CANPASS': 5,
                                 'TAT_LINE_CHANGE_TELEPORT': 6},
    'TRIGGER_ETC_ACTION_TYPE': {'TAT_ETC_NONE': 0, 'TAT_ETC_PLAY_SOUND': 1,
                                'TAT_ETC_DURATION_TIME': 2, 'TAT_ETC_CAMERA': 3,
                                'TAT_ETC_CAMERA_SHAKE': 4, 'TAT_ETC_ACTIVE_LAYER': 5},
}
GLOBALS = {'TRUE': 1, 'FALSE': 0}
LT_NAME = {v: k for k, v in ENUMS['LINE_TYPE'].items()}


class LuaError(Exception):
    pass


class Vec3(tuple):
    def __new__(cls, x=0.0, y=0.0, z=0.0):
        return tuple.__new__(cls, (float(x), float(y), float(z)))


_TOK = re.compile(r'''
    (?P<ws>\s+)
  | (?P<lcomment>--\[(?P<eq>=*)\[.*?\](?P=eq)\])
  | (?P<comment>--[^\n]*)
  | (?P<num>0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)
  | (?P<str>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')
  | (?P<name>[A-Za-z_][A-Za-z_0-9]*)
  | (?P<op>\.\.|==|~=|<=|>=|[-+*/%^#(){}\[\];:,.=<>])
''', re.S | re.X)


def lex(src):
    out = []
    pos = 0
    line = 1
    n = len(src)
    while pos < n:
        m = _TOK.match(src, pos)
        if not m:
            raise LuaError('line %d: bad char %r' % (line, src[pos]))
        k = m.lastgroup
        txt = m.group(0)
        if k in ('num', 'str', 'name', 'op'):
            out.append((k if k != 'lcomment' else 'comment', txt, line))
        line += txt.count('\n')
        pos = m.end()
    out.append(('eof', '', line))
    return out


def _unescape(s):
    body = s[1:-1]
    return re.sub(r'\\(.)', lambda m: {'n': '\n', 't': '\t', 'r': '\r'}.get(m.group(1), m.group(1)), body)


class Eval:
    """Evaluates `g_pLineMap:Method(args)` statements (plus `X = expr`)."""

    def __init__(self, src):
        self.t = lex(src)
        self.i = 0
        self.calls = []
        self.env = {}
        self.undefined = collections.Counter()

    def peek(self, k=0):
        return self.t[self.i + k]

    def take(self, kind=None, val=None):
        tk = self.t[self.i]
        if (kind and tk[0] != kind) or (val is not None and tk[1] != val):
            raise LuaError('line %d: expected %s %s, got %r' % (tk[2], kind, val, tk[1]))
        self.i += 1
        return tk

    def run(self):
        while self.peek()[0] != 'eof':
            if self.peek()[1] == ';':
                self.i += 1
                continue
            self.statement()
        return self.calls

    def statement(self):
        tk = self.take('name')
        if self.peek()[1] == ':':
            self.take('op', ':')
            meth = self.take('name')[1]
            args = self.args()
            self.calls.append((tk[1], meth, args, tk[2]))
        elif self.peek()[1] == '=':
            self.take('op', '=')
            self.env[tk[1]] = self.expr()
        else:
            raise LuaError('line %d: unsupported statement at %r' % (tk[2], tk[1]))

    def args(self):
        if self.peek()[1] == '{':
            return [self.table()]
        if self.peek()[0] == 'str':
            return [_unescape(self.take()[1])]
        self.take('op', '(')
        out = []
        if self.peek()[1] != ')':
            out.append(self.expr())
            while self.peek()[1] == ',':
                self.i += 1
                out.append(self.expr())
        self.take('op', ')')
        return out

    def expr(self):
        tk = self.peek()
        if tk[1] == '-':
            self.i += 1
            v = self.expr()
            return -v
        if tk[0] == 'num':
            self.i += 1
            s = tk[1]
            return float(int(s, 16)) if s[:2].lower() == '0x' else float(s)
        if tk[0] == 'str':
            self.i += 1
            return _unescape(tk[1])
        if tk[1] == '{':
            return self.table()
        if tk[0] == 'name':
            self.i += 1
            nm = tk[1]
            if nm == 'true':
                return True
            if nm == 'false':
                return False
            if nm == 'nil':
                return None
            if self.peek()[1] == '.':
                self.i += 1
                fld = self.take('name')[1]
                if nm not in ENUMS or fld not in ENUMS[nm]:
                    raise LuaError('line %d: unknown enum %s.%s' % (tk[2], nm, fld))
                return float(ENUMS[nm][fld])
            if self.peek()[1] == '(':
                a = self.args()
                if nm == 'D3DXVECTOR3':
                    return Vec3(*a)
                if nm == 'D3DXVECTOR2':
                    return tuple(float(x) for x in a)
                raise LuaError('line %d: unknown function %s' % (tk[2], nm))
            if nm in GLOBALS:
                return float(GLOBALS[nm])
            if nm in self.env:
                return self.env[nm]
            # undefined global -> nil (e.g. 'True'/'False' typos in two Velder
            # maps); a nil table field is simply absent -> client default.
            self.undefined[nm] += 1
            return None
        raise LuaError('line %d: unexpected %r' % (tk[2], tk[1]))

    def table(self):
        self.take('op', '{')
        d = collections.OrderedDict()
        arr = 1
        while self.peek()[1] != '}':
            if self.peek()[0] == 'name' and self.peek(1)[1] == '=':
                k = self.take()[1]
                self.take('op', '=')
                v = self.expr()
                if v is not None:
                    d[k] = v
            elif self.peek()[1] == '[':
                self.i += 1
                k = self.expr()
                self.take('op', ']')
                self.take('op', '=')
                d[k] = self.expr()
            else:
                d[float(arr)] = self.expr()
                arr += 1
            if self.peek()[1] in (',', ';'):
                self.i += 1
        self.take('op', '}')
        return d


# ------------------------------------------------- KLuaManager value readers

def _num(t, k, default):
    v = t.get(k)
    return v if isinstance(v, float) and not isinstance(v, bool) else default


def _int(t, k, default):
    v = t.get(k)
    if isinstance(v, float) and not isinstance(v, bool):
        return int(v)        # (int)lua_tonumber -> truncation toward zero
    return default


def _bool(t, k, default):
    v = t.get(k)
    if isinstance(v, float) and not isinstance(v, bool):
        return int(v) != 0
    return default           # Lua true/false are not numbers -> default


def _str(t, k, default):
    v = t.get(k)
    if isinstance(v, str):
        return v
    if isinstance(v, float):
        return ('%.14g' % v)  # lua_tostring on a number
    return default


def _vec(t, k):
    v = t.get(k)
    return list(v) if isinstance(v, Vec3) else [0.0, 0.0, 0.0]


LINE_KEYS = {
    'LINE_TYPE', 'ENABLE', 'POTAL_GROUP', 'STOP_FACTOR', 'DUST_TYPE', 'BEFORE_LINE',
    'NEXT_LINE', 'CAN_DOWN', 'LINE_SET', 'SPEED', 'JUMP_SPEED_X', 'JUMP_SPEED_Y',
    'TELEPORT_LINE', 'ENABLE_WALL_JUMP', 'MONSTER_ALLOWED', 'CAN_PASS',
    'CLIFF_HEIGHT', 'CAMERA_INDEX', 'OTHER_ROAD_UP', 'TRIGGER_ID', 'TRIGGER_ON_LINE',
    'IS_UNDERWATER', 'UNDERWATER_HEIGHT', 'UNDERWATER_BUOYANCY',
    'UNDERWATER_RESISTANCE', 'UNDERWATER_ANIMSPEED', 'UNDERWATER_VARIANCEOXYEN',
    'UNIT_COLOR_R', 'UNIT_COLOR_G', 'UNIT_COLOR_B', 'FORCE_CHANGE_COLOR',
    'TEMP_LINE_MAP', 'LINEMAP_DIRECTION_OPTION', 'JUMP_REL_UP_KEYSTOP_TIME',
    'CHANGE_LINE_TYPE_AFTER_CLEAR_STAGE', 'CHANGE_AFTER_CLEAR_STAGE',
    'CHANGE_AFTER_CLEAR_SUB_STAGE', 'PORTAL_WHEN_ACTIVE_RAID', 'LINE_DEPTH',
    'START_POS', 'END_POS'}


# ---- lua_tinker::read<T> for C++ method arguments (LuaCommon/lua_tinker.cpp)
def _pad(a, n):
    return list(a) + [None] * (n - len(a))


def _tk_num(v):
    return float(v) if isinstance(v, float) and not isinstance(v, bool) else 0.0


def _tk_int(v):
    return int(_tk_num(v))         # (int)lua_tonumber, nil/other -> 0


def _tk_bool(v):
    if isinstance(v, bool):
        return v                   # lua_toboolean
    return _tk_num(v) != 0         # else lua_tonumber != 0 (nil -> false)


def _tk_vec(v):
    if isinstance(v, Vec3):
        return list(v)
    raise LuaError('D3DXVECTOR3 argument expected (client would read NULL userdata)')


def make_line(t):
    """CKTDGLineMap::AddLine_LUA (HK).  Returns (line dict | None if dropped)."""
    L = collections.OrderedDict()
    L['lineType'] = _int(t, 'LINE_TYPE', 0)
    L['enable'] = _bool(t, 'ENABLE', True)
    L['potalGroup'] = _int(t, 'POTAL_GROUP', -1)
    L['stopFactor'] = _num(t, 'STOP_FACTOR', 1.0)
    L['dustType'] = _int(t, 'DUST_TYPE', 0)
    L['beforeLine'] = _int(t, 'BEFORE_LINE', -1)
    L['nextLine'] = _int(t, 'NEXT_LINE', -1)
    L['canDown'] = _bool(t, 'CAN_DOWN', True)
    L['lineSet'] = _int(t, 'LINE_SET', -1)
    L['speed'] = _num(t, 'SPEED', 0.0)
    L['jumpSpeed'] = [_num(t, 'JUMP_SPEED_X', 0.0), _num(t, 'JUMP_SPEED_Y', 0.0)]
    L['teleportLine'] = _int(t, 'TELEPORT_LINE', -1)
    L['enableWallJump'] = _bool(t, 'ENABLE_WALL_JUMP', False)
    L['monsterAllowed'] = _bool(t, 'MONSTER_ALLOWED', True)
    L['canPass'] = _bool(t, 'CAN_PASS', True)
    L['cliffHeight'] = _num(t, 'CLIFF_HEIGHT', 0.0)
    L['cameraIndex'] = _int(t, 'CAMERA_INDEX', -1)
    L['otherRoadUp'] = _bool(t, 'OTHER_ROAD_UP', False)
    L['triggerId'] = _int(t, 'TRIGGER_ID', -1)
    L['triggerOnLine'] = _bool(t, 'TRIGGER_ON_LINE', True)
    L['underWater'] = _bool(t, 'IS_UNDERWATER', False)
    L['waterHeight'] = _num(t, 'UNDERWATER_HEIGHT', 0.0)
    L['buoyancy'] = _num(t, 'UNDERWATER_BUOYANCY', 0.6)
    L['resistance'] = _num(t, 'UNDERWATER_RESISTANCE', 0.8)
    L['animSpeed'] = _num(t, 'UNDERWATER_ANIMSPEED', 0.9)
    L['varianceOxygen'] = _num(t, 'UNDERWATER_VARIANCEOXYEN', -1.0)
    L['lineColor'] = [_num(t, 'UNIT_COLOR_R', 0.0), _num(t, 'UNIT_COLOR_G', 0.0),
                      _num(t, 'UNIT_COLOR_B', 0.0), 0.0]
    L['forceChangeColor'] = _bool(t, 'FORCE_CHANGE_COLOR', False)
    if L['underWater']:
        L['dustType'] = 1
    L['tempLineMap'] = _bool(t, 'TEMP_LINE_MAP', False)
    L['direction'] = _int(t, 'LINEMAP_DIRECTION_OPTION', 0)
    L['keyStopTime'] = _num(t, 'JUMP_REL_UP_KEYSTOP_TIME', 0.0)
    L['lineTypeAfterClearStage'] = _int(t, 'CHANGE_LINE_TYPE_AFTER_CLEAR_STAGE', -1)
    L['changeAfterClearStage'] = _int(t, 'CHANGE_AFTER_CLEAR_STAGE', -1)
    L['changeAfterClearSubStage'] = _int(t, 'CHANGE_AFTER_CLEAR_SUB_STAGE', -1)
    L['portalWhenActiveRaid'] = _bool(t, 'PORTAL_WHEN_ACTIVE_RAID', False)
    if _int(t, 'LINE_DEPTH', 0) != 0:
        return None
    s, e = _vec(t, 'START_POS'), _vec(t, 'END_POS')
    L['startPos'], L['endPos'] = s, e
    d = [e[j] - s[j] for j in range(3)]
    ln = math.sqrt(sum(x * x for x in d))
    L['length'] = ln
    L['dirVector'] = [x / ln for x in d] if ln > 0 else [0.0, 0.0, 0.0]
    return L


def make_camera(t):
    """AddCameraData_LUA (NEW_VILLAGE_RENDERING_TEST on)."""
    rel = all(isinstance(t.get(k), float) for k in
              ('RELATIVE_EYE_POS_X', 'RELATIVE_EYE_POS_Y', 'RELATIVE_EYE_POS_Z'))
    c = collections.OrderedDict()
    c['relativeEye'] = [_num(t, 'RELATIVE_EYE_POS_' + a, 0.0) for a in 'XYZ']
    if rel:
        c['type'] = 'LCT_RELATIE_POSITION'
        c['repositionSpeed'] = _num(t, 'CAMERA_REPOSITION_SPEED', 100.0)
    else:
        c['type'] = 'LCT_ABSOULTE_POSITION'
        c['focusUnit'] = _bool(t, 'FOCUS_UNIT', True)
        c['eye'] = _vec(t, 'EYE_POS')
        c['lookAt'] = _vec(t, 'LOOKAT_POS')
    return c


def _seq(t, prefix):
    """KLuaManager::BeginTable(name, i) opens t[name .. i] for i = 0,1,2..."""
    i = 0
    while isinstance(t.get('%s%d' % (prefix, i)), dict):
        yield t['%s%d' % (prefix, i)]
        i += 1


def make_trigger(t):
    seg = collections.OrderedDict()
    seg['triggerId'] = _int(t, 'TRIGGER_ID', -1)
    seg['loop'] = _bool(t, 'TRIGGER_LOOP', False)
    if seg['triggerId'] < 0:
        return None
    seg['data'] = []
    for d in _seq(t, 'TRIGGER_DATA'):
        td = {'mesh': [], 'line': [], 'etc': []}
        for m in _seq(d, 'TRIGGER_DATA_MESH'):
            td['mesh'].append({'action': _int(m, 'TRIGGER_ACTION', 0),
                               'playType': _int(m, 'PLAY_TYPE', 1),
                               'delay': _num(m, 'DELAY_TIME', 0.0),
                               'meshName': _str(m, 'MESH_NAME', ''),
                               'animName': _str(m, 'ANIM_NAME', ''),
                               'animSpeed': _num(m, 'ANIM_SPEED', 1.0)})
        for l in _seq(d, 'TRIGGER_DATA_LINE'):
            a = _int(l, 'TRIGGER_ACTION', 0)
            x = {'action': a, 'delay': _num(l, 'DELAY_TIME', 0.0),
                 'lineId': _int(l, 'LINE_ID', -1)}
            if a == 1:
                x['enable'] = _bool(l, 'LINE_ENABLE', True)
            elif a == 2:
                x['speed'] = _num(l, 'LINE_SPEED', 0.0)
            elif a == 3:
                x['jumpSpeed'] = [_num(l, 'LINE_JUMPSPEED_X', 0.0), _num(l, 'LINE_JUMPSPEED_Y', 0.0)]
            elif a == 4:
                x['camera'] = _int(l, 'LINE_CAMERA', -1)
            elif a == 5:
                x['enable'] = _bool(l, 'LINE_CANPASS', True)    # stored in m_bEnable
            elif a == 6:
                x['camera'] = _int(l, 'LINE_TELEPORT', -1)      # stored in m_iCamera
            td['line'].append(x)
        for e in _seq(d, 'TRIGGER_DATA_ETC'):
            a = _int(e, 'TRIGGER_ACTION', 0)
            x = {'action': a, 'delay': _num(e, 'DELAY_TIME', 0.0)}
            if a == 1:
                x['sound'] = _str(e, 'LINE_SOUND', '')
            elif a == 3:
                x['i1'] = _int(e, 'CAMERA_INDEX', -1); x['f1'] = _num(e, 'CAMERA_DURATION', 0.0)
            elif a == 4:
                x['i1'] = _int(e, 'CAMERA_SHAKE_GAP', 0); x['f1'] = _num(e, 'CAMERA_SHAKE_DURATION', 0.0)
            elif a == 5:
                x['i1'] = _int(e, 'ACTIVE_LAYER_ID', -1); x['f1'] = _num(e, 'FADE_TIME', 0.0)
            td['etc'].append(x)
        seg['data'].append(td)
    return seg


def rebuild_line_groups(lines):
    """CKTDGLineMap::ReBuildLineGroup, X2OPTIMIZE_LINEMAP_LINEGROUP variant (ON in HK,
    lm.cpp L1735).  Every enabled, not-yet-grouped line i starts a group; walk
    forward via nextLine while the target is in range, enabled, unvisited AND its
    beforeLine points back; then backward via beforeLine with the mirrored check.
    Group id = (startLineIndex, endLineIndex); disabled lines keep (-1,-1)."""
    n = len(lines)
    done = [False] * n
    for L in lines:
        L['group'] = [-1, -1]
    for i in range(n):
        if not lines[i]['enable'] or done[i]:
            continue
        members = [i]
        start = end = i
        cur = i
        while True:
            nx = lines[cur]['nextLine']
            if not (0 <= nx < n) or done[nx] or not lines[nx]['enable']:
                break
            if lines[nx]['beforeLine'] != cur:
                break
            done[nx] = True
            end = nx
            members.append(nx)
            cur = nx
        cur = i
        while True:
            bf = lines[cur]['beforeLine']
            if not (0 <= bf < n) or done[bf] or not lines[bf]['enable']:
                break
            if lines[bf]['nextLine'] != cur:
                break
            done[bf] = True
            start = bf
            members.append(bf)
            cur = bf
        for m in members:
            lines[m]['group'] = [start, end]
    # note: done[i] itself is never set for the seed line (faithful to the
    # source); a later seed's walk can therefore re-adopt line i.
    return lines


def load(src):
    ev = Eval(src)
    calls = ev.run()
    lm = collections.OrderedDict([
        ('landHeight', None), ('redStart', []), ('blueStart', []), ('startPos', {}),
        ('lines', []), ('cameras', []), ('triggers', []), ('unknownCalls', []),
        ('_lineNumMismatch', 0), ('_droppedLines', 0), ('_ignoredKeys', collections.Counter()),
        ('_other', collections.Counter())])
    for k, v in ev.undefined.items():
        lm['_other']['undefinedGlobal(%s)' % k] += v
    for obj, meth, args, line in calls:
        if obj != 'g_pLineMap':
            lm['unknownCalls'].append('%s:%s@%d' % (obj, meth, line))
            continue
        if meth == 'SetLandHeight':
            lm['landHeight'] = float(_tk_num(_pad(args, 1)[0]))
        elif meth == 'SetTeamStartPos':
            a = _pad(args, 4)
            ent = {'pos': _tk_vec(a[1]), 'right': _tk_bool(a[2]), 'line': _tk_int(a[3])}
            if len(args) < 4:
                lm['_other']['SetTeamStartPos(argc=%d)' % len(args)] += 1
            lm['redStart' if _tk_bool(a[0]) else 'blueStart'].append(ent)
        elif meth == 'AddStartPos':
            a = _pad(args, 4)
            if len(args) < 4:
                lm['_other']['AddStartPos(argc=%d)' % len(args)] += 1
            k = _tk_int(a[0])
            if k in lm['startPos']:
                lm['_other']['AddStartPos(duplicate key, last wins)'] += 1
            lm['startPos'][k] = {'pos': _tk_vec(a[1]), 'right': _tk_bool(a[2]),
                                 'line': _tk_int(a[3])}
        elif meth == 'AddLine_LUA':
            t = args[0]
            for k in t:
                if k not in LINE_KEYS:
                    lm['_ignoredKeys'][k] += 1
            L = make_line(t)
            if L is None:
                lm['_droppedLines'] += 1
                continue
            idx = len(lm['lines'])
            if 'LINE_NUM' in t and int(t['LINE_NUM']) != idx:
                lm['_lineNumMismatch'] += 1
            L['index'] = idx
            lm['lines'].append(L)
        elif meth == 'AddCameraData_LUA':
            lm['cameras'].append(make_camera(args[0]))
        elif meth == 'AddTrigger_LUA':
            s = make_trigger(args[0])
            if s is not None:
                lm['triggers'].append(s)
        else:
            lm['_other'][meth] += 1
    rebuild_line_groups(lm['lines'])
    return lm


def _iter_files(paths):
    for p in paths:
        if os.path.isdir(p):
            for f in sorted(os.listdir(p)):
                if f.lower().endswith('.lua'):
                    yield os.path.join(p, f)
        else:
            yield p


def _read(p):
    b = open(p, 'rb').read()
    if b[:3] == b'\xef\xbb\xbf':
        b = b[3:]
    return b.decode('utf-8', 'replace')


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    if argv[1] == 'selftest':
        src = ('g_pLineMap:SetLandHeight(-50)\n'
               'g_pLineMap:AddStartPos(1, D3DXVECTOR3(1, 2, 3), false, 0)\n'
               'g_pLineMap:AddLine_LUA({ LINE_NUM = 0, LINE_TYPE = LINE_TYPE.LT_WALL, ENABLE = TRUE,\n'
               '  START_POS = D3DXVECTOR3(0,0,0), END_POS = D3DXVECTOR3(3,4,0) })\n'
               'g_pLineMap:AddLine_LUA({ LINE_NUM = 1, LINE_DEPTH = 1, START_POS = D3DXVECTOR3(0,0,0) })\n'
               'g_pLineMap:AddLine_LUA({ LINE_NUM = 2, ENABLE = true, IS_UNDERWATER = TRUE })\n'
               'g_pLineMap:AddTrigger_LUA({ TRIGGER_ID = 0, TRIGGER_DATA0 = { TRIGGER_DATA_LINE0 = {\n'
               '  TRIGGER_ACTION = TRIGGER_LINE_ACTION_TYPE.TAT_LINE_CHANGE_ENABLE, LINE_ID = 1, LINE_ENABLE = FALSE } } })\n')
        lm = load(src)
        assert lm['landHeight'] == -50 and lm['startPos'][1]['right'] is False
        assert len(lm['lines']) == 2 and lm['_droppedLines'] == 1
        assert lm['lines'][0]['lineType'] == 1 and lm['lines'][0]['length'] == 5.0
        assert lm['lines'][1]['index'] == 1 and lm['_lineNumMismatch'] == 1
        assert lm['lines'][1]['dustType'] == 1 and lm['lines'][1]['enable'] is True
        assert lm['triggers'][0]['data'][0]['line'][0]['enable'] is False
        g = rebuild_line_groups([
            {'enable': True, 'beforeLine': -1, 'nextLine': 1},
            {'enable': True, 'beforeLine': 0, 'nextLine': 2},
            {'enable': True, 'beforeLine': 1, 'nextLine': -1},
            {'enable': False, 'beforeLine': -1, 'nextLine': -1},
            {'enable': True, 'beforeLine': 9, 'nextLine': 0}])   # 0.beforeLine != 4 -> own group
        assert [L['group'] for L in g] == [[0, 2], [0, 2], [0, 2], [-1, -1], [4, 4]], g
        print('selftest OK')
        return 0
    if argv[1] == 'json':
        lm = load(_read(argv[2]))
        json.dump(lm, sys.stdout, ensure_ascii=False, indent=1)
        print()
        return 0
    if argv[1] == 'stats':
        cnt = collections.Counter()
        errs = 0
        for p in _iter_files(argv[2:]):
            src = _read(p)
            if 'g_pLineMap' not in src:
                continue
            try:
                lm = load(src)
            except LuaError as e:
                errs += 1
                print('ERR\t%s\t%s' % (os.path.basename(p), e), file=sys.stderr)
                continue
            cnt['#files'] += 1
            cnt['#lines'] += len(lm['lines'])
            cnt['#startPos'] += len(lm['startPos'])
            cnt['#teamStart'] += len(lm['redStart']) + len(lm['blueStart'])
            cnt['#cameras'] += len(lm['cameras'])
            cnt['#triggers'] += len(lm['triggers'])
            cnt['#lineGroups'] += len({tuple(L['group']) for L in lm['lines'] if L['group'][0] >= 0})
            cnt['#droppedLines(LINE_DEPTH)'] += lm['_droppedLines']
            if lm['_lineNumMismatch']:
                cnt['#files_LINE_NUM!=index'] += 1
                print('MISMATCH\t%s\t%d' % (os.path.basename(p), lm['_lineNumMismatch']), file=sys.stderr)
            if lm['landHeight'] is None:
                cnt['#files_without_SetLandHeight'] += 1
            for k, v in lm['_ignoredKeys'].items():
                cnt['ignoredKey\t' + k] += v
            for k, v in lm['_other'].items():
                cnt['otherCall\t' + k] += v
            for L in lm['lines']:
                cnt['lineType\t' + LT_NAME.get(L['lineType'], str(L['lineType']))] += 1
                if not L['enable']:
                    cnt['line.enable=false'] += 1
                if L['startPos'] == L['endPos']:
                    cnt['line.zeroLength'] += 1
                n = len(lm['lines'])
                for k in ('beforeLine', 'nextLine', 'teleportLine'):
                    if L[k] >= n:
                        cnt['line.%s_out_of_range' % k] += 1
                if L['cameraIndex'] >= len(lm['cameras']):
                    cnt['line.cameraIndex_out_of_range'] += 1
            for sp in list(lm['startPos'].values()) + lm['redStart'] + lm['blueStart']:
                if not (0 <= sp['line'] < len(lm['lines'])):
                    cnt['startPos.line_out_of_range'] += 1
            for c in lm['cameras']:
                cnt['camera\t' + c['type']] += 1
        for k in sorted(cnt):
            print('%s\t%d' % (k, cnt[k]))
        print('errors\t%d' % errs)
        return 0
    print(__doc__)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
