// Pure-TypeScript KLua / LuaJIT 2.0.2 (\x1bKL\x81 / \x1bLJ) bytecode loader & lightweight VM interpreter.
// Executes original Elsword encrypted stage scripts (*_Stage*.lua), *_LineMap.lua, and Dungeon_*.lua directly.

import type { Vec3 } from "../core/math.ts";

export interface LjProto {
  flags: number;
  numParams: number;
  frameSize: number;
  numUv: number;
  bc: Uint32Array;
  uv: Uint16Array;
  kgc: unknown[]; // indexed in natural read order; instruction ~d maps to kgc[kgc.length - 1 - d]
  knum: number[];
}

function readUleb(b: Uint8Array, p: number): [number, number] {
  let v = b[p++];
  if (v >= 0x80) {
    let sh = 7;
    v &= 0x7f;
    while (true) {
      const c = b[p++];
      v = (v + (c & 0x7f) * Math.pow(2, sh));
      if (c < 0x80) break;
      sh += 7;
    }
  }
  return [v >>> 0, p];
}

function readUleb33(b: Uint8Array, p: number): [boolean, number, number] {
  let v = b[p++];
  const isNum = (v & 1) !== 0;
  v >>>= 1;
  if (v >= 0x40) {
    let sh = 6;
    v &= 0x3f;
    while (true) {
      const c = b[p++];
      v = (v + (c & 0x7f) * Math.pow(2, sh));
      if (c < 0x80) break;
      sh += 7;
    }
  }
  return [isNum, v >>> 0, p];
}

const f64Scratch = new ArrayBuffer(8);
const f64View = new DataView(f64Scratch);
function u32PairToF64(lo: number, hi: number): number {
  f64View.setUint32(0, lo >>> 0, true);
  f64View.setUint32(4, hi >>> 0, true);
  return f64View.getFloat64(0, true);
}

function cloneTemplateValue(v: unknown): any {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const out: Record<string | number, any> = {};
    for (const k of Object.keys(v as Record<string, any>)) {
      out[k] = cloneTemplateValue((v as any)[k]);
    }
    return out;
  }
  return v;
}

export function loadLuaJitChunk(buf: Uint8Array): LjProto {
  // Handle UTF-8 BOM + plain text fallback check
  if (buf.length < 5 || buf[0] !== 0x1b || !((buf[1] === 0x4b && buf[2] === 0x4c) || (buf[1] === 0x4c && buf[2] === 0x4a))) {
    throw new Error("Not a KLua / LuaJIT 2.0 bytecode chunk");
  }
  const _ver = buf[3];
  let [flags, p] = readUleb(buf, 4);
  if ((flags & 2) === 0) {
    const [nlen, np] = readUleb(buf, p);
    p = np + nlen;
  }

  const childStack: LjProto[] = [];
  const td = new TextDecoder("utf-8");

  const readKtabk = (q: number): [any, number] => {
    let tp: number;
    [tp, q] = readUleb(buf, q);
    if (tp === 0) return [null, q];
    if (tp === 1) return [false, q];
    if (tp === 2) return [true, q];
    if (tp === 3) {
      let iv: number;
      [iv, q] = readUleb(buf, q);
      return [iv | 0, q];
    }
    if (tp === 4) {
      let lo: number, hi: number;
      [lo, q] = readUleb(buf, q);
      [hi, q] = readUleb(buf, q);
      return [u32PairToF64(lo, hi), q];
    }
    const slen = tp - 5;
    const s = td.decode(buf.subarray(q, q + slen));
    return [s, q + slen];
  };

  while (p < buf.length) {
    let plen: number;
    [plen, p] = readUleb(buf, p);
    if (plen === 0) break;
    const pend = p + plen;
    const pflags = buf[p];
    const numParams = buf[p + 1];
    const frameSize = buf[p + 2];
    const numUv = buf[p + 3];
    let q = p + 4;
    let numKgc: number, numKn: number, numBc: number;
    [numKgc, q] = readUleb(buf, q);
    [numKn, q] = readUleb(buf, q);
    [numBc, q] = readUleb(buf, q);
    if ((flags & 2) === 0) {
      let dbgLen: number;
      [dbgLen, q] = readUleb(buf, q);
      if (dbgLen > 0) {
        [, q] = readUleb(buf, q);
        [, q] = readUleb(buf, q);
      }
    }

    const bc = new Uint32Array(numBc);
    const dv = new DataView(buf.buffer, buf.byteOffset + q, numBc * 4);
    for (let i = 0; i < numBc; i++) bc[i] = dv.getUint32(i * 4, true);
    q += numBc * 4;

    const uv = new Uint16Array(numUv);
    const udv = new DataView(buf.buffer, buf.byteOffset + q, numUv * 2);
    for (let i = 0; i < numUv; i++) uv[i] = udv.getUint16(i * 2, true);
    q += numUv * 2;

    const kgc: unknown[] = new Array(numKgc);
    for (let i = 0; i < numKgc; i++) {
      let tp: number;
      [tp, q] = readUleb(buf, q);
      if (tp === 0) {
        kgc[i] = childStack.pop()!;
      } else if (tp === 1) {
        let narr: number, nhash: number;
        [narr, q] = readUleb(buf, q);
        [nhash, q] = readUleb(buf, q);
        const tab: Record<string | number, any> = {};
        for (let ai = 0; ai < narr; ai++) {
          let v: any;
          [v, q] = readKtabk(q);
          if (ai > 0 && v !== null) tab[ai] = v;
        }
        for (let hi = 0; hi < nhash; hi++) {
          let k: any, v: any;
          [k, q] = readKtabk(q);
          [v, q] = readKtabk(q);
          if (k !== null) tab[k] = v;
        }
        kgc[i] = tab;
      } else if (tp === 2 || tp === 3) {
        let lo: number, hi: number;
        [lo, q] = readUleb(buf, q);
        [hi, q] = readUleb(buf, q);
        kgc[i] = lo + hi * 4294967296;
      } else if (tp === 4) {
        for (let k = 0; k < 4; k++) [, q] = readUleb(buf, q);
        kgc[i] = 0;
      } else {
        const slen = tp - 5;
        kgc[i] = td.decode(buf.subarray(q, q + slen));
        q += slen;
      }
    }

    const knum: number[] = new Array(numKn);
    for (let i = 0; i < numKn; i++) {
      let isNum: boolean, lo: number;
      [isNum, lo, q] = readUleb33(buf, q);
      if (isNum) {
        let hi: number;
        [hi, q] = readUleb(buf, q);
        knum[i] = u32PairToF64(lo, hi);
      } else {
        knum[i] = lo | 0;
      }
    }

    childStack.push({ flags: pflags, numParams, frameSize, numUv, bc, uv, kgc, knum });
    p = pend;
  }

  if (childStack.length === 0) throw new Error("Empty LuaJIT chunk");
  return childStack[childStack.length - 1];
}

// Opcode indices from luajitLib/LuaJIT-2.0.2/src/lj_bc.h
const enum Op {
  ISLT = 0, ISGE = 1, ISLE = 2, ISGT = 3,
  ISEQV = 4, ISNEV = 5, ISEQS = 6, ISNES = 7, ISEQN = 8, ISNEN = 9, ISEQP = 10, ISNEP = 11,
  ISTC = 12, ISFC = 13, IST = 14, ISF = 15,
  MOV = 16, NOT = 17, UNM = 18, LEN = 19,
  ADDVN = 20, SUBVN = 21, MULVN = 22, DIVVN = 23, MODVN = 24,
  ADDNV = 25, SUBNV = 26, MULNV = 27, DIVNV = 28, MODNV = 29,
  ADDVV = 30, SUBVV = 31, MULVV = 32, DIVVV = 33, MODVV = 34,
  POW = 35, CAT = 36,
  KSTR = 37, KCDATA = 38, KSHORT = 39, KNUM = 40, KPRI = 41, KNIL = 42,
  UGET = 43, USETV = 44, USETS = 45, USETN = 46, USETP = 47, UCLO = 48, FNEW = 49,
  TNEW = 50, TDUP = 51, GGET = 52, GSET = 53,
  TGETV = 54, TGETS = 55, TGETB = 56,
  TSETV = 57, TSETS = 58, TSETB = 59, TSETM = 60,
  CALLM = 61, CALL = 62, CALLMT = 63, CALLT = 64,
  ITERC = 65, ITERN = 66, VARG = 67, ISNEXT = 68,
  RETM = 69, RET = 70, RET0 = 71, RET1 = 72,
  FORI = 73, JFORI = 74, FORL = 75, IFORL = 76, JFORL = 77,
  ITERL = 78, IITERL = 79, JITERL = 80,
  LOOP = 81, ILOOP = 82, JLOOP = 83, JMP = 84,
}

export function runLuaJitProto(proto: LjProto, env: Record<string, any>, args: any[] = []): any[] {
  const slots: any[] = new Array(Math.max(proto.frameSize + 32, 64)).fill(null);
  for (let i = 0; i < args.length && i < proto.numParams; i++) slots[i] = args[i];
  let mulRes: any[] = [];

  const kgcAt = (d: number) => proto.kgc[proto.kgc.length - 1 - d];
  const truthy = (v: any) => v !== null && v !== undefined && v !== false;

  const bc = proto.bc;
  let pc = 0;
  let steps = 0;
  const maxSteps = 500_000;

  while (pc < bc.length && steps++ < maxSteps) {
    const ins = bc[pc++];
    const op = ins & 0xff;
    const a = (ins >>> 8) & 0xff;
    const c = (ins >>> 16) & 0xff;
    const b = (ins >>> 24) & 0xff;
    const d = ins >>> 16;

    const doJumpNext = () => {
      const jmpIns = bc[pc];
      const j = (jmpIns >>> 16) - 0x8000;
      pc = pc + 1 + j;
    };

    switch (op) {
      case Op.ISLT: if (slots[a] < slots[d]) doJumpNext(); else pc++; break;
      case Op.ISGE: if (slots[a] >= slots[d]) doJumpNext(); else pc++; break;
      case Op.ISLE: if (slots[a] <= slots[d]) doJumpNext(); else pc++; break;
      case Op.ISGT: if (slots[a] > slots[d]) doJumpNext(); else pc++; break;
      case Op.ISEQV: if (slots[a] === slots[d]) doJumpNext(); else pc++; break;
      case Op.ISNEV: if (slots[a] !== slots[d]) doJumpNext(); else pc++; break;
      case Op.ISEQS: if (slots[a] === kgcAt(d)) doJumpNext(); else pc++; break;
      case Op.ISNES: if (slots[a] !== kgcAt(d)) doJumpNext(); else pc++; break;
      case Op.ISEQN: if (slots[a] === proto.knum[d]) doJumpNext(); else pc++; break;
      case Op.ISNEN: if (slots[a] !== proto.knum[d]) doJumpNext(); else pc++; break;
      case Op.ISEQP: {
        const pv = d === 0 ? null : d === 1 ? false : true;
        if (slots[a] === pv) doJumpNext(); else pc++;
        break;
      }
      case Op.ISNEP: {
        const pv = d === 0 ? null : d === 1 ? false : true;
        if (slots[a] !== pv) doJumpNext(); else pc++;
        break;
      }
      case Op.ISTC: if (truthy(slots[d])) { slots[a] = slots[d]; doJumpNext(); } else pc++; break;
      case Op.ISFC: if (!truthy(slots[d])) { slots[a] = slots[d]; doJumpNext(); } else pc++; break;
      case Op.IST: if (truthy(slots[d])) doJumpNext(); else pc++; break;
      case Op.ISF: if (!truthy(slots[d])) doJumpNext(); else pc++; break;

      case Op.MOV: slots[a] = slots[d]; break;
      case Op.NOT: slots[a] = !truthy(slots[d]); break;
      case Op.UNM: slots[a] = -Number(slots[d] ?? 0); break;
      case Op.LEN: {
        const v = slots[d];
        if (typeof v === "string") slots[a] = v.length;
        else if (v && typeof v === "object") {
          let n = 0;
          while (v[n + 1] !== undefined && v[n + 1] !== null) n++;
          slots[a] = n;
        } else slots[a] = 0;
        break;
      }

      case Op.ADDVN: slots[a] = Number(slots[b]) + proto.knum[c]; break;
      case Op.SUBVN: slots[a] = Number(slots[b]) - proto.knum[c]; break;
      case Op.MULVN: slots[a] = Number(slots[b]) * proto.knum[c]; break;
      case Op.DIVVN: slots[a] = Number(slots[b]) / proto.knum[c]; break;
      case Op.MODVN: slots[a] = Number(slots[b]) % proto.knum[c]; break;

      case Op.ADDNV: slots[a] = proto.knum[c] + Number(slots[b]); break;
      case Op.SUBNV: slots[a] = proto.knum[c] - Number(slots[b]); break;
      case Op.MULNV: slots[a] = proto.knum[c] * Number(slots[b]); break;
      case Op.DIVNV: slots[a] = proto.knum[c] / Number(slots[b]); break;
      case Op.MODNV: slots[a] = proto.knum[c] % Number(slots[b]); break;

      case Op.ADDVV: slots[a] = Number(slots[b]) + Number(slots[c]); break;
      case Op.SUBVV: slots[a] = Number(slots[b]) - Number(slots[c]); break;
      case Op.MULVV: slots[a] = Number(slots[b]) * Number(slots[c]); break;
      case Op.DIVVV: slots[a] = Number(slots[b]) / Number(slots[c]); break;
      case Op.MODVV: slots[a] = Number(slots[b]) % Number(slots[c]); break;
      case Op.POW: slots[a] = Math.pow(Number(slots[b]), Number(slots[c])); break;
      case Op.CAT: {
        let s = "";
        for (let r = b; r <= c; r++) s += String(slots[r] ?? "");
        slots[a] = s;
        break;
      }

      case Op.KSTR: slots[a] = kgcAt(d); break;
      case Op.KSHORT: slots[a] = (d << 16) >> 16; break;
      case Op.KNUM: slots[a] = proto.knum[d]; break;
      case Op.KPRI: slots[a] = d === 0 ? null : d === 1 ? false : true; break;
      case Op.KNIL: for (let r = a; r <= d; r++) slots[r] = null; break;

      case Op.FNEW: {
        const sub = kgcAt(d) as LjProto;
        slots[a] = (...callArgs: any[]) => runLuaJitProto(sub, env, callArgs)[0] ?? null;
        break;
      }
      case Op.TNEW: slots[a] = {}; break;
      case Op.TDUP: slots[a] = cloneTemplateValue(kgcAt(d)); break;

      case Op.GGET: {
        const key = kgcAt(d) as string;
        slots[a] = key in env ? env[key] : key; // unresolved enum identifiers evaluate to their own string name!
        break;
      }
      case Op.GSET: {
        const key = kgcAt(d) as string;
        env[key] = slots[a];
        break;
      }

      case Op.TGETV: slots[a] = slots[b]?.[slots[c]] ?? null; break;
      case Op.TGETS: {
        const obj = slots[b];
        const key = kgcAt(c) as string;
        if (obj && typeof obj === "object" && key in obj) {
          slots[a] = obj[key];
        } else if (obj && typeof obj === "object" && typeof obj.__method === "function") {
          slots[a] = (...margs: any[]) => obj.__method(key, ...margs);
        } else {
          slots[a] = null;
        }
        break;
      }
      case Op.TGETB: slots[a] = slots[b]?.[c] ?? null; break;

      case Op.TSETV: if (slots[b]) slots[b][slots[c]] = slots[a]; break;
      case Op.TSETS: if (slots[b]) slots[b][kgcAt(c) as string] = slots[a]; break;
      case Op.TSETB: if (slots[b]) slots[b][c] = slots[a]; break;
      case Op.TSETM: {
        const baseIdx = proto.knum[d];
        const tbl = slots[a - 1];
        if (tbl) {
          for (let i = 0; i < mulRes.length; i++) tbl[baseIdx + i] = mulRes[i];
        }
        break;
      }

      case Op.CALL:
      case Op.CALLM:
      case Op.CALLT:
      case Op.CALLMT: {
        const fn = slots[a];
        const fixedCount = op === Op.CALLM || op === Op.CALLMT ? c : c - 1;
        const callArgs: any[] = [];
        for (let i = 0; i < fixedCount; i++) callArgs.push(slots[a + 1 + i]);
        if (op === Op.CALLM || op === Op.CALLMT) callArgs.push(...mulRes);
        let res: any = null;
        if (typeof fn === "function") {
          res = fn(...callArgs);
        }
        const resArr = Array.isArray(res) && (res as any).__multi ? res : [res];
        if (op === Op.CALLT || op === Op.CALLMT) return resArr;
        if (b === 0) {
          mulRes = resArr;
          for (let i = 0; i < resArr.length; i++) slots[a + i] = resArr[i];
        } else {
          for (let i = 0; i < b - 1; i++) slots[a + i] = resArr[i] ?? null;
        }
        break;
      }

      case Op.RET0: return [];
      case Op.RET1: return [slots[a]];
      case Op.RET: {
        const out: any[] = [];
        for (let i = 0; i < d - 1; i++) out.push(slots[a + i]);
        return out;
      }
      case Op.RETM: {
        const out: any[] = [];
        for (let i = 0; i < d; i++) out.push(slots[a + i]);
        out.push(...mulRes);
        return out;
      }

      case Op.JMP:
      case Op.UCLO: {
        const j = d - 0x8000;
        pc += j;
        break;
      }
      case Op.FORI:
      case Op.JFORI: {
        const idx = Number(slots[a]);
        const stop = Number(slots[a + 1]);
        const step = Number(slots[a + 2]);
        slots[a + 3] = idx;
        if ((step > 0 && idx > stop) || (step <= 0 && idx < stop)) {
          pc += d - 0x8000;
        }
        break;
      }
      case Op.FORL:
      case Op.IFORL: {
        const step = Number(slots[a + 2]);
        const idx = Number(slots[a]) + step;
        const stop = Number(slots[a + 1]);
        slots[a] = idx;
        if ((step > 0 && idx <= stop) || (step <= 0 && idx >= stop)) {
          slots[a + 3] = idx;
          pc += d - 0x8000;
        }
        break;
      }
      case Op.LOOP:
      case Op.ILOOP:
      case Op.JLOOP:
        // Loop hint no-op in interpreter
        break;

      default:
        // Unhandled rare opcodes safely skipped
        break;
    }
  }
  return [];
}

// ---- High-level Elsword Stage World & LineMap & Dungeon Parsers ----

export interface StageMeshObject {
  meshName: string;
  isSkyDome: boolean;
  layer: string;
  pos: Vec3;
  rotDeg: Vec3;
  scale: Vec3;
  uvSpeed: [number, number];
  alphaObject: boolean;
  additive: boolean;
  color: [number, number, number, number];
  viewTrace: boolean;
}

export interface ParsedWorldData {
  objects: StageMeshObject[];
  lineMapFile: string;
  bgm: string;
  lightPos: Vec3;
  skyColor: [number, number, number];
  fogColor: [number, number, number];
}

export function parseWorldLua(bytecode: Uint8Array): ParsedWorldData {
  const proto = loadLuaJitChunk(bytecode);
  const objects: StageMeshObject[] = [];
  let lineMapFile = "";
  let bgm = "";
  let lightPos: Vec3 = { x: 1000, y: 2000, z: -1500 };
  let skyColor: [number, number, number] = [0.45, 0.72, 0.96];
  let fogColor: [number, number, number] = [0.65, 0.85, 0.98];

  const makeMeshObj = (isSkyDome: boolean) => {
    const rec: StageMeshObject = {
      meshName: "",
      isSkyDome,
      layer: isSkyDome ? "XL_SKY_DOME_0" : "XL_SKY_WORLD_BASE_0",
      pos: { x: 0, y: 0, z: 0 },
      rotDeg: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      uvSpeed: [0, 0],
      alphaObject: false,
      additive: false,
      color: [1, 1, 1, 1],
      viewTrace: isSkyDome,
    };
    const renderParam: Record<string, any> = {
      bAlphaBlend: false,
      srcBlend: "D3DBLEND_SRCALPHA",
      destBlend: "D3DBLEND_INVSRCALPHA",
    };
    const handle: any = {
      __rec: rec,
      GetRenderParam: () => renderParam,
      __method: (name: string, _self: any, ...args: any[]) => {
        switch (name) {
          case "SetXMesh":
          case "SetXMesh_LUA":
          case "SetDomeMesh":
          case "SetDomeMesh_LUA":
            rec.meshName = String(args[0] ?? "");
            break;
          case "SetXMeshLOD":
            if (!rec.meshName) rec.meshName = String(args[0] ?? "");
            break;
          case "SetLayer":
            rec.layer = String(args[0] ?? rec.layer);
            break;
          case "SetPos":
            if (args[0] && typeof args[0] === "object") rec.pos = { x: Number(args[0].x ?? 0), y: Number(args[0].y ?? 0), z: Number(args[0].z ?? 0) };
            else if (args.length >= 3) rec.pos = { x: Number(args[0]), y: Number(args[1]), z: Number(args[2]) };
            break;
          case "SetRotateDegree":
          case "SetRotation":
            if (args[0] && typeof args[0] === "object") rec.rotDeg = { x: Number(args[0].x ?? 0), y: Number(args[0].y ?? 0), z: Number(args[0].z ?? 0) };
            else if (args.length >= 3) rec.rotDeg = { x: Number(args[0]), y: Number(args[1]), z: Number(args[2]) };
            break;
          case "SetScale":
            if (args[0] && typeof args[0] === "object") rec.scale = { x: Number(args[0].x ?? 1), y: Number(args[0].y ?? 1), z: Number(args[0].z ?? 1) };
            else if (typeof args[0] === "number") rec.scale = { x: args[0], y: Number(args[1] ?? args[0]), z: Number(args[2] ?? args[0]) };
            break;
          case "SetTex0UVSpeed":
            rec.uvSpeed = [Number(args[0] ?? 0), Number(args[1] ?? 0)];
            break;
          case "SetAlphaObject":
            rec.alphaObject = Boolean(args[0]);
            break;
          case "SetViewTrace":
            rec.viewTrace = Boolean(args[0]);
            break;
          case "SetColorFactor":
          case "SetOriginalColorFactor":
          case "SetColor":
            if (args[0] && typeof args[0] === "object" && "r" in args[0]) {
              rec.color = [args[0].r, args[0].g, args[0].b, args[0].a ?? 1];
            } else if (args.length >= 3) {
              rec.color = [Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3] ?? 1)];
            }
            break;
        }
        return handle;
      },
    };
    objects.push({ ...rec }); // placeholder replaced below via reference
    objects[objects.length - 1] = rec;
    // Sync renderParam post-run via getter closure
    (rec as any).__rp = renderParam;
    return handle;
  };

  const dummyLayer = {
    __method: () => dummyLayer,
  };

  const g_pWorld = {
    __method: (name: string, _self: any, ...args: any[]) => {
      switch (name) {
        case "CreateSkyDome": return makeMeshObj(true);
        case "CreateObjectMesh": return makeMeshObj(false);
        case "CreateWorldLayer": return dummyLayer;
        case "SetLineMap": lineMapFile = String(args[0] ?? ""); break;
        case "SetBGM": bgm = String(args[0] ?? ""); break;
        case "SetLightPos":
          if (args[0] && typeof args[0] === "object") lightPos = args[0];
          break;
        case "SetFogWorld":
          if (args.length >= 7) {
            fogColor = [Number(args[4] ?? 0.7), Number(args[5] ?? 0.85), Number(args[6] ?? 0.98)];
            skyColor = fogColor;
          }
          break;
      }
      return null;
    },
  };

  const env: Record<string, any> = {
    TRUE: true,
    FALSE: false,
    D3DXVECTOR3: (x = 0, y = 0, z = 0) => ({ x: Number(x), y: Number(y), z: Number(z) }),
    D3DXVECTOR2: (x = 0, y = 0) => ({ x: Number(x), y: Number(y) }),
    D3DXCOLOR: (r = 1, g = 1, b = 1, a = 1) => ({ r: Number(r), g: Number(g), b: Number(b), a: Number(a) }),
    X2_LAYER: new Proxy({}, { get: (_t, k) => String(k) }),
    D3DBLEND: new Proxy({}, { get: (_t, k) => String(k) }),
    g_pWorld,
  };

  runLuaJitProto(proto, env);

  for (const o of objects) {
    const rp = (o as any).__rp;
    if (rp) {
      if (rp.bAlphaBlend) o.alphaObject = true;
      if (String(rp.destBlend).includes("ONE") || String(rp.destBlend).includes("DESTALPHA")) {
        o.additive = true;
        o.alphaObject = true;
      }
      delete (o as any).__rp;
    }
    if (o.layer.includes("EFFECT")) {
      o.alphaObject = true;
    }
  }

  return {
    objects: objects.filter((o) => o.meshName.length > 0),
    lineMapFile,
    bgm,
    lightPos,
    skyColor,
    fogColor,
  };
}

export interface LineSegment3D {
  lineNum: number;
  lineType: string;
  start: Vec3;
  end: Vec3;
  beforeLine: number;
  nextLine: number;
  lineSet: number;
  canDown: boolean;
  cameraIndex: number;
  portalGroup: number;
}

export interface LineMapCameraPreset {
  eye: Vec3;
  lookAt: Vec3;
  focusUnit: boolean;
}

/** One AddStartPos entry: keyed map lookup (C++ m_mapStartInfo[key]). */
export interface StartPosInfo {
  key: number;
  pos: Vec3;
  isRight: boolean;
  lineIndex: number;
}

export interface ParsedLineMap {
  landHeight: number;
  segments: LineSegment3D[];
  /** Red-team starts from SetTeamStartPos (player InitPosition(true, i) uses index i). */
  teamStarts: StartPosInfo[];
  /** AddStartPos keyed by explicit key (NPC START_POS → GetStartPosition(key)). */
  startByKey: Map<number, StartPosInfo>;
  cameras: LineMapCameraPreset[];
}

export function parseLineMapLua(bytecode: Uint8Array): ParsedLineMap {
  const proto = loadLuaJitChunk(bytecode);
  let landHeight = 0;
  const segments: LineSegment3D[] = [];
  const teamStarts: StartPosInfo[] = [];
  const startByKey = new Map<number, StartPosInfo>();
  const cameras: LineMapCameraPreset[] = [];

  const g_pLineMap = {
    __method: (name: string, _self: any, ...args: any[]) => {
      if (name === "SetLandHeight") {
        landHeight = Number(args[0] ?? 0);
      } else if (name === "SetTeamStartPos") {
        // SetTeamStartPos(bRed, pos, bRight, iLineIndex) — push into red-team vector
        const pos = args[1];
        if (pos && typeof pos === "object" && "x" in pos && "y" in pos) {
          teamStarts.push({
            key: teamStarts.length,
            pos: { x: Number(pos.x), y: Number(pos.y), z: Number(pos.z ?? 0) },
            isRight: Boolean(args[2]),
            lineIndex: Number(args[3] ?? 0),
          });
        }
      } else if (name === "AddStartPos") {
        // AddStartPos(key, pos, bRight, iLineIndex) — map[key] = info (keys start at 1)
        const key = Number(args[0]);
        const pos = args[1];
        if (Number.isFinite(key) && pos && typeof pos === "object" && "x" in pos && "y" in pos) {
          startByKey.set(key, {
            key,
            pos: { x: Number(pos.x), y: Number(pos.y), z: Number(pos.z ?? 0) },
            isRight: Boolean(args[2]),
            lineIndex: Number(args[3] ?? 0),
          });
        }
      } else if (name === "AddCameraData_LUA") {
        const t = args[0] ?? {};
        cameras.push({
          eye: t.EYE_POS ?? { x: 0, y: 200, z: -900 },
          lookAt: t.LOOKAT_POS ?? { x: 0, y: 100, z: 0 },
          focusUnit: t.FOCUS_UNIT !== false,
        });
      } else if (name === "AddLine_LUA") {
        const t = args[0] ?? {};
        if (t.START_POS && t.END_POS) {
          segments.push({
            lineNum: Number(t.LINE_NUM ?? segments.length),
            lineType: String(t.LINE_TYPE ?? "LT_NORMAL"),
            start: { x: Number(t.START_POS.x), y: Number(t.START_POS.y), z: Number(t.START_POS.z) },
            end: { x: Number(t.END_POS.x), y: Number(t.END_POS.y), z: Number(t.END_POS.z) },
            beforeLine: Number(t.BEFORE_LINE ?? -1),
            nextLine: Number(t.NEXT_LINE ?? -1),
            lineSet: Number(t.LINE_SET ?? 0),
            canDown: t.CAN_DOWN !== false && Boolean(t.CAN_DOWN ?? (Number(t.BEFORE_LINE ?? -1) === -1 && Number(t.NEXT_LINE ?? -1) === -1)),
            cameraIndex: Number(t.CAMERA_INDEX ?? -1),
            portalGroup: Number(t.POTAL_GROUP ?? 0),
          });
        }
      }
      return true;
    },
  };

  const env: Record<string, any> = {
    TRUE: true,
    FALSE: false,
    D3DXVECTOR3: (x = 0, y = 0, z = 0) => ({ x: Number(x), y: Number(y), z: Number(z) }),
    LINE_TYPE: new Proxy({}, { get: (_t, k) => String(k) }),
    g_pLineMap,
  };

  runLuaJitProto(proto, env);
  segments.sort((a, b) => a.lineNum - b.lineNum);
  return { landHeight, segments, teamStarts, startByKey, cameras };
}
