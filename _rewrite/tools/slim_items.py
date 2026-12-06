#!/usr/bin/env python3
"""Item templets for the TS server: item.kim → data/gamedata/Items.json (+ index.json entry).

The server-side Item.lua of the HK build is not in the repository; the client's item.kim (data036.kom, decoded by
kim.py) carries the same templet fields (doc 14 §5, 99 L-notes). Only the columns the server reads are kept:

  ItemID ItemType ItemGrade PeriodType EqipPosition Fashion IsPcBang Quantity Endurance EnduranceDamageMin
  EnduranceDamageMax MaxSealCount CanEnchant UseLevel UnitType UnitClass Name
  (milestone 5, doc 17 §1) Price PricePvPPoint ShopPriceType BuyPvpRankCondition SetID RepairED RepairVP UseType
  UseCondition CoolTime BuffID ItemLevel CanUseInventory NoEquip StatHP StatAtkPhysic StatAtkMagic StatDefPhysic
  StatDefMagic RelLvHP RelLvAtkPhysic RelLvAtkMagic RelLvDefPhysic RelLvDefMagic

Stat* are the 5 floats of m_Stat (0 when the item has none), RelLv* the 5 bytes of m_kStatRelationLevel (the order of
SStatRelationLevel, XSLItem.h L852). The server-side reading quirks (e.g. the "m_byDefMagicRelLV " key typo) are applied
by the loader (gamedata.ts), not here.

usage: slim_items.py <item.kim> [gamedata_dir]
Output: {"source": "client/item.kim", "sha256": <sha256 of item.kim>, "fields": [...], "rows": [[...], ...]}
rows are sorted by ItemID; booleans are 0/1.
"""
import hashlib, json, os, struct, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kim import Kim  # noqa: E402

FIELDS = ['ItemID', 'ItemType', 'ItemGrade', 'PeriodType', 'EqipPosition', 'Fashion', 'IsPcBang', 'Quantity',
          'Endurance', 'EnduranceDamageMin', 'EnduranceDamageMax', 'MaxSealCount', 'CanEnchant', 'UseLevel',
          'UnitType', 'UnitClass', 'Name',
          'Price', 'PricePvPPoint', 'ShopPriceType', 'BuyPvpRankCondition', 'SetID', 'RepairED', 'RepairVP', 'UseType',
          'UseCondition', 'CoolTime', 'BuffID', 'ItemLevel', 'CanUseInventory', 'NoEquip',
          'StatHP', 'StatAtkPhysic', 'StatAtkMagic', 'StatDefPhysic', 'StatDefMagic',
          'RelLvHP', 'RelLvAtkPhysic', 'RelLvAtkMagic', 'RelLvDefPhysic', 'RelLvDefMagic']
STAT_KEYS = ['BaseHP', 'AtkPhysic', 'AtkMagic', 'DefPhysic', 'DefMagic']


def flat(it):
    """kim.py item dict → the flat FIELDS values (floats are stored as the shortest repr of the float32)"""
    d = dict(it)
    st = it.get('Stat') or {}
    for k, f in zip(STAT_KEYS, FIELDS[-10:-5]):
        d[f] = f32(st.get(k, 0.0))
    rl = it.get('StatRelLV') or [0, 0, 0, 0, 0]
    for v, f in zip(rl, FIELDS[-5:]):
        d[f] = v
    d['RepairED'] = f32(it.get('RepairED', 0.0))
    return d


def f32(v):
    if isinstance(v, float):
        r = float(repr(struct.unpack('<f', struct.pack('<f', v))[0]))
        for nd in range(1, 10):  # shortest decimal that round-trips through float32
            c = round(v, nd)
            if struct.pack('<f', c) == struct.pack('<f', v):
                r = c
                break
        return int(r) if r == int(r) else r
    return v


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'gamedata')
    b = open(src, 'rb').read()
    k = Kim(b)
    rows = []
    seen = set()
    for i in range(k.n):
        it = flat(k.item(i))
        iid = it['ItemID']
        if iid in seen:
            raise SystemExit(f'duplicate ItemID {iid}')
        seen.add(iid)
        rows.append([int(v) if isinstance(v, bool) else v for v in (it[f] for f in FIELDS)])
    rows.sort(key=lambda r: r[0])
    sha = hashlib.sha256(b).hexdigest()
    doc = {'source': 'client/item.kim', 'sha256': sha, 'fields': FIELDS}
    path = os.path.join(out_dir, 'Items.json')
    with open(path, 'w', encoding='utf-8') as f:
        f.write(json.dumps(doc, ensure_ascii=False)[:-1] + ',"rows":[\n')
        f.write(',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in rows))
        f.write('\n]}\n')
    ip = os.path.join(out_dir, 'index.json')
    idx = json.load(open(ip, encoding='utf-8'))
    idx['Items'] = {'source': 'client/item.kim', 'calls': len(rows), 'sha256': sha}
    with open(ip, 'w', encoding='utf-8') as f:
        json.dump(idx, f, ensure_ascii=False, indent=1)
        f.write('\n')
    print(f'{path}: {len(rows)} items')


if __name__ == '__main__':
    main()
