// KOG Binary Mesh & Skeletal Animation Formats:
// - 'KSM ' (KSMHeader + KSMFrame + KSMMeshContainer + KSMBone + KACHeader keyframed animations)
// - 'KME ' (KMEHeader static world meshes)
// - Unified SkeletonRig & Animation Pose Evaluator (SRT keyframe unpacking + slerp + crossfade)
// Empirically verified against KTDXDeviceXSkinMesh.cpp, KTDXDeviceXMesh.cpp, KTDXAnimationController.cpp.

import {
  BoneInfluenceDef,
  MeshSubset,
  ParsedMeshPart,
  ParsedXModel,
  XAnimFileData,
  insertWeight,
  normalizeWeights,
  parseXFile,
} from "./xfile.ts";
import { Quat, Vec3, lerp, quatSlerp } from "../core/math.ts";

const MAGIC_KSM = 0x204d534b; // 'KSM '
const MAGIC_KME = 0x20454d4b; // 'KME '
const MAGIC_KAC = 0x2043414b; // 'KAC '

const D3DFVF_XYZ = 0x002;
const D3DFVF_POSITION_MASK = 0x400e;
const D3DFVF_NORMAL = 0x010;
const D3DFVF_PSIZE = 0x020;
const D3DFVF_DIFFUSE = 0x040;
const D3DFVF_SPECULAR = 0x080;
const D3DFVF_TEXCOUNT_MASK = 0x0f00;
const D3DFVF_TEXCOUNT_SHIFT = 8;
const D3DXMESH_32BIT = 0x001;

export interface SkeletonBoneNode {
  index: number;
  name: string;
  bindLocal: Float32Array; // 16 floats
  siblingIndex: number;
  firstChildIndex: number;
  boundingRadius: number;
}

export interface KeyVec3 {
  time: number;
  value: Vec3;
}

export interface KeyQuat {
  time: number;
  value: Quat;
}

export interface BoneAnimTrack {
  frameIndex: number;
  frameName: string;
  scales: KeyVec3[];
  translations: KeyVec3[];
  rotations: KeyQuat[];
}

export interface SkeletalClip {
  name: string;
  ticksPerSecond: number;
  playbackType: number;
  durationTicks: number;
  durationSec: number;
  tracks: Map<number, BoneAnimTrack>;      // keyed by frameIndex in this KSM
  tracksByName: Map<string, BoneAnimTrack>; // keyed by bone name for cross-KSM motion merging!
}

export interface ParsedKsmFile {
  bones: SkeletonBoneNode[];
  boneIndexByName: Map<string, number>;
  parts: ParsedMeshPart[];
  clips: Map<string, SkeletalClip>;        // keyed by lowercase clip name
  clipList: SkeletalClip[];
  center: Vec3;
  boundingRadius: number;
}

function readKogString(buf: Uint8Array, dv: DataView, offset: number, td: TextDecoder): string {
  if (offset === 0 || offset + 4 > buf.byteLength) return "";
  const len = dv.getUint32(offset, true);
  if (len === 0 || offset + 4 + len > buf.byteLength) return "";
  return td.decode(buf.subarray(offset + 4, offset + 4 + len));
}

interface FvfLayout {
  stride: number;
  posOffset: number;
  normalOffset: number;
  diffuseOffset: number;
  uvOffset: number;
}

function getFvfLayout(fvf: number): FvfLayout {
  let off = 0;
  let posOffset = -1;
  const posType = fvf & D3DFVF_POSITION_MASK;
  if (posType === D3DFVF_XYZ) {
    posOffset = off;
    off += 12;
  } else if (posType >= 0x006 && posType <= 0x00e) {
    posOffset = off;
    const blendFloats = ((posType - 0x004) >> 1);
    off += 12 + blendFloats * 4;
  }
  let normalOffset = -1;
  if (fvf & D3DFVF_NORMAL) {
    normalOffset = off;
    off += 12;
  }
  if (fvf & D3DFVF_PSIZE) off += 4;
  let diffuseOffset = -1;
  if (fvf & D3DFVF_DIFFUSE) {
    diffuseOffset = off;
    off += 4;
  }
  if (fvf & D3DFVF_SPECULAR) off += 4;
  const texCount = (fvf & D3DFVF_TEXCOUNT_MASK) >> D3DFVF_TEXCOUNT_SHIFT;
  let uvOffset = -1;
  if (texCount >= 1) {
    uvOffset = off;
    off += texCount * 8;
  }
  return { stride: off, posOffset, normalOffset, diffuseOffset, uvOffset };
}

function readVerticesAndSubsets(
  buf: Uint8Array,
  dv: DataView,
  td: TextDecoder,
  fvf: number,
  options: number,
  numMaterials: number,
  offMaterials: number,
  numVertices: number,
  offVertices: number,
  numFaces: number,
  offIndices: number,
  offAttributes: number,
) {
  const layout = getFvfLayout(fvf);
  const positions = new Float32Array(numVertices * 3);
  const normals = new Float32Array(numVertices * 3);
  const uvs = new Float32Array(numVertices * 2);
  const colors = new Float32Array(numVertices * 4);
  colors.fill(1);

  for (let v = 0; v < numVertices; v++) {
    const base = offVertices + v * layout.stride;
    if (layout.posOffset >= 0) {
      positions[v * 3 + 0] = dv.getFloat32(base + layout.posOffset, true);
      positions[v * 3 + 1] = dv.getFloat32(base + layout.posOffset + 4, true);
      positions[v * 3 + 2] = dv.getFloat32(base + layout.posOffset + 8, true);
    }
    if (layout.normalOffset >= 0) {
      normals[v * 3 + 0] = dv.getFloat32(base + layout.normalOffset, true);
      normals[v * 3 + 1] = dv.getFloat32(base + layout.normalOffset + 4, true);
      normals[v * 3 + 2] = dv.getFloat32(base + layout.normalOffset + 8, true);
    } else {
      normals[v * 3 + 1] = 1;
    }
    if (layout.uvOffset >= 0) {
      uvs[v * 2 + 0] = dv.getFloat32(base + layout.uvOffset, true);
      uvs[v * 2 + 1] = dv.getFloat32(base + layout.uvOffset + 4, true);
    }
    if (layout.diffuseOffset >= 0) {
      // D3DCOLOR is B, G, R, A in little-endian memory
      const b = buf[base + layout.diffuseOffset] / 255;
      const g = buf[base + layout.diffuseOffset + 1] / 255;
      const r = buf[base + layout.diffuseOffset + 2] / 255;
      const a = buf[base + layout.diffuseOffset + 3] / 255;
      colors[v * 4 + 0] = r;
      colors[v * 4 + 1] = g;
      colors[v * 4 + 2] = b;
      colors[v * 4 + 3] = a;
    }
  }

  // Materials: D3DMATERIAL9 (68 bytes) + DWORD m_dwOffset_TextureFilename (4 bytes) = 72 bytes
  const mats: { diffuse: [number, number, number, number]; tex: string }[] = [];
  for (let m = 0; m < numMaterials; m++) {
    const mb = offMaterials + m * 72;
    const dr = dv.getFloat32(mb + 0, true);
    const dg = dv.getFloat32(mb + 4, true);
    const db = dv.getFloat32(mb + 8, true);
    const da = dv.getFloat32(mb + 12, true);
    const offTex = dv.getUint32(mb + 68, true);
    const rawTex = readKogString(buf, dv, offTex, td);
    const cleanTex = rawTex.split(/[\\/]/).pop() ?? "";
    mats.push({
      diffuse: [dr || 1, dg || 1, db || 1, da || 1],
      tex: cleanTex,
    });
  }
  if (mats.length === 0) mats.push({ diffuse: [1, 1, 1, 1], tex: "" });

  const is32 = (options & D3DXMESH_32BIT) !== 0;
  const byMat = new Map<number, [number, number, number][]>();
  for (let f = 0; f < numFaces; f++) {
    const i0 = is32 ? dv.getUint32(offIndices + f * 12, true) : dv.getUint16(offIndices + f * 6, true);
    const i1 = is32 ? dv.getUint32(offIndices + f * 12 + 4, true) : dv.getUint16(offIndices + f * 6 + 2, true);
    const i2 = is32 ? dv.getUint32(offIndices + f * 12 + 8, true) : dv.getUint16(offIndices + f * 6 + 4, true);
    const attr = offAttributes ? dv.getUint32(offAttributes + f * 4, true) : 0;
    const mi = Math.min(mats.length - 1, attr);
    let list = byMat.get(mi);
    if (!list) { list = []; byMat.set(mi, list); }
    list.push([i0, i1, i2]);
  }

  const indices = new Uint32Array(numFaces * 3);
  const subsets: MeshSubset[] = [];
  let wp = 0;
  for (const [mi, tris] of Array.from(byMat.entries()).sort((a, b) => a[0] - b[0])) {
    const start = wp;
    for (const [i0, i1, i2] of tris) {
      indices[wp++] = i0;
      indices[wp++] = i1;
      indices[wp++] = i2;
    }
    subsets.push({
      materialIndex: mi,
      textureName: mats[mi].tex,
      diffuse: mats[mi].diffuse,
      indexStart: start,
      indexCount: wp - start,
    });
  }

  return { positions, normals, uvs, colors, indices, subsets };
}

export function parseKmeMesh(buf: Uint8Array): ParsedXModel {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const td = new TextDecoder("latin1");
  const magic = dv.getUint32(0, true);
  if (magic !== MAGIC_KME) throw new Error("Invalid KME magic");
  const fvf = dv.getUint32(8, true);
  const options = dv.getUint32(12, true);
  const numMaterials = dv.getUint32(16, true);
  const offMaterials = dv.getUint32(20, true);
  const numVertices = dv.getUint32(24, true);
  const offVertices = dv.getUint32(28, true);
  const numFaces = dv.getUint32(32, true);
  const offIndices = dv.getUint32(36, true);
  const offAttributes = dv.getUint32(40, true);

  const { positions, normals, uvs, colors, indices, subsets } = readVerticesAndSubsets(
    buf, dv, td, fvf, options, numMaterials, offMaterials, numVertices, offVertices, numFaces, offIndices, offAttributes,
  );
  const ident = new Float32Array(16);
  ident[0] = ident[5] = ident[10] = ident[15] = 1;

  return {
    frames: [],
    parts: [{
      name: "KMEMesh",
      frameName: "",
      frameTransform: ident,
      numVertices,
      positions,
      normals,
      uvs,
      colors,
      joints: null,
      weights: null,
      indices,
      subsets,
      bones: [],
    }],
  };
}

export function parseKsm(buf: Uint8Array): ParsedKsmFile {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const td = new TextDecoder("latin1");
  const magic = dv.getUint32(0, true);
  if (magic !== MAGIC_KSM) throw new Error("Invalid KSM magic");
  const _ver = dv.getUint32(4, true);
  const offAC = dv.getUint32(8, true);
  const center: Vec3 = {
    x: dv.getFloat32(12, true),
    y: dv.getFloat32(16, true),
    z: dv.getFloat32(20, true),
  };
  const boundingRadius = dv.getFloat32(24, true);
  const numFrames = dv.getUint32(28, true);

  const bones: SkeletonBoneNode[] = [];
  const boneIndexByName = new Map<string, number>();
  const frameMeshOffsets: number[] = [];

  let pos = 32;
  for (let i = 0; i < numFrames; i++) {
    const offName = dv.getUint32(pos, true);
    const name = readKogString(buf, dv, offName, td);
    const bindLocal = new Float32Array(16);
    for (let m = 0; m < 16; m++) bindLocal[m] = dv.getFloat32(pos + 4 + m * 4, true);
    const brad = dv.getFloat32(pos + 68, true);
    const offMC = dv.getUint32(pos + 72, true);
    const sib = dv.getInt32(pos + 76, true);
    const child = dv.getInt32(pos + 80, true);

    bones.push({ index: i, name, bindLocal, siblingIndex: sib, firstChildIndex: child, boundingRadius: brad });
    if (name) boneIndexByName.set(name.toLowerCase(), i);
    frameMeshOffsets.push(offMC);
    pos += 84;
  }

  // Compute bind-pose world matrices so any unskinned (numBones==0) visible submesh can be placed properly
  const bindWorld: Float32Array[] = new Array(numFrames);
  const mulDx = (a: Float32Array, b: Float32Array): Float32Array => {
    const o = new Float32Array(16);
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 4; c++)
        o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c];
    return o;
  };
  const ident = new Float32Array(16);
  ident[0] = ident[5] = ident[10] = ident[15] = 1;
  const walkBind = (idx: number, parentW: Float32Array) => {
    if (idx < 0 || idx >= numFrames) return;
    const b = bones[idx];
    bindWorld[idx] = mulDx(b.bindLocal, parentW);
    walkBind(b.firstChildIndex, bindWorld[idx]);
    walkBind(b.siblingIndex, parentW);
  };
  if (numFrames > 0) walkBind(0, ident);

  // Parse embedded KSMMeshContainers (monsters, NPCs, Eve/Raven base parts, etc.)
  const parts: ParsedMeshPart[] = [];
  for (let fi = 0; fi < numFrames; fi++) {
    const offMC = frameMeshOffsets[fi];
    if (offMC === 0) continue;
    const fname = bones[fi].name;
    if (fname.startsWith("COLLISION_") || fname.startsWith("ATTACK_")) continue;

    const mcOffName = dv.getUint32(offMC + 0, true);
    const mcName = readKogString(buf, dv, mcOffName, td);
    const mcFvf = dv.getUint32(offMC + 4, true);
    const mcOpt = dv.getUint32(offMC + 8, true);
    const mcNumMat = dv.getUint32(offMC + 12, true);
    const mcOffMat = dv.getUint32(offMC + 16, true);
    const mcNumVert = dv.getUint32(offMC + 20, true);
    const mcOffVert = dv.getUint32(offMC + 24, true);
    const mcNumFace = dv.getUint32(offMC + 28, true);
    const mcOffIdx = dv.getUint32(offMC + 32, true);
    const mcOffAttr = dv.getUint32(offMC + 36, true);
    const mcNumBones = dv.getUint32(offMC + 40, true);
    const mcOffBones = dv.getUint32(offMC + 44, true);

    const { positions, normals, uvs, colors, indices, subsets } = readVerticesAndSubsets(
      buf, dv, td, mcFvf, mcOpt, mcNumMat, mcOffMat, mcNumVert, mcOffVert, mcNumFace, mcOffIdx, mcOffAttr,
    );

    // Skip invisible collision dummy cubes (0 bones, 24 verts / 12 faces, no texture)
    const hasAnyTex = subsets.some((s) => s.textureName.length > 0);
    if (mcNumBones === 0 && !hasAnyTex) continue;

    let joints: Uint16Array | null = null;
    let weights: Float32Array | null = null;
    const partBones: BoneInfluenceDef[] = [];

    if (mcNumBones > 0 && mcOffBones > 0) {
      joints = new Uint16Array(mcNumVert * 4);
      weights = new Float32Array(mcNumVert * 4);
      const counts = new Uint8Array(mcNumVert);
      // KSMBone = 64B offsetMatrix + 4B boneFrameIndex + 4B numInfluences + 4B offInfluences = 76 bytes
      for (let bi = 0; bi < mcNumBones; bi++) {
        const bb = mcOffBones + bi * 76;
        const offsetMatrix = new Float32Array(16);
        for (let m = 0; m < 16; m++) offsetMatrix[m] = dv.getFloat32(bb + m * 4, true);
        const boneFrameIdx = dv.getInt32(bb + 64, true);
        const numInf = dv.getUint32(bb + 68, true);
        const offInf = dv.getUint32(bb + 72, true);
        const boneName = bones[boneFrameIdx]?.name ?? "";
        partBones.push({ boneName, boneFrameIndex: boneFrameIdx, offsetMatrix });

        if (numInf > 0 && offInf > 0) {
          const fltStart = offInf + numInf * 4;
          for (let k = 0; k < numInf; k++) {
            const vi = dv.getUint32(offInf + k * 4, true);
            const w = dv.getFloat32(fltStart + k * 4, true);
            if (vi < mcNumVert && w > 0.0001) {
              insertWeight(vi, bi, w, joints, weights, counts);
            }
          }
        }
      }
      normalizeWeights(mcNumVert, joints, weights, counts);
    } else {
      // Rigid mesh attached directly to frame `fi`: skin 100% to frame `fi` with identity offset!
      joints = new Uint16Array(mcNumVert * 4);
      weights = new Float32Array(mcNumVert * 4);
      for (let v = 0; v < mcNumVert; v++) {
        joints[v * 4] = 0;
        weights[v * 4] = 1;
      }
      partBones.push({ boneName: fname, boneFrameIndex: fi, offsetMatrix: ident });
    }

    parts.push({
      name: mcName || fname,
      frameName: fname,
      frameTransform: bindWorld[fi] ?? ident,
      numVertices: mcNumVert,
      positions,
      normals,
      uvs,
      colors,
      joints,
      weights,
      indices,
      subsets,
      bones: partBones,
    });
  }

  // Parse KAC AnimationController at offAC
  const clips = new Map<string, SkeletalClip>();
  const clipList: SkeletalClip[] = [];

  if (offAC > 0 && offAC + 12 <= buf.byteLength) {
    const acBuf = buf.subarray(offAC);
    const acDv = new DataView(acBuf.buffer, acBuf.byteOffset, acBuf.byteLength);
    const acMagic = acDv.getUint32(0, true);
    if (acMagic === MAGIC_KAC) {
      const numSets = acDv.getUint32(8, true);
      for (let s = 0; s < numSets; s++) {
        const setOff = acDv.getUint32(12 + s * 4, true);
        const offSetName = acDv.getUint32(setOff + 0, true);
        const setType = acDv.getUint32(setOff + 4, true);
        const ticksPerSec = acDv.getFloat64(setOff + 8, true) || 4800;
        const playbackType = acDv.getUint32(setOff + 16, true);
        const clipName = readKogString(acBuf, acDv, offSetName, td);

        if (setType === 0) { // EAC_KEYFRAMED
          const numAnims = acDv.getUint32(setOff + 20, true);
          let animCursor = setOff + 24 + numAnims * 4;
          const tracks = new Map<number, BoneAnimTrack>();
          const tracksByName = new Map<string, BoneAnimTrack>();
          let maxTime = 0;

          for (let a = 0; a < numAnims; a++) {
            const animSize = acDv.getUint32(setOff + 24 + a * 4, true);
            const frameIndex = acDv.getInt32(animCursor + 0, true);
            const numKeys = acDv.getUint32(animCursor + 4, true);
            const keysOff = animCursor + 8;
            const floatOff = keysOff + numKeys * 5;

            const scales: KeyVec3[] = [];
            const translations: KeyVec3[] = [];
            const rotations: KeyQuat[] = [];

            let sx = 1, sy = 1, sz = 1;
            let tx = 0, ty = 0, tz = 0;
            let qx = 0, qy = 0, qz = 0, qw = 1;
            let fIdx = 0;

            for (let k = 0; k < numKeys; k++) {
              const kTime = acDv.getFloat32(keysOff + k * 5, true);
              const byType = acBuf[keysOff + k * 5 + 4];
              if (kTime > maxTime) maxTime = kTime;

              if (byType & 1) sx = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              if (byType & 2) sy = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              if (byType & 4) sz = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              if (byType & 8) tx = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              if (byType & 16) ty = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              if (byType & 32) tz = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              if (byType & 64) {
                qx = acDv.getFloat32(floatOff + fIdx++ * 4, true);
                qy = acDv.getFloat32(floatOff + fIdx++ * 4, true);
                qz = acDv.getFloat32(floatOff + fIdx++ * 4, true);
                qw = acDv.getFloat32(floatOff + fIdx++ * 4, true);
              }
              const noKey = (byType & 128) !== 0;
              if (!noKey || (byType & 7) !== 0) {
                scales.push({ time: kTime, value: { x: sx, y: sy, z: sz } });
              }
              if (!noKey || (byType & 56) !== 0) {
                translations.push({ time: kTime, value: { x: tx, y: ty, z: tz } });
              }
              if (!noKey || (byType & 64) !== 0) {
                rotations.push({ time: kTime, value: { x: qx, y: qy, z: qz, w: qw } });
              }
            }

            const fname = bones[frameIndex]?.name ?? "";
            const track: BoneAnimTrack = { frameIndex, frameName: fname, scales, translations, rotations };
            tracks.set(frameIndex, track);
            if (fname) tracksByName.set(fname.toLowerCase(), track);
            animCursor += animSize;
          }

          const clip: SkeletalClip = {
            name: clipName,
            ticksPerSecond: ticksPerSec,
            playbackType,
            durationTicks: maxTime,
            durationSec: maxTime / ticksPerSec,
            tracks,
            tracksByName,
          };
          clips.set(clipName.toLowerCase(), clip);
          clipList.push(clip);
        }
      }
    }
  }

  return { bones, boneIndexByName, parts, clips, clipList, center, boundingRadius };
}

// Unified loader for any static or skinned mesh file (.X or .Y)
export function parseAnyMesh(buf: Uint8Array): ParsedXModel {
  if (buf.byteLength >= 4) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const magic = dv.getUint32(0, true);
    if (magic === MAGIC_KME) return parseKmeMesh(buf);
    if (magic === MAGIC_KSM) {
      const ksm = parseKsm(buf);
      // Derive frame parents from the firstChild/sibling hierarchy and chain bind worlds.
      const n = ksm.bones.length;
      const parents = new Array<number>(n).fill(-1);
      for (let i = 0; i < n; i++) {
        let c = ksm.bones[i].firstChildIndex;
        while (c >= 0 && c < n) {
          parents[c] = i;
          c = ksm.bones[c].siblingIndex;
        }
      }
      const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const frames = ksm.bones.map((b, i) => ({
        name: b.name,
        parentIndex: parents[i],
        localMatrix: new Float32Array(b.bindLocal),
        worldMatrix: new Float32Array(ident),
      }));
      const done = new Array<boolean>(n).fill(false);
      const worldOf = (i: number): Float32Array => {
        if (done[i]) return frames[i].worldMatrix;
        const p = frames[i].parentIndex;
        const base = p >= 0 ? worldOf(p) : ident;
        mulDxInto(frames[i].worldMatrix, frames[i].localMatrix, base);
        done[i] = true;
        return frames[i].worldMatrix;
      };
      for (let i = 0; i < n; i++) worldOf(i);
      return { parts: ksm.parts, frames };
    }
  }
  return parseXFile(buf);
}

// ---- Fast Runtime Skeletal Animation Evaluator ----

function sampleVec3(keys: KeyVec3[], tick: number): Vec3 {
  const n = keys.length;
  if (n === 0) return { x: 0, y: 0, z: 0 };
  if (n === 1 || tick <= keys[0].time) return keys[0].value;
  if (tick >= keys[n - 1].time) return keys[n - 1].value;
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= tick) lo = mid;
    else hi = mid;
  }
  const k0 = keys[lo], k1 = keys[hi];
  const span = k1.time - k0.time;
  const t = span > 0 ? (tick - k0.time) / span : 0;
  return {
    x: lerp(k0.value.x, k1.value.x, t),
    y: lerp(k0.value.y, k1.value.y, t),
    z: lerp(k0.value.z, k1.value.z, t),
  };
}

function sampleQuat(keys: KeyQuat[], tick: number): Quat {
  const n = keys.length;
  if (n === 0) return { x: 0, y: 0, z: 0, w: 1 };
  if (n === 1 || tick <= keys[0].time) return keys[0].value;
  if (tick >= keys[n - 1].time) return keys[n - 1].value;
  let lo = 0, hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= tick) lo = mid;
    else hi = mid;
  }
  const k0 = keys[lo], k1 = keys[hi];
  const span = k1.time - k0.time;
  const t = span > 0 ? (tick - k0.time) / span : 0;
  return quatSlerp(k0.value, k1.value, t);
}

function composeSrtInto(out: Float32Array, s: Vec3, q: Quat, t: Vec3) {
  // ID3DXKeyframedAnimationSet::RegisterAnimationSRTKeys stores X-file conjugate quaternions:
  // verified to 7 decimal places against KSM bindLocal matrices on Bip01 / Pelvis / Spine / Neck / Thigh!
  const x2 = q.x + q.x, y2 = q.y + q.y, z2 = q.z + q.z;
  const xx = q.x * x2, xy = q.x * y2, xz = q.x * z2;
  const yy = q.y * y2, yz = q.y * z2, zz = q.z * z2;
  const wx = q.w * x2, wy = q.w * y2, wz = q.w * z2;

  out[0] = s.x * (1 - (yy + zz));
  out[1] = s.x * (xy - wz);
  out[2] = s.x * (xz + wy);
  out[3] = 0;

  out[4] = s.y * (xy + wz);
  out[5] = s.y * (1 - (xx + zz));
  out[6] = s.y * (yz - wx);
  out[7] = 0;

  out[8] = s.z * (xz - wy);
  out[9] = s.z * (yz + wx);
  out[10] = s.z * (1 - (xx + yy));
  out[11] = 0;

  out[12] = t.x;
  out[13] = t.y;
  out[14] = t.z;
  out[15] = 1;
}

export function mulDxInto(out: Float32Array, local: Float32Array, parent: Float32Array) {
  for (let r = 0; r < 4; r++) {
    const a0 = local[r * 4], a1 = local[r * 4 + 1], a2 = local[r * 4 + 2], a3 = local[r * 4 + 3];
    out[r * 4 + 0] = a0 * parent[0] + a1 * parent[4] + a2 * parent[8] + a3 * parent[12];
    out[r * 4 + 1] = a0 * parent[1] + a1 * parent[5] + a2 * parent[9] + a3 * parent[13];
    out[r * 4 + 2] = a0 * parent[2] + a1 * parent[6] + a2 * parent[10] + a3 * parent[14];
    out[r * 4 + 3] = a0 * parent[3] + a1 * parent[7] + a2 * parent[11] + a3 * parent[15];
  }
}

const IDENT16 = (): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// ---- Equipment attachment (weapon meshes) ----
// Static bind-pose equivalent of X2GUNPC's weapon path:
//   world = itemScale × itemRot × itemOffset × attachBone.combineMatrix
//   palette_i = offsetMatrix_i × worldBind_i × world
// C++ refs: X2GameUnit.cpp:9150 (NPC weapon SetDXMatrix), X2Eqip.cpp:1150 (m_pUnitMatrix).

export interface EquipBinding {
  /** Bind-world matrix per skeleton bone/frame of the weapon file (row-major 16). */
  worldBind: Float32Array[];
  /**
   * Per-mesh-part palette bases, each max(1, part.bones.length) × 16:
   * entry j = offsetMatrix_j × worldBind[bone_j]. Runtime palette_j = entry_j × worldMat.
   */
  pre: Float32Array[];
  /** Runtime combine = attachWorld × actorBoneWorld — updated each frame. */
  worldMat: Float32Array;
  /** Slash-trace parent bone index in the weapon skeleton (-1 when absent). */
  traceParent: number;
  /** traceStart/End bind worlds (× worldMat at runtime gives model-space segment). */
  traceStart0: Float32Array | null;
  traceEnd0: Float32Array | null;
}

export interface EquipBindOpts {
  traceParentName?: string;
  traceStartName?: string;
  traceEndName?: string;
}

/**
 * Build static bind-pose equipment bindings for a weapon/accessory mesh.
 * `ksm` (parsed 'KSM ' file) is preferred for the skeleton; otherwise `model.frames`
 * (parsed .X frames with parentIndex) provide hierarchy and bind worlds.
 */
export function bindEquipmentParts(
  model: ParsedXModel,
  ksm: ParsedKsmFile | null,
  opts: EquipBindOpts = {},
): EquipBinding | null {
  const worldBind: Float32Array[] = [];
  const localOf: Float32Array[] = [];
  const frameIndexOf = (name: string): number => {
    const lc = name.toLowerCase();
    if (ksm) return ksm.boneIndexByName.get(lc) ?? -1;
    return model.frames.findIndex((f) => f.name.toLowerCase() === lc);
  };

  if (ksm) {
    // Bind worlds from the KSM skeleton (firstChild/sibling hierarchy).
    const pose = new SkeletonPose(ksm);
    for (let i = 0; i < ksm.bones.length; i++) {
      worldBind.push(new Float32Array(pose.worldMats[i]));
      localOf.push(new Float32Array(ksm.bones[i].bindLocal));
    }
  } else if (model.frames.length > 0) {
    for (const fr of model.frames) {
      const local = fr.localMatrix ? new Float32Array(fr.localMatrix) : IDENT16();
      localOf.push(local);
      worldBind.push(fr.worldMatrix ? new Float32Array(fr.worldMatrix) : local);
    }
  } else {
    return null;
  }

  const pre: Float32Array[] = model.parts.map((part) => {
    const n = Math.max(1, part.bones.length);
    const out = new Float32Array(n * 16);
    if (part.bones.length > 0) {
      // Skinned part: entry j = offsetMatrix_j × worldBind[bone_j].
      for (let j = 0; j < part.bones.length; j++) {
        const b = part.bones[j];
        const dst = out.subarray(j * 16, j * 16 + 16);
        let boneIdx = b.boneFrameIndex >= 0 ? b.boneFrameIndex : -1;
        if (boneIdx < 0 && b.boneName) boneIdx = frameIndexOf(b.boneName);
        if (boneIdx >= 0 && boneIdx < worldBind.length) {
          if (b.offsetMatrix) mulDxInto(dst, b.offsetMatrix, worldBind[boneIdx]);
          else dst.set(worldBind[boneIdx]);
        } else {
          dst.set(IDENT16());
        }
      }
      return out;
    }
    // Rigid part with no influences (KSM rigid / .X frameChain): single entry.
    const dst = out.subarray(0, 16);
    if (part.frameChain && part.frameChain.length > 0) {
      // Match deepest frameChain entry onto the skeleton (SkeletonPose.bindMeshPart).
      for (let i = part.frameChain.length - 1; i >= 0; i--) {
        const bIdx = frameIndexOf(part.frameChain[i].name);
        if (bIdx >= 0) {
          const offset = IDENT16();
          const tmp = IDENT16();
          for (let j = part.frameChain.length - 1; j > i; j--) {
            tmp.set(offset);
            mulDxInto(offset, part.frameChain[j].localMatrix ?? IDENT16(), tmp);
          }
          mulDxInto(dst, offset, worldBind[bIdx]);
          return out;
        }
      }
      const outer = frameIndexOf(part.frameChain[0].name);
      if (outer >= 0) {
        dst.set(worldBind[outer]);
        return out;
      }
    }
    const fi = part.frameName ? frameIndexOf(part.frameName) : -1;
    dst.set(fi >= 0 ? worldBind[fi] : IDENT16());
    return out;
  });

  let traceStart0: Float32Array | null = null;
  let traceEnd0: Float32Array | null = null;
  if (opts.traceStartName && opts.traceEndName) {
    const sIdx = frameIndexOf(opts.traceStartName);
    const eIdx = frameIndexOf(opts.traceEndName);
    if (sIdx >= 0 && eIdx >= 0) {
      // Bind world of the trace bones: row3 = bind position; runtime seg = these × worldMat.
      traceStart0 = new Float32Array(worldBind[sIdx]);
      traceEnd0 = new Float32Array(worldBind[eIdx]);
    }
  }

  return {
    worldBind,
    pre,
    worldMat: IDENT16(),
    traceParent: -1,
    traceStart0,
    traceEnd0,
  };
}

export class SkeletonPose {
  readonly ksm: ParsedKsmFile;
  readonly localMats: Float32Array[];
  readonly worldMats: Float32Array[];
  private rootIdentity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  constructor(ksm: ParsedKsmFile) {
    this.ksm = ksm;
    this.localMats = ksm.bones.map((b) => new Float32Array(b.bindLocal));
    this.worldMats = ksm.bones.map(() => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    this.updateHierarchy();
  }

  // Merge clips from additional motion KSMs (e.g. Motion_Elsword_Lobby.x + Motion_Elsword_Common.x into Motion_Elsword_SwordMan.x)
  mergeClipsFrom(other: ParsedKsmFile) {
    for (const clip of other.clipList) {
      const key = clip.name.toLowerCase();
      if (this.ksm.clips.has(key)) continue;
      // Remap track frameIndices by bone name onto this.ksm!
      const remappedTracks = new Map<number, BoneAnimTrack>();
      for (const [bname, tr] of clip.tracksByName.entries()) {
        const targetIdx = this.ksm.boneIndexByName.get(bname);
        if (targetIdx !== undefined) {
          remappedTracks.set(targetIdx, { ...tr, frameIndex: targetIdx });
        }
      }
      const mapped: SkeletalClip = { ...clip, tracks: remappedTracks };
      this.ksm.clips.set(key, mapped);
      this.ksm.clipList.push(mapped);
    }
  }

  evaluate(
    clipA: SkeletalClip | undefined,
    timeSecA: number,
    loopA: boolean,
    clipB?: SkeletalClip,
    timeSecB = 0,
    loopB = true,
    blendFactor = 0,
    lockRootXZ = true,
  ) {
    const bones = this.ksm.bones;
    const tickA = clipA
      ? (loopA && clipA.durationTicks > 0
        ? (timeSecA * clipA.ticksPerSecond) % clipA.durationTicks
        : Math.min(clipA.durationTicks, Math.max(0, timeSecA * clipA.ticksPerSecond)))
      : 0;
    const tickB = clipB
      ? (loopB && clipB.durationTicks > 0
        ? (timeSecB * clipB.ticksPerSecond) % clipB.durationTicks
        : Math.min(clipB.durationTicks, Math.max(0, timeSecB * clipB.ticksPerSecond)))
      : 0;

    for (let i = 0; i < bones.length; i++) {
      const trA = clipA?.tracks.get(i);
      const trB = blendFactor > 0.001 ? clipB?.tracks.get(i) : undefined;

      if (!trA && !trB) {
        this.localMats[i].set(bones[i].bindLocal);
        continue;
      }

      let s: Vec3 = { x: 1, y: 1, z: 1 };
      let q: Quat = { x: 0, y: 0, z: 0, w: 1 };
      let t: Vec3 = { x: 0, y: 0, z: 0 };

      if (trA) {
        if (trA.scales.length > 0) s = sampleVec3(trA.scales, tickA);
        if (trA.rotations.length > 0) q = sampleQuat(trA.rotations, tickA);
        if (trA.translations.length > 0) t = sampleVec3(trA.translations, tickA);
      }

      if (trB && blendFactor > 0.001) {
        const sB = trB.scales.length > 0 ? sampleVec3(trB.scales, tickB) : { x: 1, y: 1, z: 1 };
        const qB = trB.rotations.length > 0 ? sampleQuat(trB.rotations, tickB) : { x: 0, y: 0, z: 0, w: 1 };
        const tB = trB.translations.length > 0 ? sampleVec3(trB.translations, tickB) : { x: 0, y: 0, z: 0 };
        s = { x: lerp(s.x, sB.x, blendFactor), y: lerp(s.y, sB.y, blendFactor), z: lerp(s.z, sB.z, blendFactor) };
        q = quatSlerp(q, qB, blendFactor);
        t = { x: lerp(t.x, tB.x, blendFactor), y: lerp(t.y, tB.y, blendFactor), z: lerp(t.z, tB.z, blendFactor) };
      }

      // Lock horizontal root drift on Bip01 / Bip01_Footsteps so gameplay LineMap physics owns X/Z position cleanly!
      if (lockRootXZ) {
        const bname = bones[i].name;
        if (bname === "Bip01" || bname === "Bip01_Footsteps") {
          const t0 = trA?.translations[0]?.value;
          if (t0) {
            t = { x: t0.x, y: t.y, z: t0.z };
          }
        }
      }

      composeSrtInto(this.localMats[i], s, q, t);
    }

    this.updateHierarchy();
  }

  private updateHierarchy() {
    const bones = this.ksm.bones;
    const walk = (idx: number, parentWorld: Float32Array) => {
      if (idx < 0 || idx >= bones.length) return;
      mulDxInto(this.worldMats[idx], this.localMats[idx], parentWorld);
      walk(bones[idx].firstChildIndex, this.worldMats[idx]);
      walk(bones[idx].siblingIndex, parentWorld);
    };
    if (bones.length > 0) walk(0, this.rootIdentity);
  }

  getBoneWorldPosition(boneName: string): Vec3 | null {
    const idx = this.ksm.boneIndexByName.get(boneName.toLowerCase());
    if (idx === undefined) return null;
    const m = this.worldMats[idx];
    return { x: m[12], y: m[13], z: m[14] };
  }

  // Bind a ParsedMeshPart's bone names onto this skeleton's bone indices
  // Also handles rigid weapon/accessory parts (bones.length === 0) attached under Dummy1_Rhand / Bip01_Head!
  bindMeshPart(part: ParsedMeshPart) {
    if (part.bones.length === 0 && part.frameChain && part.frameChain.length > 0) {
      for (let i = part.frameChain.length - 1; i >= 0; i--) {
        const bIdx = this.ksm.boneIndexByName.get(part.frameChain[i].name.toLowerCase());
        if (bIdx !== undefined) {
          // Restore unbaked local positions/normals and compute relative offsetMatrix strictly below matched bone
          if (part.rawPositions) part.positions.set(part.rawPositions);
          if (part.rawNormals) part.normals.set(part.rawNormals);
          const offsetMat = new Float32Array(this.rootIdentity);
          const tmp = new Float32Array(16);
          for (let j = part.frameChain.length - 1; j > i; j--) {
            tmp.set(offsetMat);
            mulDxInto(offsetMat, tmp, part.frameChain[j].localMatrix);
          }
          part.joints = new Uint16Array(part.numVertices * 4);
          part.weights = new Float32Array(part.numVertices * 4);
          for (let v = 0; v < part.numVertices; v++) {
            part.joints[v * 4] = 0;
            part.weights[v * 4] = 1;
          }
          part.bones.push({
            boneName: part.frameChain[i].name,
            boneFrameIndex: bIdx,
            offsetMatrix: offsetMat,
          });
          return;
        }
      }
    }
    for (const b of part.bones) {
      if (b.boneFrameIndex < 0 && b.boneName) {
        const idx = this.ksm.boneIndexByName.get(b.boneName.toLowerCase());
        b.boneFrameIndex = idx !== undefined ? idx : 0;
      }
    }
  }

  // Fill a flat Float32Array(maxBones * 16) skinning palette for a bound ParsedMeshPart
  fillSkinPalette(part: ParsedMeshPart, outPalette: Float32Array) {
    for (let i = 0; i < part.bones.length; i++) {
      const b = part.bones[i];
      const fi = b.boneFrameIndex >= 0 ? b.boneFrameIndex : 0;
      const world = this.worldMats[fi] ?? this.rootIdentity;
      const sub = outPalette.subarray(i * 16, (i + 1) * 16);
      mulDxInto(sub, b.offsetMatrix, world);
    }
  }
}

// ---- Build a ParsedKsmFile from a parsed .X model + its animation sets ----
// (Motion_CHICKEN_ELTREE_FEMALE.x is a binary .X with mesh+anim; every other roster
// motion is KSM. This gives assets.getKsm a fallback so SkinnedActor3D never throws.)

function decomposeXMatrix(m: ArrayLike<number>): { s: Vec3; q: Quat; t: Vec3 } {
  // Matches composeSrtInto: linear part A = diag(s)·R (rows scaled), translation at m[12..14].
  let sx = Math.hypot(m[0], m[1], m[2]);
  let sy = Math.hypot(m[4], m[5], m[6]);
  let sz = Math.hypot(m[8], m[9], m[10]);
  if (sx < 1e-8) sx = 1;
  if (sy < 1e-8) sy = 1;
  if (sz < 1e-8) sz = 1;
  const det =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8]);
  if (det < 0) sx = -sx; // mirrored matrix → negative scale on X
  const r00 = m[0] / sx, r01 = m[1] / sx, r02 = m[2] / sx;
  const r10 = m[4] / sy, r11 = m[5] / sy, r12 = m[6] / sy;
  const r20 = m[8] / sz, r21 = m[9] / sz, r22 = m[10] / sz;
  const tr = r00 + r11 + r22;
  let q: Quat;
  if (tr > 0) {
    const w = Math.sqrt(1 + tr) * 0.5;
    const w4 = 4 * w;
    q = { x: (r21 - r12) / w4, y: (r02 - r20) / w4, z: (r10 - r01) / w4, w };
  } else if (r00 > r11 && r00 > r22) {
    const s = Math.sqrt(1 + r00 - r11 - r22) * 2;
    q = { x: s * 0.25, y: (r01 + r10) / s, z: (r02 + r20) / s, w: (r21 - r12) / s };
  } else if (r11 > r22) {
    const s = Math.sqrt(1 + r11 - r00 - r22) * 2;
    q = { x: (r01 + r10) / s, y: s * 0.25, z: (r12 + r21) / s, w: (r02 - r20) / s };
  } else {
    const s = Math.sqrt(1 + r22 - r00 - r11) * 2;
    q = { x: (r02 + r20) / s, y: (r12 + r21) / s, z: s * 0.25, w: (r10 - r01) / s };
  }
  return { s: { x: sx, y: sy, z: sz }, q, t: { x: m[12], y: m[13], z: m[14] } };
}

export function buildKsmFromXModel(x: ParsedXModel, anim: XAnimFileData | null): ParsedKsmFile {
  const n = x.frames.length;
  const children: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    const p = x.frames[i].parentIndex;
    if (p >= 0 && p < n && p !== i) children[p].push(i);
  }
  const bones: SkeletonBoneNode[] = x.frames.map((f, i) => ({
    index: i,
    name: f.name,
    bindLocal: f.localMatrix,
    siblingIndex: -1,
    firstChildIndex: children[i][0] ?? -1,
    boundingRadius: 0,
  }));
  for (let p = 0; p < n; p++) {
    const c = children[p];
    for (let k = 0; k + 1 < c.length; k++) bones[c[k]].siblingIndex = c[k + 1];
  }
  const boneIndexByName = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const key = x.frames[i].name.toLowerCase();
    if (key && !boneIndexByName.has(key)) boneIndexByName.set(key, i);
  }

  const clips = new Map<string, SkeletalClip>();
  const clipList: SkeletalClip[] = [];
  const tps = anim && anim.ticksPerSecond > 0 ? anim.ticksPerSecond : 4800;
  if (anim) {
    for (const set of anim.sets) {
      const tracks = new Map<number, BoneAnimTrack>();
      const tracksByName = new Map<string, BoneAnimTrack>();
      let durationTicks = 0;
      for (const tr of set.tracks) {
        const fi = boneIndexByName.get(tr.boneName.toLowerCase());
        if (fi === undefined) continue; // helper frame not in this skeleton
        let bt = tracks.get(fi);
        if (!bt) {
          bt = { frameIndex: fi, frameName: x.frames[fi].name, scales: [], translations: [], rotations: [] };
          tracks.set(fi, bt);
          tracksByName.set(bt.frameName.toLowerCase(), bt);
        }
        for (const key of tr.keys) {
          if (key.time > durationTicks) durationTicks = key.time;
          if ((tr.keyType === 3 || tr.keyType === 4) && key.values.length >= 16) {
            const d = decomposeXMatrix(key.values);
            bt.scales.push({ time: key.time, value: d.s });
            bt.rotations.push({ time: key.time, value: d.q });
            bt.translations.push({ time: key.time, value: d.t });
          } else if (tr.keyType === 0 && key.values.length >= 4) {
            // .X quaternion keys store w,x,y,z
            const [w, qx, qy, qz] = key.values;
            bt.rotations.push({ time: key.time, value: { x: qx, y: qy, z: qz, w } });
          } else if (tr.keyType === 1 && key.values.length >= 3) {
            bt.scales.push({ time: key.time, value: { x: key.values[0], y: key.values[1], z: key.values[2] } });
          } else if (tr.keyType === 2 && key.values.length >= 3) {
            bt.translations.push({ time: key.time, value: { x: key.values[0], y: key.values[1], z: key.values[2] } });
          }
        }
      }
      const byTime = (a: { time: number }, b: { time: number }) => a.time - b.time;
      for (const bt of tracks.values()) {
        bt.scales.sort(byTime);
        bt.translations.sort(byTime);
        bt.rotations.sort(byTime);
      }
      const clip: SkeletalClip = {
        name: set.name,
        ticksPerSecond: tps,
        playbackType: 0,
        durationTicks,
        durationSec: durationTicks / tps,
        tracks,
        tracksByName,
      };
      const key = set.name.toLowerCase();
      if (!clips.has(key)) {
        clips.set(key, clip);
        clipList.push(clip);
      }
    }
  }

  // Bounds over mesh parts (matches parseKsm's center/boundingRadius semantics)
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of x.parts) {
    for (let i = 0; i < p.numVertices; i++) {
      const px = p.positions[i * 3], py = p.positions[i * 3 + 1], pz = p.positions[i * 3 + 2];
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
    }
  }
  if (!Number.isFinite(minX)) { minX = minY = minZ = maxX = maxY = maxZ = 0; }
  const center: Vec3 = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 };
  const boundingRadius = Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2;

  return { bones, boneIndexByName, parts: x.parts, clips, clipList, center, boundingRadius };
}
