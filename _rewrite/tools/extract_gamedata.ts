// Extract the game-data tables the TS server needs from the HK script files (doc 06 §2.4, §4; 99 B8).
// usage: bun extract_gamedata.ts <client_lua_dir> <ServerResource/TW dir> <out_dir>
//   e.g. bun extract_gamedata.ts /tmp/hk/lua KncWX2Server/ServerResource/TW _rewrite/data/gamedata
//
// Each script is executed in a fresh wasmoon-lua5.1 VM after Enum.lua + DungeonEnum.lua (the order every
// *SimLayer::Init uses, 06 §2.4). The C++ singletons the scripts call (g_pkExpTable, StatTable, …) are Lua
// recorder objects: every `obj:Method(args…)` call is appended to a list, which is serialised to JSON in Lua
// (so Lua booleans, numbers and strings keep their Lua type — the server applies the KLuaManager /
// lua_tinker conversion rules of 06 §3 when it loads the JSON). Only the keys the server reads are kept
// (KEEP below), the rest is dropped to keep the files small. Output: one JSON file per script:
//   { "source": "client/ExpTable.lua", "sha256": "…", "calls": [ ["AddExpTable_LUA", {…}], … ] }
// plus DungeonScripts.json: the STAGE_LIST table of every dungeon script DungeonData.lua names (doc 06 §2.5,
// doc 11 §7; read by server/src/data/dungeon.ts).
// The server never needs the decompiled client Lua at runtime (server/src/data/gamedata.ts).
import { Lua } from 'wasmoon-lua5.1';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [clientDir = '/tmp/hk/lua', twDir = 'KncWX2Server/ServerResource/TW', outDir = '_rewrite/data/gamedata'] = process.argv.slice(2);

/**
 * script → { roots: recorder globals the script calls, keep: method → kept keys (null = keep the whole argument),
 * globals: global tables the C++ loader reads after DoFile (each becomes a call [name, value]) }
 */
interface Spec { file: string; side: 'client' | 'tw'; roots: string[]; keep: Record<string, string[] | null>; globals?: string[] }
const SPECS: Spec[] = [
  { file: 'UnitTemplet.lua', side: 'client', roots: ['g_pUnitManager'], keep: { AddUnitTemplet: ['unitClass', 'unitType'] } },
  { file: 'ExpTable.lua', side: 'client', roots: ['g_pkExpTable'], keep: { AddExpTable_LUA: ['LEVEL', 'NEED_EXP', 'TOTAL_EXP'] } },
  { file: 'SpiritTable.lua', side: 'client', roots: ['g_pkSpiritTable'], keep: { SetMaxSpirit: ['MAX_SPIRIT'], AddSpiritTable_LUA: ['LEVEL', 'SPIRIT'] } },
  { file: 'SkillData.lua', side: 'client', roots: ['g_pSkillTree'], keep: { AddDefaultSkill_LUA: null } },
  {
    file: 'NewSkillTempletVer2.lua', side: 'client', roots: ['g_pSkillTree'],
    keep: {
      AddSkillTemplet_LUA: ['m_eID', 'm_eType', 'm_bGuildSkill', 'm_bBornSealed', 'm_iRequireLearnSkillPoint', 'm_iRequireUpgradeSkillPoint', 'm_RequireCharacterLevel'],
      AddSkillTreeTemplet_LUA: null, // milestone 3 (doc 15 §1.3): XSLSkillTree.cpp L111
    },
  },
  { file: 'StringFilter.lua', side: 'client', roots: ['StringFilter'], keep: { AddNickNameFilter: null, AddNickNameWordFilter: null, AddWordFilter: null, AddPostWordFilter: null } },
  {
    file: 'BattleFieldData.lua', side: 'client', roots: ['g_pBattleFieldManager'],
    keep: {
      AddBattleFieldData: ['BATTLE_FIELD_ID', 'ENTER_VILLAGE_MAP_ID', 'WORLD_ID', 'LINE_MAP_FILE_NAME', 'STANDARD_MONSTER_LEVEL',
        'MAX_NUMBER_OF_MONSTER_IN_THIS_BATTLE_FIELD', 'MAX_JOIN_USER_COUNT', 'REQUIRE_LEVEL', 'REQUIRE_DUNGEON', 'RETURN_VILLAGE_ID', 'IS_BOSS_RAID_FIELD'],
    },
  },
  {
    // CXSLDungeonManager::AddDungeonData_LUA (XSLDungeonManager.cpp L87); the per-dungeon scripts are DungeonScripts.json below
    file: 'DungeonData.lua', side: 'client', roots: ['g_pDungeonManager'],
    keep: {
      AddDungeonData: ['dungeonID', 'dataFileName', 'm_MinLevel', 'm_MaxLevel', 'm_NPCLevel', 'requireDungeonID', 'requireItemID', 'requireItemCount',
        'additionalTicket', 'requireItemID2', 'requireItemCount2', 'requireSpirit', 'm_RequireItemLevel', 'difficulty', 'normalOnly', 'm_fTimeLimit',
        'm_fPoisonTimeLimit', 'm_fExtraStagePoisonTimeLimit', 'm_bLevelEqualized', 'm_bDamageEqualized', 'm_bEventDungeon', 'm_usFixedMembers',
        'm_eDungeonType', 'm_bRelativeMonsterLevel', 'm_bSwitchingWithEventInfo', 'm_iLimitedPlayTimes', 'm_iLimitedClearTimes'],
      SetSecretDungeonExtraStageNpcLevel: null, AddExtraStageCondition: null, SetExtraStageFactor: null,
    },
  },
  { file: 'StatTable.lua', side: 'tw', roots: ['StatTable'], keep: { ReserveMemory: null, SetUnitStat: null } },
  { file: 'MapData.lua', side: 'tw', roots: ['MapData'], keep: { AddMapData: null } },
  { file: 'FieldData.lua', side: 'tw', roots: ['FieldManager'], keep: { AddFieldInfo: null } },
  { file: 'PvpNpcData.lua', side: 'tw', roots: ['PvpMatchManager'], keep: { AddPvpNpcName: null } },
  // milestone 6 (doc 18 §5): KPvpMatchResultTable::AddPvpExpRewardInfo(level, exp) — the PvP EXP by level
  { file: 'PvpMatchResultTable.lua', side: 'tw', roots: ['KPvpMatchResultTable'], keep: { AddPvpExpRewardInfo: null } },
  {
    file: 'GameSysValTable.lua', side: 'tw', roots: ['GameSysVal'],
    keep: { AddLimitsMaxLevel: null, SetGuestUserLimitLevel: null, SetIsNewUnitTradeBlock: null, SetNewUnitTradeBlockDay: null, SetNewUnitTradeBlockUnitClass: null },
  },
  // milestone 2 (doc 14 §2): Center drop tables (CnSimLayer.cpp L219–232) and the client NPC templets (IS_NPC only)
  { file: 'DropTable.lua', side: 'tw', roots: ['DropTable'], keep: { AddToGroup: null, AddMonsterDropInfo: null } },
  { file: 'DropData.lua', side: 'tw', roots: ['DropTable'], keep: { AddNotifyDropItemInfo: null, SetNotifyDropItem: null, SetManyEDDropNpcEvent: null } },
  { file: 'NpcExpTable.lua', side: 'tw', roots: ['DropTable'], keep: { AddNpcExpTable: null } },
  { file: 'StaticDropTable.lua', side: 'tw', roots: ['DropTable'], keep: { AddStaticDropInfo: null } },
  { file: 'EnchantTable.lua', side: 'tw', roots: ['EnchantItemManager'], keep: { AddDropRandomEnchantInfo: null, SetEnchantRate: null } },
  // milestone 5 (doc 17 §1): NPC shop item set (CXSLItemManager::AddShopItemList_LUA; the server copy is not in the
  // repository, the client script is used), the common-item stat tables (CXSLCharacterStatTable::OpenScriptFile reads
  // three global tables) and the ED inventory expansion prices (CXSLEDInventoryExpand)
  { file: 'ShopItem.lua', side: 'client', roots: ['g_pItemManager'], keep: { AddShopItemList_LUA: ['VILLIAGE_ID', 'SALE_ITEM', 'SALE_ITEM_NPC'] } },
  {
    file: 'CharacterStatTable.lua', side: 'client', roots: [], keep: {},
    globals: ['EQIP_POSITION_RELATIVE_STAT_TABLE', 'CHARACTER_RELATIVE_STAT_TABLE', 'SECOND_CLASS_RELATIVE_STAT_TABLE'],
  },
  { file: 'EDInventoryExpand.lua', side: 'tw', roots: ['g_pEDInventoryExpand'], keep: { AddInventoryGradeED: null } },
  { file: 'NPCTemplet.lua', side: 'client', roots: ['g_pUnitManager'], keep: { AddNPCTemplet: ['NPC_ID', 'IS_NPC'] } },
  // milestone 3 (doc 15 §1): the quest scripts the HK GS loads (GSSimLayer.cpp L567–568) — keys read by
  // CXSLQuestManager::AddQuestTemplet_LUA / AddSubQuestTemplet_LUA (XSLQuestManager.cpp L47 / L424); texts are dropped
  {
    file: 'FieldQuest.lua', side: 'client', roots: ['g_pQuestManager'],
    keep: {
      AddQuestTemplet_LUA: ['m_iID', 'm_iServerGroupID', 'm_eQuestType', 'm_eStartNPCID', 'm_eEndNPCID', 'm_eRepeatType', 'm_bIsPcBang', 'm_bIsTimeEvent',
        'm_vecAcceptRewardItem', 'm_iPlayLevel', 'm_iAfterQuestID', 'm_iRandomGroupID', 'm_bIsAccount', 'QuestCondition', 'm_vecSubQuest', 'm_vecSubQuest_Group',
        'Reward', 'SelectReward'],
    },
  },
  { file: 'FieldSubQuest.lua', side: 'client', roots: ['g_pQuestManager'], keep: { AddSubQuestTemplet_LUA: ['m_iID', 'm_eClearType', 'm_ClearCondition'] } },
];

const PRELOAD = ['Enum.lua', 'DungeonEnum.lua'];

const PRELUDE = `
__REC = {}
local select, type, pairs, tostring, fmt, concat, sort = select, type, pairs, tostring, string.format, table.concat, table.sort
function __mkroot(name)
  return setmetatable({}, { __index = function(self, method)
    return function(obj, ...)
      local n = select('#', ...)
      local args = { ... }
      -- calls are always obj:Method(...); a dot call would pass something else as obj
      if obj ~= self then error(name .. '.' .. method .. ' called without ":"') end
      __REC[#__REC + 1] = { m = method, n = n, a = args }
    end
  end })
end
local function esc(s)
  return '"' .. s:gsub('[%c"\\\\]', function(c)
    if c == '"' then return '\\\\"' elseif c == '\\\\' then return '\\\\\\\\' end
    return fmt('\\\\u%04x', c:byte())
  end) .. '"'
end
local enc
local function isarray(t)
  local n = 0
  for k in pairs(t) do
    if type(k) ~= 'number' or k < 1 or k % 1 ~= 0 then return false end
    n = n + 1
  end
  for i = 1, n do if t[i] == nil then return false end end
  return true, n
end
enc = function(v)
  local t = type(v)
  if t == 'nil' then return 'null'
  elseif t == 'boolean' then return v and 'true' or 'false'
  elseif t == 'number' then
    if v ~= v or v == math.huge or v == -math.huge then error('non-finite number') end
    if v % 1 == 0 and v > -1e15 and v < 1e15 then return fmt('%d', v) end
    return fmt('%.17g', v)
  elseif t == 'string' then return esc(v)
  elseif t == 'table' then
    local arr, n = isarray(v)
    if arr and n > 0 then
      local o = {}
      for i = 1, n do o[i] = enc(v[i]) end
      return '[' .. concat(o, ',') .. ']'
    end
    local keys = {}
    for k in pairs(v) do
      if type(k) ~= 'string' and type(k) ~= 'number' then error('bad key type ' .. type(k)) end
      keys[#keys + 1] = k
    end
    sort(keys, function(a, b) return tostring(a) < tostring(b) end)
    local o = {}
    for i, k in ipairs(keys) do o[i] = esc(tostring(k)) .. ':' .. enc(v[k]) end
    return '{' .. concat(o, ',') .. '}'
  end
  error('cannot serialise ' .. t)
end
__ENC = enc
`;

function stripBom(s: string) { return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s; }

mkdirSync(outDir, { recursive: true });
const pre = PRELOAD.map(f => stripBom(readFileSync(join(clientDir, f), 'utf8')));
// ONLY=a.lua,b.lua re-extracts just those scripts and merges index.json (when only some KOMs are at hand)
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const index: Record<string, { source: string; calls: number; sha256: string }> =
  ONLY && existsSync(join(outDir, 'index.json')) ? JSON.parse(readFileSync(join(outDir, 'index.json'), 'utf8')) : {};
for (const spec of SPECS.filter(sp => !ONLY || ONLY.has(sp.file))) {
  const path = join(spec.side === 'client' ? clientDir : twDir, spec.file);
  const raw = readFileSync(path);
  const sha256 = createHash('sha256').update(raw).digest('hex');
  const lua = await Lua.create();
  try {
    lua.doStringSync(PRELUDE);
    for (const p of pre) lua.doStringSync(p);
    for (const r of spec.roots) lua.doStringSync(`${r} = __mkroot(${JSON.stringify(r)})`);
    lua.doStringSync(stripBom(raw.toString('utf8')));
    // serialise every recorded call in Lua, then keep only the methods/keys the server reads
    const keep = spec.keep;
    const json = lua.doStringSync(`
      local parts = {}
      for i, r in ipairs(__REC) do
        local o = { '"' .. r.m .. '"' }
        for j = 1, r.n do o[#o + 1] = __ENC(r.a[j]) end
        parts[i] = '[' .. table.concat(o, ',') .. ']'
      end
      return '[' .. table.concat(parts, ',') .. ']'`) as string;
    const all = JSON.parse(json) as [string, ...unknown[]][];
    const calls = all.filter(([m]) => m in keep).map(([m, ...args]) => {
      const k = keep[m];
      if (k === null || k === undefined) return [m, ...args];
      return [m, ...args.map(a => (a && typeof a === 'object' && !Array.isArray(a)) ? Object.fromEntries(Object.entries(a).filter(([key]) => k.includes(key))) : a)];
    });
    for (const g of spec.globals ?? []) calls.push([g, JSON.parse(lua.doStringSync(`return __ENC(${g})`) as string)]);
    const skipped = new Set(all.map(c => c[0]).filter(m => !(m in keep)));
    const out = { source: `${spec.side}/${spec.file}`, sha256, calls };
    // one call per line: small diffs when the source changes
    writeFileSync(join(outDir, spec.file.replace(/\.lua$/, '.json')),
      `{"source":${JSON.stringify(out.source)},"sha256":${JSON.stringify(sha256)},"calls":[\n${calls.map(c => JSON.stringify(c)).join(',\n')}\n]}\n`);
    index[spec.file.replace(/\.lua$/, '')] = { source: out.source, calls: calls.length, sha256 };
    console.log(`${spec.side}/${spec.file}: ${calls.length} calls${skipped.size ? ` (not kept: ${[...skipped].join(', ')})` : ''}`);
  } finally {
    lua.global.close();
  }
}
// ---- per-dungeon scripts (CXSLDungeon::OpenScriptFile, XSLDungeon.cpp L51) ---------------------------------------
// Every distinct `dataFileName` of DungeonData.lua runs in a fresh VM after Enum.lua, DungeonEnum.lua and
// DLG_Map_Enum.lua (the C++ order). Only the global STAGE_LIST is read, and only the keys the C++ loaders read
// (XSLDungeonStage.cpp / XSLDungeonSubStage.cpp; KEYS / PATTERNS below). Array parts are copied as 1..n up to the
// first nil, which is where every KLuaManager BeginTable(i) / GetValue(i) loop stops; a value of a type the
// loaders cannot read (function, userdata) becomes the string "<function>", which also ends those loops.
// Output DungeonScripts.json: { source, files: { "<dataFileName>": { sha256, STAGE_LIST | null, error? } } }.
// The server (src/data/dungeon.ts) applies the C++ defaults and conversion rules (06 §3).
const DUNGEON_PRELOAD = ['Enum.lua', 'DungeonEnum.lua', 'DLG_Map_Enum.lua'];
const STAGE_FILTER = `
local KEYS = {}
for _, k in ipairs({ 'WORLD_ID', 'STAGE_TYPE', 'MAIN_LINE_SET', 'START_LINE_SET', 'END_LINE_SET', 'GO_TYPE', 'EXTRA_NPC_START_POS',
  'EXTRA_NPC_IS_LEFT', 'CREATED_NPC_DROP_TIMES', 'DROP_TIMES', 'NPC_EXP_RATE', 'EXP_RATE', 'NPC_GROUP', 'NPC_GROUP_RATE', 'SUB_NPC_RATE',
  'NPC_ID', 'KEY_CODE', 'FOCUS_CAMERA', 'START_POS', 'ACTIVE', 'GAGE_BAR', 'ADD_POS_X', 'ADD_POS_Y', 'ADD_POS_Z', 'RATE', 'LEVEL',
  'HAVE_BOSS_GAGE', 'SHOW_BOSS_NAME', 'SHOW_SUB_BOSS_NAME', 'SIEGE_MODE', 'IS_RIGHT', 'NO_DROP', 'UNIT_SCALE', 'MONSTER_GRADE',
  'BOSS_GAUGE_HP_LINES', 'ALLY_NPC', 'SHOW_BOSS_NAME_DELAY_TIME', 'STOP_AT_START_STATE' }) do KEYS[k] = true end
local PATTERNS = { '^STAGE%d+$', '^SUB_STAGE%d+$', '^CLEAR_COND%d+$', '^NEXT_STAGE%d+$', '^NPC_GROUP_RATE%d+$', '^NPC_GROUP%d+$', '^SUB_NPC%d+$' }
local function wanted(k)
  if KEYS[k] then return true end
  for _, p in ipairs(PATTERNS) do if k:find(p) then return true end end
  return false
end
local filter
local function val(v, depth)
  local t = type(v)
  if t == 'table' then return filter(v, depth + 1) end
  if t == 'number' or t == 'string' or t == 'boolean' then return v end
  return '<function>'
end
filter = function(t, depth)
  if depth > 12 then error('STAGE_LIST nested too deep') end
  local o = {}
  local i = 1
  while rawget(t, i) ~= nil do o[i] = val(rawget(t, i), depth); i = i + 1 end
  for k, v in pairs(t) do
    if type(k) == 'string' and wanted(k) then o[k] = val(v, depth) end
  end
  return o
end
if type(STAGE_LIST) ~= 'table' then return 'null' end
return __ENC(filter(STAGE_LIST, 0))
`;
if (!ONLY) {
  const dd = JSON.parse(readFileSync(join(outDir, 'DungeonData.json'), 'utf8')) as { calls: [string, ...unknown[]][] };
  const names = [...new Set(dd.calls.filter(c => c[0] === 'AddDungeonData').map(c => (c[1] as Record<string, unknown>)?.dataFileName)
    .filter((n): n is string => typeof n === 'string' && n !== ''))].sort();
  const dpre = DUNGEON_PRELOAD.map(f => stripBom(readFileSync(join(clientDir, f), 'utf8')));
  const lines: string[] = [];
  let ok = 0;
  for (const name of names) {
    // KAutoPath: ServerResource first, then the client scripts; Windows file names are case-insensitive (06 §2.3)
    const path = findCI(twDir, name) ?? findCI(clientDir, name);
    const entry: Record<string, unknown> = {};
    if (!path) entry.error = 'file not found';
    else {
      const raw = readFileSync(path);
      entry.sha256 = createHash('sha256').update(raw).digest('hex');
      const lua = await Lua.create();
      try {
        lua.doStringSync(PRELUDE);
        for (const p of dpre) lua.doStringSync(p);
        lua.doStringSync(stripBom(raw.toString('utf8')));
        entry.STAGE_LIST = JSON.parse(lua.doStringSync(STAGE_FILTER) as string);
        ok++;
      } catch (e) {
        entry.error = String((e as Error).message ?? e).slice(0, 300);
      } finally {
        lua.global.close();
      }
    }
    lines.push(`${JSON.stringify(name)}:${JSON.stringify(entry)}`);
    if (entry.error) console.log(`dungeon script ${name}: ${entry.error}`);
  }
  writeFileSync(join(outDir, 'DungeonScripts.json'), `{"source":"client/<DungeonData.lua dataFileName>","files":{\n${lines.join(',\n')}\n}}\n`);
  index.DungeonScripts = { source: 'client/<DungeonData.lua dataFileName>', calls: names.length, sha256: createHash('sha256').update(lines.join('\n')).digest('hex') };
  console.log(`DungeonScripts: ${names.length} files, ${ok} loaded`);
}

function findCI(dir: string, name: string): string | null {
  const exact = join(dir, name);
  if (existsSync(exact)) return exact;
  const lower = name.toLowerCase();
  const hit = readdirSync(dir).find(f => f.toLowerCase() === lower);
  return hit ? join(dir, hit) : null;
}

// index.json: source hashes + call counts; the server checks the counts at startup (gamedata.ts)
writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 1) + '\n');
