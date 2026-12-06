// Full-corpus smoke test: execute every decompiled client Lua script in wasmoon-lua5.1 (PUC Lua 5.1 / wasm).
// usage: bun lua_vm_fulltest.ts <decompiled_lua_dir> [out.json]
// Each script runs in a fresh VM after Enum.lua / DungeonEnum.lua / DLG_Map_Enum.lua / EnumString.lua are
// preloaded. Undefined globals resolve to recording proxies (callable, indexable, arithmetic-capable) so
// that top-level "g_pXxx:AddYyy_LUA{...}" registration calls succeed without the C++ bindings.
// Also counts which std-lib functions are actually called at load time.
import { Lua } from 'wasmoon-lua5.1';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'fs';

const dir = process.argv[2] ?? '/tmp/hk/lua';
const out = process.argv[3];
// = CX2Main::LoadLuaEnum() (X2Main.cpp) preload order for the HK client binder, + DLG_Map_Enum/EnumString used by UI scripts
const PRELOAD = ['Enum.lua', 'DungeonEnum.lua', 'MassFileMappingList_HK.lua', 'StringID_def.lua', 'DLG_Map_Enum.lua', 'EnumString.lua'];

const PRELUDE = `
__CALLS = 0
__ROOTS = {}
__STD = {}
local setmetatable, rawget, tostring, pairs, concat, match = setmetatable, rawget, tostring, pairs, table.concat, string.match
-- C++ getters whose numeric result is used arithmetically/comparatively at load time
local NUMERIC = { GetDummyValue = 4 }
function __DUMP(t) local o = {} for k, v in pairs(t) do o[#o+1] = k .. "=" .. v end return concat(o, "\\n") end
local mt
local function mk(path)
  return setmetatable({ __path = path }, mt)
end
local function arith() return 0 end
mt = {
  __index = function(t, k) return mk(rawget(t, "__path") .. "." .. tostring(k)) end,
  __newindex = function(t, k, v) end,
  __call = function(self, ...)
    __CALLS = __CALLS + 1
    local p = rawget(self, "__path")
    local n = NUMERIC[match(p, "([%w_]+)$")]
    if n then return n end
    return mk(p .. "()")
  end,
  __add = arith, __sub = arith, __mul = arith, __div = arith, __mod = arith, __pow = arith, __unm = arith,
  __concat = function(a, b) return tostring(a) .. tostring(b) end,
  __tostring = function(t) return rawget(t, "__path") end,
  __len = function() return 0 end,
}
-- wrap std libs to count usage
for _, lib in ipairs({ "string", "table", "math", "os", "io", "coroutine", "debug" }) do
  local L = _G[lib]
  if type(L) == "table" then
    for name, f in pairs(L) do
      if type(f) == "function" then
        local key = lib .. "." .. name
        L[name] = function(...) __STD[key] = (__STD[key] or 0) + 1; return f(...) end
      end
    end
  end
end
for _, name in ipairs({ "pairs", "ipairs", "next", "unpack", "select", "loadstring", "dofile", "require",
    "setfenv", "getfenv", "print", "tostring", "tonumber", "type", "pcall", "xpcall", "error", "assert",
    "rawget", "rawset", "setmetatable", "getmetatable", "collectgarbage", "module" }) do
  local f = _G[name]
  if type(f) == "function" then
    _G[name] = function(...) __STD[name] = (__STD[name] or 0) + 1; return f(...) end
  end
end
setmetatable(_G, { __index = function(t, k) __ROOTS[k] = (__ROOTS[k] or 0) + 1; return mk(k) end })
`;

const files = readdirSync(dir).filter(f => f.toLowerCase().endsWith('.lua')).sort();
const pre = PRELOAD.filter(f => existsSync(`${dir}/${f}`)).map(f => readFileSync(`${dir}/${f}`, 'utf8'));
let ok = 0, calls = 0, chars = 0;
const fails: { file: string; err: string }[] = [];
const roots = new Map<string, number>();
const std = new Map<string, number>();
const t0 = performance.now();
for (const f of files) {
  const src = readFileSync(`${dir}/${f}`, 'utf8');
  chars += src.length;
  const lua = await Lua.create();
  try {
    lua.doStringSync(PRELUDE);
    for (const p of pre) lua.doStringSync(p);
    lua.doStringSync('__CALLS = 0; __ROOTS = {}; __STD = {}');
    lua.doStringSync(src);
    ok++;
    calls += lua.doStringSync('return __CALLS') as number;
    const r = lua.doStringSync('return __DUMP(__ROOTS)') as string;
    for (const line of r.split('\n').filter(Boolean)) { const [k, v] = line.split('='); roots.set(k, (roots.get(k) ?? 0) + Number(v)); }
    const s = lua.doStringSync('return __DUMP(__STD)') as string;
    for (const line of s.split('\n').filter(Boolean)) { const [k, v] = line.split('='); std.set(k, (std.get(k) ?? 0) + Number(v)); }
  } catch (e: any) {
    fails.push({ file: f, err: String(e?.message ?? e).slice(0, 200) });
  } finally {
    lua.global.close();
  }
}
const ms = performance.now() - t0;
const sortMap = (m: Map<string, number>) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]));
const result = { vm: 'wasmoon-lua5.1@1.18.13', bun: Bun.version, files: files.length, ok, fail: fails.length, calls, chars, ms: Math.round(ms), fails, std_calls: sortMap(std), undefined_roots: sortMap(roots) };
console.log(`files ${files.length} ok ${ok} fail ${fails.length} calls ${calls} chars ${chars} ms ${Math.round(ms)}`);
for (const x of fails.slice(0, 30)) console.log('FAIL', x.file, x.err);
console.log('std', JSON.stringify(result.std_calls));
console.log('roots(top30)', Object.entries(result.undefined_roots).slice(0, 30).map(([k, v]) => `${k}:${v}`).join(' '));
if (out) writeFileSync(out, JSON.stringify(result, null, 1));
