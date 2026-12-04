// Deep-dump STAGE_LIST from original Dungeon_*.lua with C++ enum tables injected.
import { readFileSync, writeFileSync } from "fs";
import { loadLuaJitChunk, runLuaJitProto } from "../src/formats/luajit.ts";

const enums = JSON.parse(readFileSync("/tmp/enums.json", "utf8"));
const path = process.argv[2]!;
const proto = loadLuaJitChunk(new Uint8Array(readFileSync(path)));

// Build flat env: enum members as globals + namespace tables (NPC_UNIT_ID.NUI_X)
const env: Record<string, any> = {};
for (const [ns, table] of Object.entries(enums as Record<string, Record<string, number>>)) {
  env[ns] = { ...table };
  for (const [k, v] of Object.entries(table)) {
    if (!(k in env)) env[k] = v; // bare NUI_CHICKEN etc.
  }
}
// Common aliases used by stage scripts
env.CT_ST = env.CT_STAGE;
// Return plain tables from lua: runLuaJitProto stores lua tables as JS objects/arrays already

const roots: Record<string, any> = {};
// Wrap env set to capture roots
const captured = new Proxy(env, {
  set(t, k, v) { t[k as string] = v; roots[k as string] = v; return true; },
  get(t, k) {
    if (typeof k === "string" && k in t) return t[k];
    return t[k as any];
  },
  has(t, k) { return true; }, // unresolved enum identifiers → string name fallback in VM
});

try { runLuaJitProto(proto, captured as any, []); } catch (e: any) { console.log("ERR", e.message); }

const seen = new WeakSet();
function dump(v: any, d = 0): any {
  if (d > 30) return "...";
  if (v === null || v === undefined) return null;
  if (typeof v === "function") return "[fn]";
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "object") {
    if (seen.has(v)) return "[circ]";
    seen.add(v);
    if (Array.isArray(v)) return v.map((x) => dump(x, d + 1));
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = dump(x, d + 1);
    return o;
  }
  return String(v);
}

const out: any = {};
for (const [k, v] of Object.entries({ ...env, ...roots })) {
  // only keep roots set by the script + STAGE_LIST etc.
  if (roots[k] !== undefined || k === "STAGE_LIST") out[k] = dump(roots[k] ?? v);
}
// Prefer only script-set roots
const scriptOut: any = {};
for (const [k, v] of Object.entries(roots)) scriptOut[k] = dump(v);
// Also dump env keys that the script may have read-but-not-set (unlikely)

const json = JSON.stringify(scriptOut, null, 1);
writeFileSync(process.argv[3] ?? "/tmp/stage_dump.json", json);
console.log("roots:", Object.keys(scriptOut));
console.log("bytes:", json.length);
if (scriptOut.STAGE_LIST) {
  const sl = scriptOut.STAGE_LIST;
  for (const sk of Object.keys(sl)) {
    if (sk === "DUNGEON_MAP") continue;
    const st = sl[sk];
    console.log("\n==", sk, "WORLD_ID=", st.WORLD_ID, "READY_NPC=", JSON.stringify(st.READY_NPC));
    for (const ssk of Object.keys(st)) {
      if (!ssk.startsWith("SUB_STAGE")) continue;
      const sub = st[ssk];
      console.log(" ", ssk, {
        MAIN: sub.MAIN_LINE_SET, START_LS: sub.START_LINE_SET, END_LS: sub.END_LINE_SET, GO: sub.GO_TYPE,
      });
      console.log("  CLEAR_COND:", JSON.stringify(sub.CLEAR_COND0 ?? sub.CLEAR_COND, null, 1));
      const ng = sub.NPC_GROUP ?? {};
      console.log("  NPC_GROUP count:", Object.keys(ng).length);
      for (const [gk, g] of Object.entries(ng as Record<string, any>)) {
        console.log("   grp", gk, "NPC_ID=", g.NPC_ID, "START_POS=", JSON.stringify(g.START_POS),
          "ACTIVE=", g.ACTIVE, "IS_RIGHT=", g.IS_RIGHT, "GAGE=", g.GAGE_BAR, "NO_DROP=", g.NO_DROP,
          "GRADE=", g.MONSTER_GRADE, "BOSS_HP_LINES=", g.BOSS_GAUGE_HP_LINES, "HAVE_BOSS=", g.HAVE_BOSS_GAGE,
          "FOCUS=", g.FOCUS_CAMERA, "STOP=", g.STOP_AT_START_STATE, "SHOW_NAME=", g.SHOW_BOSS_NAME);
      }
      if (sub.TRIGGER_LIST) console.log("  TRIGGERS:", JSON.stringify(sub.TRIGGER_LIST));
      if (sub.CURTAIN_GROUP) console.log("  CURTAINS:", JSON.stringify(sub.CURTAIN_GROUP));
      if (sub.CREATED_NPC_DROP_TIMES) console.log("  DROP_TIMES:", JSON.stringify(sub.CREATED_NPC_DROP_TIMES));
    }
  }
}
