// Verify: female chicken .X → ParsedKsmFile (bones, clips, decompose round-trip)
import { readFileSync } from "fs";
import { KomArchive } from "../src/formats/kom.ts";
import { parseXFile, parseXAnimationData } from "../src/formats/xfile.ts";
import { buildKsmFromXModel } from "../src/formats/ksm.ts";

const kom = new KomArchive(readFileSync("public/koms/els_ruben.kom"));
const raw = kom.extract("Motion_CHICKEN_ELTREE_FEMALE.x")!;
const x = parseXFile(raw);
const anim = parseXAnimationData(raw);
console.log("frames:", x.frames.length, "parts:", x.parts.length, "anim:", anim ? `tps=${anim.ticksPerSecond} sets=${anim.sets.length} [${anim.sets.map(s=>s.name).join(",")}] tracks=${anim.sets[0]?.tracks.length}` : null);
const ksm = buildKsmFromXModel(x, anim);
console.log("bones:", ksm.bones.length, "clips:", ksm.clipList.map(c=>`${c.name}(${c.durationSec.toFixed(2)}s,${c.tracks.size}trk)`).join(" | "));
console.log("sample bone:", ksm.bones[0]?.name, "children0:", ksm.bones[0]?.firstChildIndex, "bounds r=", ksm.boundingRadius.toFixed(1));

// Round-trip check: decompose + recompose must reproduce the original matrix key.
// Recompose mirrors ksm.ts composeSrtInto.
function recompose(s: any, q: any, t: any): number[] {
  const x2=q.x+q.x,y2=q.y+q.y,z2=q.z+q.z;
  const xx=q.x*x2,xy=q.x*y2,xz=q.x*z2,yy=q.y*y2,yz=q.y*z2,zz=q.z*z2;
  const wx=q.w*x2,wy=q.w*y2,wz=q.w*z2;
  return [
    s.x*(1-(yy+zz)), s.x*(xy-wz), s.x*(xz+wy), 0,
    s.y*(xy+wz), s.y*(1-(xx+zz)), s.y*(yz-wx), 0,
    s.z*(xz-wz+0)+s.z*(xz-wy), s.z*(yz+wx), s.z*(1-(xx+yy)), 0,
    t.x, t.y, t.z, 1,
  ];
}
// fix: use exact compose formula
function recompose2(s: any, q: any, t: any): number[] {
  const x2=q.x+q.x,y2=q.y+q.y,z2=q.z+q.z;
  const xx=q.x*x2,xy=q.x*y2,xz=q.x*z2,yy=q.y*y2,yz=q.y*z2,zz=q.z*z2;
  const wx=q.w*x2,wy=q.w*y2,wz=q.w*z2;
  return [
    s.x*(1-(yy+zz)), s.x*(xy-wz), s.x*(xz+wy), 0,
    s.y*(xy+wz), s.y*(1-(xx+zz)), s.y*(yz-wx), 0,
    s.z*(xz-wy), s.z*(yz+wx), s.z*(1-(xx+yy)), 0,
    t.x, t.y, t.z, 1,
  ];
}
const set = anim!.sets[0];
const track = set.tracks.find(t=>t.boneName==="chicken_mother02")!;
const key = track.keys[0];
// decompose (mirror of ksm.ts) — import via eval? just re-derive here for check:
const m = key.values;
const len=(a:number,b:number,c:number)=>Math.hypot(a,b,c);
let sx=len(m[0],m[1],m[2])||1, sy=len(m[4],m[5],m[6])||1, sz=len(m[8],m[9],m[10])||1;
const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8]);
if(det<0) sx=-sx;
const r00=m[0]/sx,r01=m[1]/sx,r02=m[2]/sx,r10=m[4]/sy,r11=m[5]/sy,r12=m[6]/sy,r20=m[8]/sz,r21=m[9]/sz,r22=m[10]/sz;
const tr=r00+r11+r22; let q:any;
if(tr>0){const w=Math.sqrt(1+tr)*0.5,w4=4*w;q={x:(r21-r12)/w4,y:(r02-r20)/w4,z:(r10-r01)/w4,w};}
else if(r00>r11&&r00>r22){const s=Math.sqrt(1+r00-r11-r22)*2;q={x:s*0.25,y:(r01+r10)/s,z:(r02+r20)/s,w:(r21-r12)/s};}
else if(r11>r22){const s=Math.sqrt(1+r11-r00-r22)*2;q={x:(r01+r10)/s,y:s*0.25,z:(r12+r21)/s,w:(r02-r20)/s};}
else{const s=Math.sqrt(1+r22-r00-r11)*2;q={x:(r02+r20)/s,y:(r12+r21)/s,z:s*0.25,w:(r10-r01)/s};}
const s={x:sx,y:sy,z:sz},t={x:m[12],y:m[13],z:m[14]};
const rt=recompose2(s,q,t);
let maxErr=0; for(let i=0;i<16;i++) maxErr=Math.max(maxErr,Math.abs(rt[i]-m[i]));
console.log("round-trip maxErr:", maxErr.toExponential(2), maxErr<1e-5?"OK":"FAIL");
console.log("bone track check:", ksm.clips.get("waitstart")?.tracks.size, "tracks bound of", set.tracks.length);
const bt = ksm.clips.get("waitstart")?.tracksByName.get("chicken_mother02");
console.log("chicken_mother02 keys:", bt?.rotations.length, "durTicks:", ksm.clips.get("waitstart")?.durationTicks);
