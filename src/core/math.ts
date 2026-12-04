// Minimal but correct column-major 4x4 matrix / vector math for WebGPU (WGSL).
// Matrices are stored as Float32Array(16), column-major (m[col*4 + row]).

export type Vec2 = { x: number; y: number };
export type Vec3 = { x: number; y: number; z: number };
export type Vec4 = { x: number; y: number; z: number; w: number };

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const v2 = (x = 0, y = 0): Vec2 => ({ x, y });

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
export function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}

export function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}
export function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
export function scale3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}
export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}
export function len3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}
export function norm3(a: Vec3): Vec3 {
  const l = len3(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

// ---- Matrix helpers (column-major) ----

export type Mat4 = Float32Array;

export function mat4(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function identity(m: Mat4): Mat4 {
  m.fill(0);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function multiply(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  for (let i = 0; i < 4; i++) {
    const b0 = b[i * 4 + 0], b1 = b[i * 4 + 1], b2 = b[i * 4 + 2], b3 = b[i * 4 + 3];
    out[i * 4 + 0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  }
  return out;
}

export function translate(m: Mat4, x: number, y: number, z: number): Mat4 {
  const t = mat4();
  t[12] = x; t[13] = y; t[14] = z;
  return multiply(m, m, t);
}

export function scale(m: Mat4, x: number, y: number, z: number): Mat4 {
  const s = mat4();
  s[0] = x; s[5] = y; s[10] = z;
  return multiply(m, m, s);
}

export function rotateX(m: Mat4, rad: number): Mat4 {
  const c = Math.cos(rad), s = Math.sin(rad);
  const r = mat4();
  r[5] = c; r[6] = s; r[9] = -s; r[10] = c;
  return multiply(m, m, r);
}
export function rotateY(m: Mat4, rad: number): Mat4 {
  const c = Math.cos(rad), s = Math.sin(rad);
  const r = mat4();
  r[0] = c; r[2] = -s; r[8] = s; r[10] = c;
  return multiply(m, m, r);
}
export function rotateZ(m: Mat4, rad: number): Mat4 {
  const c = Math.cos(rad), s = Math.sin(rad);
  const r = mat4();
  r[0] = c; r[1] = s; r[4] = -s; r[5] = c;
  return multiply(m, m, r);
}

// Column-major perspective (WebGPU clip space z in [0,1])
export function perspectiveZO(out: Mat4, fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[11] = -1;
  if (far != null && far !== Infinity) {
    const nf = 1 / (near - far);
    out[10] = far * nf;
    out[14] = far * near * nf;
  } else {
    out[10] = -1;
    out[14] = -near;
  }
  return out;
}

export function orthoZO(out: Mat4, l: number, r: number, b: number, t: number, near: number, far: number): Mat4 {
  out.fill(0);
  const lr = 1 / (l - r);
  const bt = 1 / (b - t);
  const nf = 1 / (near - far);
  out[0] = -2 * lr;
  out[5] = -2 * bt;
  out[10] = nf;
  out[12] = (l + r) * lr;
  out[13] = (t + b) * bt;
  out[14] = near * nf;
  out[15] = 1;
  return out;
}

// 2D orthographic in pixel space (origin top-left, y down) -> clip space.
export function orthoPixels(out: Mat4, w: number, h: number): Mat4 {
  out.fill(0);
  out[0] = 2 / w;
  out[5] = -2 / h;
  out[10] = 1;
  out[12] = -1;
  out[13] = 1;
  out[15] = 1;
  return out;
}

export function lookAt(out: Mat4, eye: Vec3, center: Vec3, up: Vec3): Mat4 {
  const z = norm3(sub3(eye, center));
  const x = norm3(cross3(up, z));
  const y = cross3(z, x);
  out[0] = x.x; out[1] = y.x; out[2] = z.x; out[3] = 0;
  out[4] = x.y; out[5] = y.y; out[6] = z.y; out[7] = 0;
  out[8] = x.z; out[9] = y.z; out[10] = z.z; out[11] = 0;
  out[12] = -dot3(x, eye); out[13] = -dot3(y, eye); out[14] = -dot3(z, eye); out[15] = 1;
  return out;
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  return {
    x: m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
    y: m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
    z: m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
  };
}

// Quaternion (x,y,z,w) helpers for skeletal animation
export type Quat = { x: number; y: number; z: number; w: number };
export const quat = (x = 0, y = 0, z = 0, w = 1): Quat => ({ x, y, z, w });

export function quatFromAxisAngle(axis: Vec3, rad: number): Quat {
  const h = rad / 2, s = Math.sin(h);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(h) };
}
export function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}
export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}
// Rotate vector by quaternion
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}
export function quatToMat4(out: Mat4, q: Quat): Mat4 {
  const { x, y, z, w } = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = 1 - (yy + zz); out[1] = xy + wz; out[2] = xz - wy; out[3] = 0;
  out[4] = xy - wz; out[5] = 1 - (xx + zz); out[6] = yz + wx; out[7] = 0;
  out[8] = xz + wy; out[9] = yz - wx; out[10] = 1 - (xx + yy); out[11] = 0;
  out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
  return out;
}
// Spherical linear interpolation
export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let cos = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  let bb = b;
  if (cos < 0) { cos = -cos; bb = { x: -b.x, y: -b.y, z: -b.z, w: -b.w }; }
  if (cos > 0.9995) {
    return quatNormalize({
      x: a.x + (bb.x - a.x) * t,
      y: a.y + (bb.y - a.y) * t,
      z: a.z + (bb.z - a.z) * t,
      w: a.w + (bb.w - a.w) * t,
    });
  }
  const theta = Math.acos(cos);
  const sin = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return {
    x: a.x * wa + bb.x * wb,
    y: a.y * wa + bb.y * wb,
    z: a.z * wa + bb.z * wb,
    w: a.w * wa + bb.w * wb,
  };
}

// ---- DirectX 9 Left-Handed Camera Matrices (WGSL column-major, z_ndc in [0, 1]) ----

export function lookAtLH(out: Mat4, eye: Vec3, at: Vec3, up: Vec3): Mat4 {
  const z = norm3(sub3(at, eye)); // +Z points from eye toward target
  const x = norm3(cross3(up, z)); // +X points right
  const y = cross3(z, x);         // +Y points up
  out[0] = x.x; out[1] = y.x; out[2] = z.x; out[3] = 0;
  out[4] = x.y; out[5] = y.y; out[6] = z.y; out[7] = 0;
  out[8] = x.z; out[9] = y.z; out[10] = z.z; out[11] = 0;
  out[12] = -dot3(x, eye);
  out[13] = -dot3(y, eye);
  out[14] = -dot3(z, eye);
  out[15] = 1;
  return out;
}

export function perspectiveLH_ZO(out: Mat4, fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy * 0.5);
  const q = far / (far - near);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = q;
  out[11] = 1;
  out[14] = -near * q;
  return out;
}

export function projectWorldToScreen(
  viewProj: Mat4,
  worldPos: Vec3,
  viewportW: number,
  viewportH: number,
): { x: number; y: number; z: number; visible: boolean } {
  const cx = viewProj[0] * worldPos.x + viewProj[4] * worldPos.y + viewProj[8] * worldPos.z + viewProj[12];
  const cy = viewProj[1] * worldPos.x + viewProj[5] * worldPos.y + viewProj[9] * worldPos.z + viewProj[13];
  const cz = viewProj[2] * worldPos.x + viewProj[6] * worldPos.y + viewProj[10] * worldPos.z + viewProj[14];
  const cw = viewProj[3] * worldPos.x + viewProj[7] * worldPos.y + viewProj[11] * worldPos.z + viewProj[15];
  if (cw <= 0.001) return { x: -9999, y: -9999, z: cw, visible: false };
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  return {
    x: (ndcX * 0.5 + 0.5) * viewportW,
    y: (0.5 - ndcY * 0.5) * viewportH,
    z: ndcZ,
    visible: ndcZ >= 0 && ndcZ <= 1.05 && ndcX >= -1.4 && ndcX <= 1.4 && ndcY >= -1.4 && ndcY <= 1.4,
  };
}

