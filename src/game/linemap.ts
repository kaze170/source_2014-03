// Faithful 3D Curved-Track LineMap Physics Engine (ported from KTDXLIB/KTDGLineMap.cpp)
// Drives player, NPCs, and monsters along Elsword's genuine 3D *_LineMap.lua segments!

import { LineSegment3D, ParsedLineMap, StartPosInfo } from "../formats/luajit.ts";
import { Vec3, clamp, lerp } from "../core/math.ts";

export interface RuntimeSegment extends LineSegment3D {
  index: number;
  dir: Vec3;        // normalized (end - start)
  horizDir: Vec3;   // normalized XZ tangent
  length: number;
  yawRad: number;   // atan2(-dir.z, dir.x) matching CKTDGLineMap::MakeLine!
}

export interface LineBodyState {
  pos: Vec3;
  lineIndex: number;
  t: number;         // [0..1] param along current segment when grounded
  grounded: boolean;
  isRight: boolean;
  velAlong: number;  // tangential horizontal speed (signed: + = along segment, - = reverse)
  velY: number;      // vertical velocity when airborne
  yawRad: number;    // smoothed ground tangent yaw
  jumpsLeft: number;
}

export class LineMapRuntime {
  readonly segments: RuntimeSegment[];
  readonly startPos: Vec3;
  readonly startLineIndex: number;
  readonly minX: number;
  readonly maxX: number;
  /** AddStartPos keyed map (START_POS values are keys, not push indices). */
  readonly startByKey: Map<number, StartPosInfo>;
  readonly teamStarts: StartPosInfo[];

  constructor(data: ParsedLineMap) {
    this.segments = data.segments
      .map((s, idx) => {
        const dx = s.end.x - s.start.x;
        const dy = s.end.y - s.start.y;
        const dz = s.end.z - s.start.z;
        const len = Math.hypot(dx, dy, dz) || 1;
        const hlen = Math.hypot(dx, dz) || 1;
        const dir = { x: dx / len, y: dy / len, z: dz / len };
        const horizDir = { x: dx / hlen, y: 0, z: dz / hlen };
        return {
          ...s,
          index: idx,
          dir,
          horizDir,
          length: len,
          yawRad: Math.atan2(-horizDir.z, horizDir.x),
        };
      });

    // Auto-link adjacent endpoints if Lua script left beforeLine/nextLine == -1
    const EPS = 18;
    for (let i = 0; i < this.segments.length; i++) {
      const a = this.segments[i];
      if (a.nextLine < 0 || a.nextLine >= this.segments.length) {
        a.nextLine = -1;
        for (let j = 0; j < this.segments.length; j++) {
          if (i === j) continue;
          const b = this.segments[j];
          const d = Math.hypot(a.end.x - b.start.x, a.end.y - b.start.y, a.end.z - b.start.z);
          if (d < EPS) { a.nextLine = j; break; }
        }
      }
      if (a.beforeLine < 0 || a.beforeLine >= this.segments.length) {
        a.beforeLine = -1;
        for (let j = 0; j < this.segments.length; j++) {
          if (i === j) continue;
          const b = this.segments[j];
          const d = Math.hypot(a.start.x - b.end.x, a.start.y - b.end.y, a.start.z - b.end.z);
          if (d < EPS) { a.beforeLine = j; break; }
        }
      }
    }

    let minX = Infinity, maxX = -Infinity;
    for (const s of this.segments) {
      minX = Math.min(minX, s.start.x, s.end.x);
      maxX = Math.max(maxX, s.start.x, s.end.x);
    }
    this.minX = Number.isFinite(minX) ? minX : -1000;
    this.maxX = Number.isFinite(maxX) ? maxX : 2000;

    this.startByKey = data.startByKey;
    this.teamStarts = data.teamStarts;
    // Player default: red-team start index 0 (InitPosition(true, 0) → GetRedTeamStartPosition(0))
    const team0 = data.teamStarts[0]?.pos;
    const keyed1 = data.startByKey.get(1)?.pos;
    const rawStart = team0 ?? keyed1 ?? this.segments[0]?.start ?? { x: 0, y: 0, z: 0 };
    const snap = this.findNearestGround(rawStart);
    this.startPos = snap.pos;
    this.startLineIndex = snap.lineIndex;
  }

  /** C++ GetStartPosition(key): map lookup on AddStartPos keys (START_POS values). */
  getStartPosition(key: number): StartPosInfo | undefined {
    return this.startByKey.get(key);
  }

  createBodyAtStart(isRight = true): LineBodyState {
    const seg = this.segments[this.startLineIndex] ?? this.segments[0];
    return {
      pos: { ...this.startPos },
      lineIndex: this.startLineIndex,
      t: this.projectParam(seg, this.startPos),
      grounded: true,
      isRight,
      velAlong: 0,
      velY: 0,
      yawRad: seg ? seg.yawRad : 0,
      jumpsLeft: 2,
    };
  }

  /**
   * Place a unit at AddStartPos key (NPC InitPosition(false, startPosIndex) →
   * GetStartPosition + GetStartLineIndex + GetStartRight, then land-snap).
   */
  createBodyAtStartPos(key: number, isRight?: boolean): LineBodyState {
    const info = this.startByKey.get(key);
    if (!info) {
      // Missing key → same fallback as C++ returning D3DXVECTOR3(0,0,0): snap from origin
      console.warn(`[linemap] AddStartPos key ${key} not found`);
      return this.createBodyAtStart(isRight ?? false);
    }
    const snap = this.findNearestGround(info.pos);
    const lineIdx = info.lineIndex >= 0 && info.lineIndex < this.segments.length
      ? info.lineIndex
      : snap.lineIndex;
    const seg = this.segments[lineIdx] ?? this.segments[0];
    const pos = snap.pos;
    const right = isRight ?? info.isRight;
    return {
      pos: { ...pos },
      lineIndex: lineIdx,
      t: this.projectParam(seg, pos),
      grounded: true,
      isRight: right,
      velAlong: 0,
      velY: 0,
      yawRad: seg ? seg.yawRad : 0,
      jumpsLeft: 2,
    };
  }

  /** Player red-team start at vector index (InitPosition(true, startPosIndex)). */
  createBodyAtTeamStart(index = 0, isRight?: boolean): LineBodyState {
    const info = this.teamStarts[index] ?? this.teamStarts[0];
    if (!info) return this.createBodyAtStart(isRight ?? true);
    const snap = this.findNearestGround(info.pos);
    const lineIdx = info.lineIndex >= 0 && info.lineIndex < this.segments.length
      ? info.lineIndex
      : snap.lineIndex;
    const seg = this.segments[lineIdx] ?? this.segments[0];
    return {
      pos: { ...snap.pos },
      lineIndex: lineIdx,
      t: this.projectParam(seg, snap.pos),
      grounded: true,
      isRight: isRight ?? info.isRight,
      velAlong: 0,
      velY: 0,
      yawRad: seg ? seg.yawRad : 0,
      jumpsLeft: 2,
    };
  }

  createBodyAtRatio(ratio01: number, isRight = false): LineBodyState {
    // Place monster/NPC/gate at a fraction [0..1] along the main ground chain!
    if (this.segments.length === 0) return this.createBodyAtStart(isRight);
    const totalLen = this.segments.reduce((acc, s) => acc + s.length, 0);
    let targetDist = clamp(ratio01, 0.02, 0.98) * totalLen;
    let chosenIdx = 0;
    let chosenT = 0.5;
    for (let i = 0; i < this.segments.length; i++) {
      const s = this.segments[i];
      if (targetDist <= s.length || i === this.segments.length - 1) {
        chosenIdx = i;
        chosenT = clamp(targetDist / s.length, 0.05, 0.95);
        break;
      }
      targetDist -= s.length;
    }
    const seg = this.segments[chosenIdx];
    const pos = this.evalSegment(seg, chosenT);
    return {
      pos,
      lineIndex: chosenIdx,
      t: chosenT,
      grounded: true,
      isRight,
      velAlong: 0,
      velY: 0,
      yawRad: seg.yawRad,
      jumpsLeft: 2,
    };
  }

  evalSegment(seg: RuntimeSegment, t: number): Vec3 {
    return {
      x: lerp(seg.start.x, seg.end.x, t),
      y: lerp(seg.start.y, seg.end.y, t),
      z: lerp(seg.start.z, seg.end.z, t),
    };
  }

  projectParam(seg: RuntimeSegment | undefined, p: Vec3): number {
    if (!seg) return 0;
    const vx = p.x - seg.start.x;
    const vy = p.y - seg.start.y;
    const vz = p.z - seg.start.z;
    const dot = vx * seg.dir.x + vy * seg.dir.y + vz * seg.dir.z;
    return clamp(dot / seg.length, 0, 1);
  }

  findNearestGround(p: Vec3): { lineIndex: number; t: number; pos: Vec3; dist: number } {
    let bestIdx = 0;
    let bestT = 0;
    let bestPos = { ...p };
    let bestDist = Infinity;
    for (let i = 0; i < this.segments.length; i++) {
      const s = this.segments[i];
      const t = this.projectParam(s, p);
      const q = this.evalSegment(s, t);
      const d = Math.hypot(p.x - q.x, (p.y - q.y) * 1.35, p.z - q.z);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
        bestT = t;
        bestPos = q;
      }
    }
    return { lineIndex: bestIdx, t: bestT, pos: bestPos, dist: bestDist };
  }

  // Move grounded body along connected 3D LineMap segments
  moveGrounded(body: LineBodyState, signedDist: number) {
    if (this.segments.length === 0) return;
    let rem = signedDist;
    let guard = 0;
    while (Math.abs(rem) > 0.0001 && guard++ < 8) {
      const seg = this.segments[body.lineIndex];
      if (!seg) break;
      const curDist = body.t * seg.length;
      const nextDist = curDist + rem;
      if (nextDist >= 0 && nextDist <= seg.length) {
        body.t = nextDist / seg.length;
        body.pos = this.evalSegment(seg, body.t);
        body.yawRad = seg.yawRad;
        break;
      } else if (nextDist > seg.length) {
        if (seg.nextLine >= 0 && this.segments[seg.nextLine]) {
          rem = nextDist - seg.length;
          body.lineIndex = seg.nextLine;
          body.t = 0;
          body.pos = { ...this.segments[body.lineIndex].start };
          body.yawRad = this.segments[body.lineIndex].yawRad;
        } else {
          // Check if there is an elevated/adjacent platform we walked off -> fall!
          const below = this.findSegmentBelow({ ...seg.end, y: seg.end.y - 2 }, body.lineIndex);
          if (below) {
            body.pos = { ...seg.end };
            body.grounded = false;
          } else {
            body.t = 1;
            body.pos = { ...seg.end };
            body.velAlong = 0;
          }
          break;
        }
      } else {
        if (seg.beforeLine >= 0 && this.segments[seg.beforeLine]) {
          rem = nextDist; // negative
          body.lineIndex = seg.beforeLine;
          body.t = 1;
          body.pos = { ...this.segments[body.lineIndex].end };
          body.yawRad = this.segments[body.lineIndex].yawRad;
        } else {
          const below = this.findSegmentBelow({ ...seg.start, y: seg.start.y - 2 }, body.lineIndex);
          if (below) {
            body.pos = { ...seg.start };
            body.grounded = false;
          } else {
            body.t = 0;
            body.pos = { ...seg.start };
            body.velAlong = 0;
          }
          break;
        }
      }
    }
  }

  private findSegmentBelow(p: Vec3, ignoreIdx = -1): { lineIndex: number; t: number; groundPos: Vec3 } | null {
    let best: { lineIndex: number; t: number; groundPos: Vec3 } | null = null;
    let bestY = -Infinity;
    for (let i = 0; i < this.segments.length; i++) {
      if (i === ignoreIdx) continue;
      const s = this.segments[i];
      const dx = s.end.x - s.start.x;
      const dz = s.end.z - s.start.z;
      const hlenSq = dx * dx + dz * dz;
      if (hlenSq < 1) continue;
      const t = ((p.x - s.start.x) * dx + (p.z - s.start.z) * dz) / hlenSq;
      if (t < -0.02 || t > 1.02) continue;
      const tc = clamp(t, 0, 1);
      const gp = this.evalSegment(s, tc);
      const lateralDist = Math.hypot(p.x - gp.x, p.z - gp.z);
      if (lateralDist < 85 && gp.y <= p.y + 18 && gp.y > bestY) {
        bestY = gp.y;
        best = { lineIndex: i, t: tc, groundPos: gp };
      }
    }
    return best;
  }

  stepPhysics(body: LineBodyState, dt: number, gravity = 2650, dropDown = false) {
    if (this.segments.length === 0) return;

    // Optional drop-through platform!
    if (body.grounded && dropDown) {
      const curSeg = this.segments[body.lineIndex];
      const lower = this.findSegmentBelow({ x: body.pos.x, y: body.pos.y - 12, z: body.pos.z }, body.lineIndex);
      if (curSeg && (curSeg.canDown || lower)) {
        body.grounded = false;
        body.pos.y -= 10;
        body.velY = -180;
      }
    }

    if (body.grounded) {
      this.moveGrounded(body, body.velAlong * dt);
      body.jumpsLeft = 2;
      body.velY = 0;
    } else {
      const refSeg = this.segments[body.lineIndex] ?? this.segments[0];
      const prevY = body.pos.y;
      body.pos.x += refSeg.horizDir.x * body.velAlong * dt;
      body.pos.z += refSeg.horizDir.z * body.velAlong * dt;
      body.velY -= gravity * dt;
      body.velY = Math.max(body.velY, -1950);
      body.pos.y += body.velY * dt;

      // Check landing on any segment crossed during descent!
      if (body.velY <= 0) {
        for (let i = 0; i < this.segments.length; i++) {
          const s = this.segments[i];
          if (dropDown && s.canDown) continue;
          const dx = s.end.x - s.start.x;
          const dz = s.end.z - s.start.z;
          const hlenSq = dx * dx + dz * dz;
          if (hlenSq < 1) continue;
          const t = ((body.pos.x - s.start.x) * dx + (body.pos.z - s.start.z) * dz) / hlenSq;
          if (t < -0.01 || t > 1.01) continue;
          const tc = clamp(t, 0, 1);
          const gp = this.evalSegment(s, tc);
          const lat = Math.hypot(body.pos.x - gp.x, body.pos.z - gp.z);
          if (lat < 95 && prevY >= gp.y - 16 && body.pos.y <= gp.y + 12) {
            body.lineIndex = i;
            body.t = tc;
            body.pos = gp;
            body.velY = 0;
            body.grounded = true;
            body.jumpsLeft = 2;
            body.yawRad = s.yawRad;
            break;
          }
        }
      }

      // Safety pit recovery if player falls deep off a floating island!
      if (body.pos.y < -900) {
        const snap = this.findNearestGround({ x: body.pos.x, y: 200, z: body.pos.z });
        body.lineIndex = snap.lineIndex;
        body.t = snap.t;
        body.pos = { ...snap.pos, y: snap.pos.y + 120 };
        body.velY = 0;
      }
    }
  }

  // Compute the perpendicular 2.5D curved-track 3D follow camera!
  computeSideCamera(body: LineBodyState, dist = 880, eyeLift = 185, targetLift = 95): { eye: Vec3; target: Vec3 } {
    const seg = this.segments[body.lineIndex] ?? this.segments[0];
    const hx = seg ? seg.horizDir.x : 1;
    const hz = seg ? seg.horizDir.z : 0;
    // Outward normal (+hz, 0, -hx) keeps +horizDir pointing +X right on screen in DirectX LH!
    const nx = hz;
    const nz = -hx;
    const target = { x: body.pos.x, y: body.pos.y + targetLift, z: body.pos.z };
    const eye = {
      x: body.pos.x + nx * dist,
      y: body.pos.y + eyeLift,
      z: body.pos.z + nz * dist,
    };
    return { eye, target };
  }
}
