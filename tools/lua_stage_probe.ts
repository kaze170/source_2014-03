// Dump SUB_STAGE / clear-condition / NPC / trigger structure from original stage & dungeon lua (KLua bytecode).
import { readFileSync } from "fs";
import { loadLuaJitChunk, runLuaJitProto } from "../src/formats/luajit.ts";

function runChunk(path: string) {
  const proto = loadLuaJitChunk(new Uint8Array(readFileSync(path)));
  const roots: Record<string, any> = {};
  const data: any = {};
  const cache = new Map<string, any>();
  function makeRecorder(p: string): any {
    const fn: any = (...args: any[]) => { (data[p] ??= { calls: [] }).calls.push(args); return get(p + "()"); };
    return new Proxy(fn, {
      get(t, k) {
        if (k === "then") return undefined;
        if (k === "__path") return p;
        if (typeof k === "symbol") return Reflect.get(t, k);
        if (typeof k === "string" && (k === "valueOf" || k === "toString" || k === "toJSON")) return () => p;
        return get(p + "." + String(k));
      },
      set(_t, k, v) { (data[p] ??= {}).props ??= {}; data[p].props[String(k)] = v; return true; },
      apply(_t, _th, args) { (data[p] ??= { calls: [] }).calls.push(args); return get(p + "()"); },
      has() { return true; },
    });
  }
  function get(p: string): any { if (!cache.has(p)) cache.set(p, makeRecorder(p)); return cache.get(p); }
  const env = new Proxy({}, {
    get(_t, k) { return typeof k === "string" ? get(k) : undefined; },
    set(_t, k, v) { roots[k as string] = v; return true; },
    has() { return true; },
  });
  let rets: any[] = [];
  try { rets = runLuaJitProto(proto, env, []); } catch (e: any) { console.log("ERR", path, e.message); }
  return { roots, data, rets };
}

function summarize(path: string) {
  const { roots, data, rets } = runChunk(path);
  console.log("\n########", path);
  console.log("roots:", Object.keys(roots));
  for (const r of rets) {
    if (r && typeof r === "object") console.log("ret keys:", Object.keys(r.__path ? {} : r).slice(0, 40));
  }
  // Record anything stage-structure related
  for (const [k, v] of Object.entries(data)) {
    if (/SUB_STAGE|CLEAR|NPC_DATA|TRIGGER|GO_TYPE|LINE_SET|STAGE_TYPE|WORLD_ID|MISSION|READY_NPC|CURTAIN/i.test(k)) {
      const props = v.props ? Object.keys(v.props) : [];
      const calls = v.calls?.length ?? 0;
      console.log("REC", k, "props=", JSON.stringify(props).slice(0, 400), "calls=", calls);
      if (v.props) for (const [pk, pv] of Object.entries(v.props)) {
        if (typeof pv !== "object" || pv === null) console.log("   ", k + "." + pk, "=", JSON.stringify(pv)?.slice(0, 200));
        else if ((pv as any).__path) console.log("   ", k + "." + pk, "->", (pv as any).__path);
      }
    }
  }
}

for (const f of process.argv.slice(2)) summarize(f);
