// Binary .X token walker — inventory AnimationSets/Animation blocks/bone names/key types.
import { readFileSync } from "fs";
import { KomArchive } from "../src/formats/kom.ts";
import { decompressXofIfNeeded } from "../src/formats/inflate.ts";

const kom = new KomArchive(readFileSync("public/koms/els_ruben.kom"));
const raw = kom.extract("Motion_CHICKEN_ELTREE_FEMALE.x")!;
const buf = new Uint8Array(decompressXofIfNeeded(raw));
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let p = 16;
const end = buf.byteLength;
let intCount = 0;
let floatCount = 0;

function peekWord(): number { return dv.getUint16(p, true); }
function readWord(): number { const v = dv.getUint16(p, true); p += 2; return v; }
function readDWord(): number { const v = dv.getUint32(p, true); p += 4; return v; }
function readName(): string {
  const len = readDWord();
  const s = Buffer.from(buf.subarray(p, p + len)).toString("latin1");
  p += len;
  return s;
}
function readInt(): number {
  if (intCount === 0) {
    const t = readWord();
    if (t === 0x06) intCount = readDWord();
    else intCount = 1;
  }
  intCount--;
  return readDWord();
}
function readFloat(): number {
  if (floatCount === 0) {
    const t = readWord();
    if (t === 0x07) floatCount = readDWord();
    else floatCount = 1;
  }
  floatCount--;
  const v = dv.getFloat32(p, true); p += 4; return v;
}
/** Consume one generic token's payload (no object dispatch). */
function skipToken(t: number) {
  switch (t) {
    case 1: readName(); break;
    case 2: { const len = readDWord(); p += len + 2; break; }
    case 3: p += 4; break;
    case 5: p += 16; break;
    case 6: { const n = readDWord(); p += n * 4; break; }
    case 7: { const n = readDWord(); p += n * 4; break; }
    case 0x0a: case 0x0b: case 0x0c: case 0x0d: case 0x0e: case 0x0f:
    case 0x10: case 0x11: case 0x12: case 0x13: case 0x14:
    case 0x28: case 0x29: case 0x2a: case 0x2b: case 0x2c: case 0x2d:
    case 0x2e: case 0x2f: case 0x30: case 0x31: case 0x32: case 0x33:
    case 0x34:
      break; // type keywords, no payload
    default:
      throw new Error(`unknown token 0x${t.toString(16)} @${(p - 2).toString(16)}`);
  }
}
/** Skip an object body whose `{` was already consumed (brace-count via tokens). */
function skipObjectBody() {
  let d = 1;
  while (d > 0 && p < end) {
    const t = readWord();
    if (t === 0x0a) d++;
    else if (t === 0x0b) { d--; if (d === 0) break; }
    else skipToken(t);
  }
}

const sets: { name: string; anims: { bone: string; keys: any[] }[] }[] = [];
let curSet: (typeof sets)[number] | null = null;
let curAnim: { bone: string; keys: any[] } | null = null;
let ticks = 0;

function parseKey() {
  const keyType = readInt();
  const numKeys = readInt();
  const info: any = { keyType, numKeys, times: [] as number[] };
  for (let k = 0; k < numKeys; k++) {
    const time = readInt();
    if (k < 4) info.times.push(time);
    const argCount = readInt();
    if (keyType === 0) { if (argCount !== 4) throw new Error("quat count " + argCount); readFloat(); readFloat(); readFloat(); readFloat(); }
    else if (keyType === 1 || keyType === 2) { if (argCount !== 3) throw new Error("vec count " + argCount); readFloat(); readFloat(); readFloat(); }
    else if (keyType === 3 || keyType === 4) { if (argCount !== 16) throw new Error("mat count " + argCount); for (let i = 0; i < 16; i++) readFloat(); }
    else throw new Error("unknown keyType " + keyType);
  }
  const close = readWord(); // }
  if (close !== 0x0b) throw new Error("AnimationKey expected }, got 0x" + close.toString(16));
  curAnim?.keys.push(info);
}

function parseAnimBody() {
  curAnim = { bone: "", keys: [] };
  curSet?.anims.push(curAnim);
  for (;;) {
    const t = readWord();
    if (t === 0x0b) break; // anim done
    if (t === 1) {
      const name = readName();
      if (name === "AnimationKey") {
        const b = readWord();
        if (b !== 0x0a) throw new Error("AnimationKey expected {");
        parseKey();
      } else if (name === "AnimationOptions") {
        if (readWord() !== 0x0a) throw new Error("AnimationOptions expected {");
        skipObjectBody();
      } else {
        if (peekWord() === 0x0a) { readWord(); skipObjectBody(); }
      }
    } else if (t === 0x0a) {
      // bone-name block { BoneName }
      const nt = readWord();
      if (nt !== 1) throw new Error("bone block expected NAME");
      curAnim.bone = readName();
      const cl = readWord();
      if (cl !== 0x0b) throw new Error("bone block expected }");
    } else {
      skipToken(t);
    }
  }
}

function parseSetBody() {
  for (;;) {
    const t = readWord();
    if (t === 0x0b) break; // set done
    if (t === 1) {
      const name = readName();
      if (name === "Animation") {
        const b = readWord();
        if (b !== 0x0a) throw new Error("Animation expected {");
        parseAnimBody();
      } else {
        if (peekWord() === 0x0a) { readWord(); skipObjectBody(); }
      }
    } else skipToken(t);
  }
}

let guard = 0;
while (p < end && guard++ < 10_000_000) {
  const t = readWord();
  if (t === 1) {
    const name = readName();
    if (name === "AnimTicksPerSecond") {
      if (readWord() !== 0x0a) throw new Error("ATPS expected {");
      ticks = readInt();
      if (readWord() !== 0x0b) throw new Error("ATPS expected }");
    } else if (name === "AnimationSet") {
      const nt = peekWord();
      const setName = nt === 1 ? (readWord(), readName()) : "";
      if (readWord() !== 0x0a) throw new Error("AnimationSet expected {");
      curSet = { name: setName, anims: [] };
      sets.push(curSet);
      parseSetBody();
      curSet = null;
    } else if (name === "template") {
      if (peekWord() === 0x0a) readWord(); // optional {
      const g = readWord();
      if (g !== 5) throw new Error("template expected GUID, got 0x" + g.toString(16));
      p += 16;
      if (peekWord() === 0x0b) readWord(); // optional }
    } else {
      if (peekWord() === 0x0a) { readWord(); skipObjectBody(); }
    }
  } else if (t === 0x1f) {
    const nt = readWord();
    if (nt !== 1) throw new Error("template expected NAME, got 0x" + nt.toString(16));
    readName(); // template name
    if (readWord() !== 0x0a) throw new Error("template expected {");
    const g = readWord();
    if (g !== 5) throw new Error("template expected GUID, got 0x" + g.toString(16));
    p += 16;
    // template member declarations until closing brace
    for (;;) {
      const tt = readWord();
      if (tt === 0x0b) break;
      skipToken(tt);
    }
  } else {
    skipToken(t);
  }
}

console.log("ticksPerSecond:", ticks, "| sets:", sets.length);
for (const s of sets) {
  console.log(` SET "${s.name}" anims=${s.anims.length}`);
  for (const a of s.anims) {
    const kt = a.keys.map((k: any) => `${k.keyType}x${k.numKeys}[t=${k.times.join(",")}]`);
    console.log(`   anim bone="${a.bone}" keys=${a.keys.length} :: ${kt.slice(0, 8).join(" | ")}`);
  }
}
