// Extract enum tables (NPC_UNIT_ID, CLEAR_TYPE, WORLD_ID, ...) from original Enum.lua → /tmp/enums.json
import { readFileSync, writeFileSync } from "fs";
import { loadLuaJitChunk, runLuaJitProto } from "../src/formats/luajit.ts";

const path = process.argv[2] ?? "/tmp/Enum.lua";
const proto = loadLuaJitChunk(new Uint8Array(readFileSync(path)));
const roots: Record<string, any> = {};
const env: Record<string, any> = {};
const captured = new Proxy(env, {
  set(t, k, v) { (t as any)[k as string] = v; roots[k as string] = v; return true; },
  get(t, k) { return (t as any)[k]; },
  has() { return true; },
});
try { runLuaJitProto(proto, captured as any, []); } catch (e: any) { console.log("ERR", e.message); }

const wanted = ["NPC_UNIT_ID", "WORLD_ID", "CLEAR_TYPE", "CLEAR_CONDITION", "GO_TYPE", "DUNGEON_ID", "MONSTER_GRADE"];
const out: Record<string, Record<string, number>> = {};
for (const name of wanted) {
  const t = roots[name] ?? env[name];
  if (t && typeof t === "object") {
    const o: Record<string, number> = {};
    for (const [k, v] of Object.entries(t)) {
      if (typeof v === "number") o[k] = v;
    }
    out[name] = o;
    console.log(name, "members:", Object.keys(o).length);
  } else {
    console.log(name, "NOT FOUND, type:", typeof t);
  }
}
// Also check bare globals that might hold enums
console.log("roots:", Object.keys(roots).slice(0, 50));
console.log("env keys sample:", Object.keys(env).filter(k => k.startsWith("NUI_") || k.startsWith("WI_") || k.startsWith("CT_")).slice(0, 20));

// Save: prefer script roots; also flatten any NUI_* bare globals into NPC_UNIT_ID
if (!out.NPC_UNIT_ID) out.NPC_UNIT_ID = {};
for (const [k, v] of Object.entries({ ...env, ...roots })) {
  if (k.startsWith("NUI_") && typeof v === "number") out.NPC_UNIT_ID[k] = v;
}
writeFileSync("/tmp/enums.json", JSON.stringify(out, null, 1));
console.log("saved /tmp/enums.json", JSON.stringify(Object.fromEntries(Object.entries(out).map(([k,v])=>[k,Object.keys(v).length]))));
// Print key values
const nui = out.NPC_UNIT_ID ?? {};
for (const k of ["NUI_CHICKEN","NUI_CHICKEN_FEMALE","NUI_THIEF_THIN_ZERO","NUI_BENDERS_THIEF","NUI_BENDERS_NORMAL","NUI_PPORU_GIANT_WHITE","NUI_RUBEN_EL_TREE_GATE","NUI_RUBEN_EL_TREE_GATE_POST","NUI_BOX","NUI_CHEST"]) {
  console.log(k, nui[k]);
}
console.log("WORLD_ID sample:", Object.entries(out.WORLD_ID ?? {}).filter(([k])=>k.includes("RUBEN_EL_TREE")).slice(0,5));
console.log("CLEAR_TYPE:", out.CLEAR_TYPE);
console.log("CLEAR_CONDITION:", out.CLEAR_CONDITION);
console.log("GO_TYPE:", out.GO_TYPE);
