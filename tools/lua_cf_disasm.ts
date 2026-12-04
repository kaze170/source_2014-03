import { loadLuaJitChunk } from "../src/formats/luajit.ts";
import { readFileSync } from "fs";

const Op = {
  ISLT:0,ISGE:1,ISLE:2,ISGT:3,ISEQV:4,ISNEV:5,ISEQS:6,ISNES:7,ISEQN:8,ISNEN:9,ISEQP:10,ISNEP:11,
  ISTC:12,ISFC:13,IST:14,ISF:15,MOV:16,NOT:17,UNM:18,LEN:19,
  ADDVN:20,SUBVN:21,MULVN:22,DIVVN:23,MODVN:24,ADDNV:25,SUBNV:26,MULNV:27,DIVNV:28,MODNV:29,
  ADDVV:30,SUBVV:31,MULVV:32,DIVVV:33,MODVV:34,POW:35,CAT:36,
  KSTR:37,KCDATA:38,KSHORT:39,KNUM:40,KPRI:41,KNIL:42,UGET:43,USETV:44,USETS:45,USETN:46,USETP:47,UCLO:48,FNEW:49,
  TNEW:50,TDUP:51,GGET:52,GSET:53,TGETV:54,TGETS:55,TGETB:56,TSETV:57,TSETS:58,TSETB:59,TSETM:60,
  CALLM:61,CALL:62,CALLMT:63,CALLT:64,ITERC:65,ITERN:66,VARG:67,ISNEXT:68,
  RETM:69,RET:70,RET0:71,RET1:72,FORI:73,JFORI:74,FORL:75,IFORL:76,JFORL:77,ITERL:78,IITERL:79,JITERL:80,
  LOOP:81,ILOOP:82,JLOOP:83,JMP:84,
} as Record<string, number>;
const names: Record<number,string> = {};
for (const [k,v] of Object.entries(Op)) names[v]=k;

function findCF(p: any, path=""): any {
  const strs = (p.kgc||[]).filter((k:any)=>typeof k==="string");
  if (strs.includes("LiveActiveNPCNum") && strs.some((s:string)=>s.includes("inform_dungeonGate"))) return {p,path,strs};
  for (let i=0;i<(p.kgc?.length||0);i++) {
    const k=p.kgc[i];
    if (k&&k.bc) { const r=findCF(k, path+"/"+i); if (r) return r; }
  }
  return null;
}

const proto = loadLuaJitChunk(new Uint8Array(readFileSync("/tmp/gate.lua")));
const hit = findCF(proto);
if (!hit) { console.log("not found"); process.exit(1); }
const p = hit.p;
console.log("path", hit.path, "size", p.size, "params", p.numParams, "maxstack", p.maxstack, "framesize", p.framesize);
console.log("knum", p.knum);
console.log("kgc:");
(p.kgc||[]).forEach((k:any,i:number)=>{
  if (typeof k==="string") console.log(" ", i, JSON.stringify(k));
  else if (k&&k.bc) console.log(" ", i, "<proto>");
  else console.log(" ", i, k);
});
const kgcAt = (d:number) => p.kgc[p.kgc.length-1-d];
const bc = p.bc;
let pc = 0;
while (pc < bc.length) {
  const ins = bc[pc];
  const op = ins & 0xff;
  const a = (ins>>>8)&0xff;
  const c = (ins>>>16)&0xff;
  const b = (ins>>>24)&0xff;
  const d = ins>>>16;
  const name = names[op] ?? `OP${op}`;
  let arg = "";
  if (name==="KSTR") arg = JSON.stringify(kgcAt(d));
  else if (name==="KNUM") arg = String(p.knum[d]);
  else if (name==="KSHORT") arg = String((d<<16)>>16);
  else if (name==="KPRI") arg = ["null","false","true"][d];
  else if (name==="GGET") arg = JSON.stringify(kgcAt(d));
  else if (name==="TGETS") arg = `r${b}[${JSON.stringify(kgcAt(c))}]`;
  else if (name==="CALL"||name==="CALLM"||name==="CALLT") arg = `r${a} nargs=${b-1} wants=${c}`;
  else if (name.startsWith("IS")||name==="JMP"||name==="IST"||name==="ISF"||name==="ISTC"||name==="ISFC") arg = `a=${a} d=${d} (next=${pc+1+( (bc[pc+1]>>>16)-0x8000 )})`;
  else if (name==="MOV"||name==="NOT"||name==="UNM") arg = `r${a}<-r${d}`;
  else if (name==="FNEW") arg = `r${a}<-proto`;
  else if (name==="RET"||name==="RET0"||name==="RET1"||name==="RETM") arg = `a=${a} b=${b}`;
  else arg = `a=${a} b=${b} c=${c} d=${d}`;
  console.log(String(pc).padStart(4), name.padEnd(8), arg);
  pc++;
}
