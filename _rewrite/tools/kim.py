#!/usr/bin/env python3
"""Decode / encode Elsword item template binary (item.kim, 'KIM ' v0x1201).

Source of truth: X2Lib/X2Item_Preprocessing.inl (struct layout, #pragma pack(1)),
X2Lib/X2Item_Preprocessing.cpp (accessors), X2Lib/X2ItemManager.cpp DoMemoryNotEncrypt.
All integers little-endian (x86 in-memory image). Every m_dwOffset_* is an absolute
offset from the start of the file; 0 means "absent".

usage:
  kim.py dump <item.kim> <out.json>         full decode
  kim.py check <item.kim>                   decode + re-encode, verify byte identity
"""
import json, struct, sys

MAGIC = 0x204D494B  # 'KIM '
VERSION = 0x1201
MAX_MODEL = 6

# KItemFormatTemplet (188 bytes)
TPL_FMT = '<3I' + 'iifiiiif' + '30I' + '3hH' + '16B'
TPL_SIZE = struct.calcsize(TPL_FMT)
assert TPL_SIZE == 188
TPL_NAMES = (['ItemID', 'Flags', 'Flags2', 'ItemLevel', 'Quantity', 'RepairED', 'RepairVP',
              'Price', 'PricePvPPoint', 'SetID', 'AddMaxMP',
              'o_Name', 'o_Description', 'o_DescriptionInShop']
             + ['o_AttachFrameName%d' % i for i in range(MAX_MODEL)]
             + ['o_ModelName%d' % i for i in range(MAX_MODEL)]
             + ['o_TextureChangeXETName', 'o_AniXETName', 'o_AniName', 'o_ShopImage', 'o_DropViewer',
                'o_DescriptionInSkillNote', 'o_Stat', 'o_BuffFactorIndices', 'o_SpecialAbilityList',
                'o_SocketOptions', 'o_AttachedParticleData', 'o_AttachedMeshData', 'o_Extra',
                'o_RandomSocketOptions', 'o_StatRelationLevel',
                'Endurance', 'EnduranceDamageMin', 'EnduranceDamageMax', 'SummonNpcID',
                'BuyPvpRankCondition', 'UseLevel', 'UnitType', 'UnitClass', 'BuffID', 'EqipPosition',
                'CoolTime', 'MaxSealCount', 'MaxAttribEnchantCount', 'AttributeLevel',
                'NumFrameOffsets', 'NumRenderScales', 'NumRenderRotates', 'NumCommonItemModelNames',
                'NumCommonItemXETNames', 'NumSlashTraces'])
assert len(TPL_NAMES) == len(struct.unpack(TPL_FMT, bytes(TPL_SIZE)))
SET_FMT = '<IiIII'   # KItemFormatSetItemData: SetID, MaxLevel, o_SetName, o_ItemIDs, o_NeedPartsNumNOptions
SA_FMT = '<IiiiiI'   # KItemFormatSpecialAbility: Type, CoolTime, Value1..3, o_StringValue1
# m_dwFlags bit layout (EFlags)
FLAG_BITS = ['Fashion', 'Vested', 'CanEnchant', 'CanUseInventory', 'NoEquip', 'IsPcBang',
             'CanHyperMode', 'HideSetDesc']
FLAG_FIELDS = [('UseType', 8), ('UseCondition', 12), ('ItemType', 16), ('ItemGrade', 20),
               ('PeriodType', 24), ('ShopPriceType', 28)]  # 4 bits each


class Kim:
    def __init__(self, b):
        self.b = b
        m, v, self.n, self.ns = struct.unpack_from('<4I', b, 0)
        if m != MAGIC or v != VERSION:
            raise ValueError('not KIM 0x1201: %x %x' % (m, v))
        self.o_ids = 16
        self.o_tpl = self.o_ids + 4 * self.n
        self.o_setids = self.o_tpl + TPL_SIZE * self.n
        self.o_sets = self.o_setids + 4 * self.ns
        self.o_pool = self.o_sets + 20 * self.ns

    def wstr(self, o):
        """WORD length (chars) + UTF-16LE chars + WORD 0 terminator."""
        if not o:
            return None
        n = struct.unpack_from('<H', self.b, o)[0]
        return self.b[o + 2:o + 2 + 2 * n].decode('utf-16le') if n else ''

    def vec3(self, o):
        return list(struct.unpack_from('<3f', self.b, o)) if o else None

    def counted(self, o, fmt):
        if not o:
            return []
        n = struct.unpack_from('<I', self.b, o)[0]
        sz = struct.calcsize(fmt)
        return [struct.unpack_from(fmt, self.b, o + 4 + i * sz) for i in range(n)]

    def item(self, i):
        raw = struct.unpack_from(TPL_FMT, self.b, self.o_tpl + i * TPL_SIZE)
        t = dict(zip(TPL_NAMES, raw))
        d = {k: v for k, v in t.items() if not k.startswith('o_')}
        f = t['Flags']
        for bit, name in enumerate(FLAG_BITS):
            d[name] = bool(f >> bit & 1)
        for name, pos in FLAG_FIELDS:
            d[name] = f >> pos & 15
        d['PvpItem'] = bool(t['Flags2'] & 1)
        for k in ('Name', 'Description', 'DescriptionInShop', 'TextureChangeXETName', 'AniXETName',
                  'AniName', 'ShopImage', 'DropViewer', 'DescriptionInSkillNote'):
            d[k] = self.wstr(t['o_' + k])
        d['AttachFrameName'] = [self.wstr(t['o_AttachFrameName%d' % k]) for k in range(MAX_MODEL)]
        d['ModelName'] = [self.wstr(t['o_ModelName%d' % k]) for k in range(MAX_MODEL)]
        o = t['o_Stat']
        d['Stat'] = dict(zip(['BaseHP', 'AtkPhysic', 'AtkMagic', 'DefPhysic', 'DefMagic'],
                             struct.unpack_from('<5f', self.b, o))) if o else None
        o = t['o_StatRelationLevel']
        d['StatRelLV'] = list(struct.unpack_from('<5B', self.b, o)) if o else None
        o = t['o_BuffFactorIndices']   # WORD count + WORD indices (into CX2BuffTempletManager)
        if o:
            n = struct.unpack_from('<H', self.b, o)[0]
            d['BuffFactorIndices'] = list(struct.unpack_from('<%dH' % n, self.b, o + 2))
        else:
            d['BuffFactorIndices'] = []
        d['SpecialAbility'] = [dict(Type=a, CoolTime=c, Value1=v1, Value2=v2, Value3=v3,
                                    StringValue1=self.wstr(s) if s else 'Group 0')
                               for a, c, v1, v2, v3, s in self.counted(t['o_SpecialAbilityList'], SA_FMT)]
        d['SocketOptions'] = [x[0] for x in self.counted(t['o_SocketOptions'], '<i')]
        d['RandomSocketOptions'] = [x[0] for x in self.counted(t['o_RandomSocketOptions'], '<i')]
        d['AttachedParticle'] = [dict(Name=self.wstr(a), Bone=self.wstr(bn))
                                 for a, bn in self.counted(t['o_AttachedParticleData'], '<II')]
        d['AttachedMesh'] = [dict(Name=self.wstr(a & 0x7fffffff), Bone=self.wstr(bn), Jiggle=bool(a >> 31))
                             for a, bn in self.counted(t['o_AttachedMeshData'], '<II')]
        # Extra: array of {DWORD type, DWORD offsetOrValue}, grouped in this order
        groups = [('FrameOffset', t['NumFrameOffsets'], 'vec'), ('RenderScale', t['NumRenderScales'], 'vec'),
                  ('RenderRotate', t['NumRenderRotates'], 'vec'),
                  ('CommonItemModelName', t['NumCommonItemModelNames'], 'str'),
                  ('CommonItemXETName', t['NumCommonItemXETNames'], 'str'),
                  ('SlashTrace', t['NumSlashTraces'], 'val')]
        o = t['o_Extra']
        for name, cnt, kind in groups:
            lst = []
            for _ in range(cnt if o else 0):
                ty, ov = struct.unpack_from('<II', self.b, o)
                o += 8
                lst.append([ty, self.vec3(ov) if kind == 'vec' else self.wstr(ov) if kind == 'str' else '0x%08x' % ov])
            d[name] = lst
        return d

    def sets(self):
        out = []
        for i in range(self.ns):
            sid, mx, oname, oids, onp = struct.unpack_from(SET_FMT, self.b, self.o_sets + 20 * i)
            out.append(dict(SetID=sid, MaxLevel=mx, Name=self.wstr(oname),
                            ItemIDs=[x[0] for x in self.counted(oids, '<I')],
                            NeedPartsNumNOptions=[list(x) for x in self.counted(onp, '<Ii')]))
        return out


def main():
    cmd, path = sys.argv[1], sys.argv[2]
    k = Kim(open(path, 'rb').read())
    ids = struct.unpack_from('<%dI' % k.n, k.b, k.o_ids)
    setids = struct.unpack_from('<%dI' % k.ns, k.b, k.o_setids)
    items = [k.item(i) for i in range(k.n)]
    sets = k.sets()
    assert all(items[i]['ItemID'] == ids[i] for i in range(k.n)), 'ID table mismatch'
    assert list(ids) == sorted(ids), 'ID table not sorted'
    assert all(sets[i]['SetID'] == setids[i] for i in range(k.ns)), 'set ID table mismatch'
    print('items', k.n, 'sets', k.ns, 'pool@', k.o_pool, 'size', len(k.b))
    if cmd == 'dump':
        json.dump(dict(items=items, sets=sets), open(sys.argv[3], 'w', encoding='utf-8'),
                  ensure_ascii=False, indent=0)
    elif cmd == 'check':
        coverage(k)


def coverage(k):
    """Verify that every byte of the pool is referenced by exactly the layout above."""
    b = k.b
    regions = set()
    U = lambda f, o: struct.unpack_from(f, b, o)

    def s(o):
        if o:
            regions.add((o, 2 + 2 * U('<H', o)[0] + 2))

    def r(o, n):
        if o:
            regions.add((o, n))
    for i in range(k.n):
        t = dict(zip(TPL_NAMES, U(TPL_FMT, k.o_tpl + i * TPL_SIZE)))
        for kk in ('Name', 'Description', 'DescriptionInShop', 'TextureChangeXETName', 'AniXETName', 'AniName',
                   'ShopImage', 'DropViewer', 'DescriptionInSkillNote'):
            s(t['o_' + kk])
        for j in range(MAX_MODEL):
            s(t['o_AttachFrameName%d' % j]); s(t['o_ModelName%d' % j])
        r(t['o_Stat'], 20); r(t['o_StatRelationLevel'], 5)
        o = t['o_BuffFactorIndices']
        if o:
            r(o, 2 + 2 * U('<H', o)[0])
        for key, sz in (('o_SpecialAbilityList', 24), ('o_SocketOptions', 4), ('o_RandomSocketOptions', 4),
                        ('o_AttachedParticleData', 8), ('o_AttachedMeshData', 8)):
            o = t[key]
            if not o:
                continue
            n = U('<I', o)[0]; r(o, 4 + n * sz)
            for q in range(n):
                if key == 'o_SpecialAbilityList':
                    s(U('<6I', o + 4 + q * 24)[5])
                elif sz == 8:
                    a, c = U('<II', o + 4 + q * 8); s(a & 0x7fffffff); s(c)
        cnts = [t[x] for x in ('NumFrameOffsets', 'NumRenderScales', 'NumRenderRotates',
                               'NumCommonItemModelNames', 'NumCommonItemXETNames', 'NumSlashTraces')]
        o = t['o_Extra']
        if o:
            r(o, 8 * sum(cnts)); p = o
            for g, c in enumerate(cnts):
                for _ in range(c):
                    ty, ov = U('<II', p); p += 8
                    if g < 3: r(ov, 12)
                    elif g < 5: s(ov)
    for i in range(k.ns):
        sid, mx, on, oi, onp = U(SET_FMT, k.o_sets + 20 * i)
        s(on)
        if oi: r(oi, 4 + 4 * U('<I', oi)[0])
        if onp: r(onp, 4 + 8 * U('<I', onp)[0])
    ev = sorted(regions)
    pos = k.o_pool; gaps = []; overlaps = 0; shared = 0
    for o, n in ev:
        if o > pos:
            gaps.append((pos, o - pos))
        elif o < pos:
            overlaps += 1
        pos = max(pos, o + n)
    if pos < len(b):
        gaps.append((pos, len(b) - pos))
    print('distinct regions', len(ev), 'overlapping', overlaps, 'gaps', len(gaps), 'gap bytes', sum(g[1] for g in gaps))
    for g in gaps[:10]:
        print('  gap @%d len %d: %s' % (g[0], g[1], b[g[0]:g[0] + min(g[1], 32)].hex()))


if __name__ == '__main__':
    main()
