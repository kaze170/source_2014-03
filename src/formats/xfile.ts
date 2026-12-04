// Unified 3D Mesh / Skeleton / Animation data structures + DirectX .X / .Y parser
// Supports xof 0303bzip0032 (MSZIP), xof 0303bin 0032, and xof 0303txt 0032.

import { decompressXofIfNeeded } from "./inflate.ts";

export interface MeshSubset {
  materialIndex: number;
  textureName: string;
  diffuse: [number, number, number, number];
  indexStart: number;
  indexCount: number;
}

export interface BoneInfluenceDef {
  boneName: string;
  boneFrameIndex: number; // resolved against skeleton frame list (-1 until bound)
  offsetMatrix: Float32Array; // 16 floats (DirectX memory layout == WGSL mat4x4<f32>)
}

// Unified parsed mesh container (works for both static world .Y/.X and skinned character/monster parts)
export interface FrameChainStep {
  name: string;
  localMatrix: Float32Array;
}

export interface WeaponTraceDef {
  parentBoneName: string;
  startLocal: [number, number, number];
  endLocal: [number, number, number];
}

export interface ParsedMeshPart {
  name: string;
  frameName: string;
  frameTransform: Float32Array; // 16 floats world/frame transform if static inside a Frame hierarchy
  frameChain?: FrameChainStep[]; // Root -> leaf frame chain for rigid bone attachment (weapons, accessories)
  rawPositions?: Float32Array;   // Unbaked local positions when frameChain is present
  rawNormals?: Float32Array;     // Unbaked local normals when frameChain is present
  numVertices: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  joints: Uint16Array | null;
  weights: Float32Array | null;
  indices: Uint32Array;
  subsets: MeshSubset[];
  bones: BoneInfluenceDef[];
}

export interface ParsedXModel {
  parts: ParsedMeshPart[];
  frames: { name: string; parentIndex: number; localMatrix: Float32Array; worldMatrix: Float32Array }[];
  weaponTrace?: WeaponTraceDef;
}

function mulMat4Dx(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] =
        a[r * 4 + 0] * b[0 * 4 + c] +
        a[r * 4 + 1] * b[1 * 4 + c] +
        a[r * 4 + 2] * b[2 * 4 + c] +
        a[r * 4 + 3] * b[3 * 4 + c];
    }
  }
  return out;
}

function identMat4(): Float32Array {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

// ---- Binary & Text Token Stream Abstraction for DirectX .X ----

const TOK_NAME = 1;
const TOK_STRING = 2;
const TOK_INTEGER = 3;
const TOK_GUID = 5;
const TOK_INTEGER_LIST = 6;
const TOK_FLOAT_LIST = 7;
const TOK_OBRACE = 10;
const TOK_CBRACE = 11;
const TOK_TEMPLATE = 31;

interface XNode {
  type: string;
  name: string;
  ints: number[];
  floats: number[];
  strings: string[];
  refs: string[];
  children: XNode[];
}

function parseBinaryX(buf: Uint8Array, isFloat64: boolean): XNode[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const td = new TextDecoder("latin1");
  let pos = 16;

  const peekTok = (): number => (pos + 2 <= buf.length ? dv.getUint16(pos, true) : 0);
  const nextTok = (): number => {
    const t = dv.getUint16(pos, true);
    pos += 2;
    return t;
  };
  const readStr = (): string => {
    const len = dv.getUint32(pos, true);
    pos += 4;
    const s = td.decode(buf.subarray(pos, pos + len));
    pos += len;
    return s;
  };

  const skipBraceBlock = () => {
    let depth = 1;
    while (pos < buf.length && depth > 0) {
      const t = nextTok();
      if (t === TOK_OBRACE) depth++;
      else if (t === TOK_CBRACE) depth--;
      else if (t === TOK_NAME) {
        const l = dv.getUint32(pos, true); pos += 4 + l;
      } else if (t === TOK_STRING) {
        const l = dv.getUint32(pos, true); pos += 4 + l + 2; // + terminator token
      } else if (t === TOK_INTEGER) {
        pos += 4;
      } else if (t === TOK_GUID) {
        pos += 16;
      } else if (t === TOK_INTEGER_LIST) {
        const n = dv.getUint32(pos, true); pos += 4 + n * 4;
      } else if (t === TOK_FLOAT_LIST) {
        const n = dv.getUint32(pos, true); pos += 4 + n * (isFloat64 ? 8 : 4);
      }
    }
  };

  const parseNodeBody = (type: string, name: string): XNode => {
    const node: XNode = { type, name, ints: [], floats: [], strings: [], refs: [], children: [] };
    while (pos < buf.length) {
      const t = nextTok();
      if (t === TOK_CBRACE || t === 0) break;
      if (t === TOK_INTEGER) {
        node.ints.push(dv.getInt32(pos, true));
        pos += 4;
      } else if (t === TOK_INTEGER_LIST) {
        const n = dv.getUint32(pos, true);
        pos += 4;
        for (let i = 0; i < n; i++) {
          node.ints.push(dv.getInt32(pos, true));
          pos += 4;
        }
      } else if (t === TOK_FLOAT_LIST) {
        const n = dv.getUint32(pos, true);
        pos += 4;
        if (isFloat64) {
          for (let i = 0; i < n; i++) {
            node.floats.push(dv.getFloat64(pos, true));
            pos += 8;
          }
        } else {
          for (let i = 0; i < n; i++) {
            node.floats.push(dv.getFloat32(pos, true));
            pos += 4;
          }
        }
      } else if (t === TOK_STRING) {
        const s = readStr();
        pos += 2; // delimiter token (comma or semicolon)
        node.strings.push(s);
      } else if (t === TOK_GUID) {
        pos += 16;
      } else if (t === TOK_OBRACE) {
        // Object reference: { RefName }
        if (peekTok() === TOK_NAME) {
          nextTok();
          node.refs.push(readStr());
        }
        while (pos < buf.length && nextTok() !== TOK_CBRACE) { /* consume */ }
      } else if (t === TOK_TEMPLATE) {
        // Skip inline template
        while (pos < buf.length && nextTok() !== TOK_OBRACE) {
          if (pos >= buf.length) break;
        }
        skipBraceBlock();
      } else if (t === TOK_NAME) {
        const childType = readStr();
        let childName = "";
        if (peekTok() === TOK_NAME) {
          nextTok();
          childName = readStr();
        }
        if (peekTok() === TOK_OBRACE) {
          nextTok();
          node.children.push(parseNodeBody(childType, childName));
        }
      }
    }
    return node;
  };

  const roots: XNode[] = [];
  while (pos + 2 <= buf.length) {
    const t = nextTok();
    if (t === TOK_TEMPLATE) {
      if (peekTok() === TOK_NAME) { nextTok(); readStr(); }
      if (peekTok() === TOK_OBRACE) { nextTok(); skipBraceBlock(); }
    } else if (t === TOK_NAME) {
      const type = readStr();
      let name = "";
      if (peekTok() === TOK_NAME) { nextTok(); name = readStr(); }
      if (peekTok() === TOK_OBRACE) {
        nextTok();
        roots.push(parseNodeBody(type, name));
      }
    }
  }
  return roots;
}

// Lightweight text .x fallback parser (xof 0303txt / 0302txt)
function parseTextX(buf: Uint8Array): XNode[] {
  const txt = new TextDecoder("latin1").decode(buf.subarray(16));
  const tokRe = /"([^"]*)"|([A-Za-z_][A-Za-z0-9_.\-]*)|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([{}<>])/g;
  const tokens: { kind: "str" | "id" | "num" | "sym"; val: string }[] = [];
  // Strip // and # line comments first
  const clean = txt.replace(/(?:\/\/|#)[^\r\n]*/g, " ");
  let m: RegExpExecArray | null;
  while ((m = tokRe.exec(clean)) !== null) {
    if (m[1] !== undefined) tokens.push({ kind: "str", val: m[1] });
    else if (m[2] !== undefined) tokens.push({ kind: "id", val: m[2] });
    else if (m[3] !== undefined) tokens.push({ kind: "num", val: m[3] });
    else if (m[4] !== undefined) tokens.push({ kind: "sym", val: m[4] });
  }
  let ti = 0;
  const skipBlock = () => {
    let d = 1;
    while (ti < tokens.length && d > 0) {
      const v = tokens[ti++].val;
      if (v === "{") d++;
      else if (v === "}") d--;
    }
  };
  const readBody = (type: string, name: string): XNode => {
    const node: XNode = { type, name, ints: [], floats: [], strings: [], refs: [], children: [] };
    while (ti < tokens.length) {
      const tk = tokens[ti++];
      if (tk.kind === "sym" && tk.val === "}") break;
      if (tk.kind === "sym" && tk.val === "<") {
        while (ti < tokens.length && tokens[ti++].val !== ">") { /* skip GUID */ }
      } else if (tk.kind === "sym" && tk.val === "{") {
        if (ti < tokens.length && tokens[ti].kind === "id") node.refs.push(tokens[ti++].val);
        while (ti < tokens.length && tokens[ti++].val !== "}") { /* end ref */ }
      } else if (tk.kind === "str") {
        node.strings.push(tk.val);
      } else if (tk.kind === "num") {
        const nv = Number(tk.val);
        if (tk.val.includes(".") || tk.val.includes("e") || tk.val.includes("E")) {
          node.floats.push(nv);
        } else {
          node.ints.push(nv);
          node.floats.push(nv);
        }
      } else if (tk.kind === "id") {
        if (tk.val === "template") {
          while (ti < tokens.length && tokens[ti++].val !== "{") { /* skip */ }
          skipBlock();
        } else {
          let cname = "";
          if (ti < tokens.length && tokens[ti].kind === "id") cname = tokens[ti++].val;
          if (ti < tokens.length && tokens[ti].val === "{") {
            ti++;
            node.children.push(readBody(tk.val, cname));
          }
        }
      }
    }
    return node;
  };
  const roots: XNode[] = [];
  while (ti < tokens.length) {
    const tk = tokens[ti++];
    if (tk.kind === "id") {
      if (tk.val === "template") {
        while (ti < tokens.length && tokens[ti++].val !== "{") { /* skip */ }
        skipBlock();
      } else {
        let name = "";
        if (ti < tokens.length && tokens[ti].kind === "id") name = tokens[ti++].val;
        if (ti < tokens.length && tokens[ti].val === "{") {
          ti++;
          roots.push(readBody(tk.val, name));
        }
      }
    }
  }
  return roots;
}

function buildMeshPart(
  meshNode: XNode,
  frameName: string,
  worldTransform: Float32Array,
  frameChain: FrameChainStep[],
  namedMaterials: Map<string, { diffuse: [number, number, number, number]; tex: string }>,
  isBinary: boolean,
): ParsedMeshPart | null {
  // In binary .x, ints and floats are strictly separated:
  // Mesh.ints = [nVertices, nFaces, face0Count, i0, i1, i2, face1Count, ...]
  // Mesh.floats = [x0, y0, z0, x1, y1, z1, ...]
  // In text .x, ints has integer tokens and floats has all numbers; handle both cleanly!
  let nVerts = 0;
  let positionsSrc: Float32Array;
  let faceTris: [number, number, number, number][] = []; // [v0, v1, v2, origFaceIdx]

  if (isBinary) {
    if (meshNode.ints.length < 2) return null;
    nVerts = meshNode.ints[0];
    positionsSrc = new Float32Array(nVerts * 3);
    for (let i = 0; i < nVerts * 3; i++) positionsSrc[i] = meshNode.floats[i] ?? 0;
    const nFaces = meshNode.ints[1];
    let ip = 2;
    for (let f = 0; f < nFaces && ip < meshNode.ints.length; f++) {
      const fv = meshNode.ints[ip++];
      const v0 = meshNode.ints[ip];
      for (let k = 1; k + 1 < fv; k++) {
        faceTris.push([v0, meshNode.ints[ip + k], meshNode.ints[ip + k + 1], f]);
      }
      ip += fv;
    }
  } else {
    if (meshNode.floats.length < 1) return null;
    let fp = 0;
    nVerts = meshNode.floats[fp++] | 0;
    positionsSrc = new Float32Array(nVerts * 3);
    for (let i = 0; i < nVerts * 3; i++) positionsSrc[i] = meshNode.floats[fp++] ?? 0;
    const nFaces = meshNode.floats[fp++] | 0;
    for (let f = 0; f < nFaces && fp < meshNode.floats.length; f++) {
      const fv = meshNode.floats[fp++] | 0;
      const v0 = meshNode.floats[fp] | 0;
      for (let k = 1; k + 1 < fv; k++) {
        faceTris.push([v0, meshNode.floats[fp + k] | 0, meshNode.floats[fp + k + 1] | 0, f]);
      }
      fp += fv;
    }
  }

  if (nVerts === 0 || faceTris.length === 0) return null;

  // UVs
  const uvs = new Float32Array(nVerts * 2);
  const tcNode = meshNode.children.find((c) => c.type === "MeshTextureCoords");
  if (tcNode) {
    const start = isBinary ? 0 : 1;
    for (let i = 0; i < nVerts * 2; i++) uvs[i] = tcNode.floats[start + i] ?? 0;
  }

  // Vertex Colors
  const colors = new Float32Array(nVerts * 4);
  colors.fill(1);
  const vcNode = meshNode.children.find((c) => c.type === "MeshVertexColors");
  if (vcNode) {
    if (isBinary) {
      const count = vcNode.ints[0] ?? 0;
      for (let i = 0; i < count; i++) {
        const vi = vcNode.ints[1 + i];
        if (vi >= 0 && vi < nVerts) {
          colors[vi * 4 + 0] = vcNode.floats[i * 4 + 0] ?? 1;
          colors[vi * 4 + 1] = vcNode.floats[i * 4 + 1] ?? 1;
          colors[vi * 4 + 2] = vcNode.floats[i * 4 + 2] ?? 1;
          colors[vi * 4 + 3] = vcNode.floats[i * 4 + 3] ?? 1;
        }
      }
    }
  }

  // Normals
  const normals = new Float32Array(nVerts * 3);
  const normNode = meshNode.children.find((c) => c.type === "MeshNormals");
  if (normNode && isBinary && normNode.ints.length >= 2) {
    const nNorms = normNode.ints[0];
    const nFaceNorms = normNode.ints[1];
    if (nNorms === nVerts) {
      for (let i = 0; i < nVerts * 3; i++) normals[i] = normNode.floats[i] ?? 0;
    } else {
      // Map face normal indices onto original vertex indices
      let mip = 2; // meshNode.ints cursor
      let nip = 2; // normNode.ints cursor
      const meshFaces = meshNode.ints[1];
      for (let f = 0; f < Math.min(meshFaces, nFaceNorms); f++) {
        const mfv = meshNode.ints[mip++];
        const nfv = normNode.ints[nip++];
        const cnt = Math.min(mfv, nfv);
        for (let k = 0; k < cnt; k++) {
          const vi = meshNode.ints[mip + k];
          const ni = normNode.ints[nip + k];
          if (vi >= 0 && vi < nVerts && ni >= 0 && ni < nNorms) {
            normals[vi * 3 + 0] = normNode.floats[ni * 3 + 0];
            normals[vi * 3 + 1] = normNode.floats[ni * 3 + 1];
            normals[vi * 3 + 2] = normNode.floats[ni * 3 + 2];
          }
        }
        mip += mfv;
        nip += nfv;
      }
    }
  } else {
    // Compute smooth vertex normals from triangles
    for (const [i0, i1, i2] of faceTris) {
      const ax = positionsSrc[i1 * 3] - positionsSrc[i0 * 3];
      const ay = positionsSrc[i1 * 3 + 1] - positionsSrc[i0 * 3 + 1];
      const az = positionsSrc[i1 * 3 + 2] - positionsSrc[i0 * 3 + 2];
      const bx = positionsSrc[i2 * 3] - positionsSrc[i0 * 3];
      const by = positionsSrc[i2 * 3 + 1] - positionsSrc[i0 * 3 + 1];
      const bz = positionsSrc[i2 * 3 + 2] - positionsSrc[i0 * 3 + 2];
      // DirectX LH clockwise winding cross product
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      for (const vi of [i0, i1, i2]) {
        normals[vi * 3] += nx;
        normals[vi * 3 + 1] += ny;
        normals[vi * 3 + 2] += nz;
      }
    }
    for (let i = 0; i < nVerts; i++) {
      const l = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
      normals[i * 3] /= l; normals[i * 3 + 1] /= l; normals[i * 3 + 2] /= l;
    }
  }

  // Materials & Face-Material Grouping
  const matListNode = meshNode.children.find((c) => c.type === "MeshMaterialList");
  const materials: { diffuse: [number, number, number, number]; tex: string }[] = [];
  const faceMatIdx: number[] = [];

  if (matListNode) {
    if (isBinary) {
      const _nMats = matListNode.ints[0] ?? 1;
      const nFaceIdx = matListNode.ints[1] ?? 0;
      for (let i = 0; i < nFaceIdx; i++) faceMatIdx.push(matListNode.ints[2 + i] ?? 0);
    } else {
      const nFaceIdx = matListNode.floats[1] | 0;
      for (let i = 0; i < nFaceIdx; i++) faceMatIdx.push(matListNode.floats[2 + i] | 0);
    }
    for (const ref of matListNode.refs) {
      const nm = namedMaterials.get(ref);
      if (nm) materials.push(nm);
    }
    for (const mc of matListNode.children) {
      if (mc.type === "Material") {
        const d: [number, number, number, number] = [
          mc.floats[0] ?? 1, mc.floats[1] ?? 1, mc.floats[2] ?? 1, mc.floats[3] ?? 1,
        ];
        const tf = mc.children.find((x) => x.type === "TextureFilename");
        const rawTex = tf?.strings[0] ?? mc.strings[0] ?? "";
        const cleanTex = rawTex.split(/[\\/]/).pop() ?? "";
        materials.push({ diffuse: d, tex: cleanTex });
      }
    }
  }
  if (materials.length === 0) {
    materials.push({ diffuse: [1, 1, 1, 1], tex: "" });
  }

  // Sort triangles by material index to emit contiguous subsets
  const byMat = new Map<number, [number, number, number][]>();
  for (const [v0, v1, v2, origFace] of faceTris) {
    const mi = Math.min(materials.length - 1, Math.max(0, faceMatIdx[origFace] ?? 0));
    let arr = byMat.get(mi);
    if (!arr) { arr = []; byMat.set(mi, arr); }
    arr.push([v0, v1, v2]);
  }

  const indices = new Uint32Array(faceTris.length * 3);
  const subsets: MeshSubset[] = [];
  let idxCursor = 0;
  for (const [mi, tris] of Array.from(byMat.entries()).sort((a, b) => a[0] - b[0])) {
    const start = idxCursor;
    for (const [v0, v1, v2] of tris) {
      indices[idxCursor++] = v0;
      indices[idxCursor++] = v1;
      indices[idxCursor++] = v2;
    }
    const mat = materials[mi];
    subsets.push({
      materialIndex: mi,
      textureName: mat.tex,
      diffuse: mat.diffuse,
      indexStart: start,
      indexCount: idxCursor - start,
    });
  }

  // SkinWeights
  const skinNodes = meshNode.children.filter((c) => c.type === "SkinWeights");
  const bones: BoneInfluenceDef[] = [];
  let joints: Uint16Array | null = null;
  let weights: Float32Array | null = null;

  let rawPositions: Float32Array | undefined;
  let rawNormals: Float32Array | undefined;

  if (skinNodes.length > 0) {
    joints = new Uint16Array(nVerts * 4);
    weights = new Float32Array(nVerts * 4);
    const counts = new Uint8Array(nVerts);

    for (const sn of skinNodes) {
      const boneName = sn.strings[0] ?? "";
      const boneIdx = bones.length;
      const offsetMat = new Float32Array(16);
      if (isBinary) {
        const nw = sn.ints[0] ?? 0;
        for (let m = 0; m < 16; m++) offsetMat[m] = sn.floats[nw + m] ?? (m % 5 === 0 ? 1 : 0);
        for (let i = 0; i < nw; i++) {
          const vi = sn.ints[1 + i];
          const w = sn.floats[i];
          if (vi >= 0 && vi < nVerts && w > 0.0001) {
            insertWeight(vi, boneIdx, w, joints, weights, counts);
          }
        }
      } else {
        const nw = sn.floats[0] | 0;
        for (let m = 0; m < 16; m++) offsetMat[m] = sn.floats[1 + nw * 2 + m] ?? (m % 5 === 0 ? 1 : 0);
        for (let i = 0; i < nw; i++) {
          const vi = sn.floats[1 + i] | 0;
          const w = sn.floats[1 + nw + i];
          if (vi >= 0 && vi < nVerts && w > 0.0001) {
            insertWeight(vi, boneIdx, w, joints, weights, counts);
          }
        }
      }
      bones.push({ boneName, boneFrameIndex: -1, offsetMatrix: offsetMat });
    }
    normalizeWeights(nVerts, joints, weights, counts);
  } else {
    rawPositions = new Float32Array(positionsSrc);
    rawNormals = new Float32Array(normals);
    // Static mesh inside a Frame hierarchy: bake worldTransform into positions & normals!
    const m = worldTransform;
    const isIdent =
      m[0] === 1 && m[5] === 1 && m[10] === 1 && m[15] === 1 &&
      m[12] === 0 && m[13] === 0 && m[14] === 0 &&
      m[1] === 0 && m[2] === 0 && m[4] === 0 && m[6] === 0 && m[8] === 0 && m[9] === 0;
    if (!isIdent) {
      for (let i = 0; i < nVerts; i++) {
        const px = positionsSrc[i * 3], py = positionsSrc[i * 3 + 1], pz = positionsSrc[i * 3 + 2];
        positionsSrc[i * 3 + 0] = px * m[0] + py * m[4] + pz * m[8] + m[12];
        positionsSrc[i * 3 + 1] = px * m[1] + py * m[5] + pz * m[9] + m[13];
        positionsSrc[i * 3 + 2] = px * m[2] + py * m[6] + pz * m[10] + m[14];
        const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
        const rnx = nx * m[0] + ny * m[4] + nz * m[8];
        const rny = nx * m[1] + ny * m[5] + nz * m[9];
        const rnz = nx * m[2] + ny * m[6] + nz * m[10];
        const rl = Math.hypot(rnx, rny, rnz) || 1;
        normals[i * 3] = rnx / rl; normals[i * 3 + 1] = rny / rl; normals[i * 3 + 2] = rnz / rl;
      }
    }
  }

  return {
    name: meshNode.name || frameName,
    frameName,
    frameTransform: worldTransform,
    frameChain,
    rawPositions,
    rawNormals,
    numVertices: nVerts,
    positions: positionsSrc,
    normals,
    uvs,
    colors,
    joints,
    weights,
    indices,
    subsets,
    bones,
  };
}

export function insertWeight(
  vi: number,
  boneIdx: number,
  w: number,
  joints: Uint16Array,
  weights: Float32Array,
  counts: Uint8Array,
) {
  const base = vi * 4;
  const c = counts[vi];
  if (c < 4) {
    joints[base + c] = boneIdx;
    weights[base + c] = w;
    counts[vi] = c + 1;
  } else {
    // Replace smallest existing weight if larger
    let minSlot = 0;
    for (let s = 1; s < 4; s++) if (weights[base + s] < weights[base + minSlot]) minSlot = s;
    if (w > weights[base + minSlot]) {
      joints[base + minSlot] = boneIdx;
      weights[base + minSlot] = w;
    }
  }
}

export function normalizeWeights(nVerts: number, _joints: Uint16Array, weights: Float32Array, counts: Uint8Array) {
  for (let i = 0; i < nVerts; i++) {
    const base = i * 4;
    if (counts[i] === 0) {
      weights[base] = 1;
      continue;
    }
    const sum = weights[base] + weights[base + 1] + weights[base + 2] + weights[base + 3];
    if (sum > 0) {
      const inv = 1 / sum;
      weights[base] *= inv;
      weights[base + 1] *= inv;
      weights[base + 2] *= inv;
      weights[base + 3] *= inv;
    } else {
      weights[base] = 1;
    }
  }
}

export function parseXFile(rawBytes: Uint8Array): ParsedXModel {
  const buf = decompressXofIfNeeded(rawBytes);
  const hdr = new TextDecoder("ascii").decode(buf.subarray(0, 16));
  if (!hdr.startsWith("xof ")) {
    throw new Error(`Invalid X-file magic: ${hdr}`);
  }
  const fmt = hdr.slice(8, 12);
  const isBinary = fmt === "bin ";
  const isFloat64 = hdr.slice(12, 16) === "0064";
  const roots = isBinary ? parseBinaryX(buf, isFloat64) : parseTextX(buf);

  const namedMaterials = new Map<string, { diffuse: [number, number, number, number]; tex: string }>();
  const rawParts: ParsedMeshPart[] = [];
  const frames: { name: string; parentIndex: number; localMatrix: Float32Array; worldMatrix: Float32Array }[] = [];
  const traceChains = new Map<string, FrameChainStep[]>();

  const collectMats = (nodes: XNode[]) => {
    for (const n of nodes) {
      if (n.type === "Material" && n.name) {
        const tf = n.children.find((x) => x.type === "TextureFilename");
        const rawTex = tf?.strings[0] ?? n.strings[0] ?? "";
        namedMaterials.set(n.name, {
          diffuse: [n.floats[0] ?? 1, n.floats[1] ?? 1, n.floats[2] ?? 1, n.floats[3] ?? 1],
          tex: rawTex.split(/[\\/]/).pop() ?? "",
        });
      }
      collectMats(n.children);
    }
  };
  collectMats(roots);

  const visit = (node: XNode, parentIdx: number, parentWorld: Float32Array, chain: FrameChainStep[]) => {
    if (node.type === "Mesh") {
      const p = buildMeshPart(node, "", parentWorld, chain, namedMaterials, isBinary);
      if (p) rawParts.push(p);
      return;
    }
    if (node.type === "Frame") {
      const ftm = node.children.find((c) => c.type === "FrameTransformMatrix");
      const local = identMat4();
      if (ftm && ftm.floats.length >= 16) {
        for (let i = 0; i < 16; i++) local[i] = ftm.floats[i];
      }
      const myIdx = frames.length;
      const world = mulMat4Dx(local, parentWorld);
      frames.push({ name: node.name, parentIndex: parentIdx, localMatrix: local, worldMatrix: world });
      const nextChain = [...chain, { name: node.name, localMatrix: local }];
      const upper = node.name.toUpperCase();
      if (upper.startsWith("TRACE_START") || upper.startsWith("TRACE_END")) {
        traceChains.set(upper, nextChain);
      }
      for (const ch of node.children) {
        if (ch.type === "Mesh") {
          // Skip hidden collision / attack / trace helper meshes
          if (!upper.startsWith("COLLISION_") && !upper.startsWith("ATTACK_") && !upper.startsWith("TRACE_")) {
            const p = buildMeshPart(ch, node.name, world, nextChain, namedMaterials, isBinary);
            if (p) rawParts.push(p);
          }
        } else if (ch.type === "Frame") {
          visit(ch, myIdx, world, nextChain);
        }
      }
    }
  };

  const rootIdent = identMat4();
  for (const r of roots) visit(r, -1, rootIdent, []);

  // Filter out untextured 3dsMax Bip01 helper gizmos if textured meshes exist in the file
  const hasAnyTextured = rawParts.some((p) => p.subsets.some((s) => s.textureName.length > 0));
  const parts = hasAnyTextured
    ? rawParts.filter((p) => p.subsets.some((s) => s.textureName.length > 0) || p.bones.length > 0)
    : rawParts;

  // Extract weapon slash trail points (TRACE_START0, TRACE_END0) relative to Dummy1_Rhand / Dummy1_Lhand
  let weaponTrace: WeaponTraceDef | undefined;
  const ts = traceChains.get("TRACE_START0");
  const te = traceChains.get("TRACE_END0");
  if (ts && te) {
    // Find hand dummy step
    let anchorIdx = -1;
    for (let i = ts.length - 1; i >= 0; i--) {
      if (ts[i].name.toLowerCase().includes("hand") || ts[i].name.toLowerCase().startsWith("dummy")) {
        anchorIdx = i;
        break;
      }
    }
    if (anchorIdx >= 0) {
      let ms = identMat4();
      for (let i = ts.length - 1; i > anchorIdx; i--) ms = mulMat4Dx(ms, ts[i].localMatrix);
      let me = identMat4();
      for (let i = te.length - 1; i > anchorIdx; i--) me = mulMat4Dx(me, te[i].localMatrix);
      weaponTrace = {
        parentBoneName: ts[anchorIdx].name,
        startLocal: [ms[12], ms[13], ms[14]],
        endLocal: [me[12], me[13], me[14]],
      };
    }
  }

  return { parts, frames, weaponTrace };
}

// ---- Animation extraction (.X AnimationSet / Animation / AnimationKey) ----

export interface XAnimKeyData {
  time: number;
  values: number[];
}

export interface XAnimTrackData {
  boneName: string;
  keyType: number; // 0=quat(w,x,y,z) 1=scale 2=position 3/4=matrix4x4
  keys: XAnimKeyData[];
}

export interface XAnimSetData {
  name: string;
  tracks: XAnimTrackData[];
}

export interface XAnimFileData {
  ticksPerSecond: number;
  sets: XAnimSetData[];
}

/**
 * Extract animation sets from a binary .X file (e.g. Motion_CHICKEN_ELTREE_FEMALE.x).
 * Returns null for text-format .X or on any parse failure (caller falls back).
 * MS default when AnimTicksPerSecond is absent: 4800 ticks/sec (160-tick key step = 30 fps).
 */
export function parseXAnimationData(rawBytes: Uint8Array): XAnimFileData | null {
  try {
    const buf = decompressXofIfNeeded(rawBytes);
    const hdr = new TextDecoder("ascii").decode(buf.subarray(0, 16));
    if (!hdr.startsWith("xof ")) return null;
    if (hdr.slice(8, 12) !== "bin ") return null; // binary only
    const roots = parseBinaryX(buf, hdr.slice(12, 16) === "0064");

    let ticksPerSecond = 4800;
    const sets: XAnimSetData[] = [];
    for (const r of roots) {
      if (r.type === "AnimTicksPerSecond") {
        if (r.ints.length > 0 && r.ints[0] > 0) ticksPerSecond = r.ints[0];
      } else if (r.type === "AnimationSet") {
        const set: XAnimSetData = { name: r.name || `set${sets.length}`, tracks: [] };
        for (const an of r.children) {
          if (an.type !== "Animation") continue;
          // Bone association: binary `{ BoneName }` block lands in refs (text: strings)
          const boneName = an.refs[0] ?? an.strings[0] ?? "";
          for (const k of an.children) {
            if (k.type !== "AnimationKey" || k.ints.length < 2) continue;
            const keyType = k.ints[0];
            const numKeys = k.ints[1];
            const keys: XAnimKeyData[] = [];
            let floatOff = 0;
            for (let i = 0; i < numKeys; i++) {
              const time = k.ints[2 + i * 2];
              const count = k.ints[3 + i * 2] ?? 0;
              if (time === undefined || count <= 0) break;
              const values = k.floats.slice(floatOff, floatOff + count);
              floatOff += count;
              if (values.length === count) keys.push({ time, values });
            }
            if (keys.length > 0) set.tracks.push({ boneName, keyType, keys });
          }
        }
        if (set.tracks.length > 0) sets.push(set);
      }
    }
    return { ticksPerSecond, sets };
  } catch {
    return null;
  }
}
