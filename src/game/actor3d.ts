// Unified 3D Skinned Character / Monster / Boss Actor + 6-Hero Roster & Live Equipment Swapping!

import { AssetManager } from "../engine/assets.ts";
import { GpuSkinnedPart, Renderer3D } from "../engine/renderer3d.ts";
import {
  EquipBinding,
  SkeletalClip,
  SkeletonPose,
  bindEquipmentParts,
  mulDxInto,
} from "../formats/ksm.ts";
import { WeaponTraceDef } from "../formats/xfile.ts";
import {
  Mat4,
  Vec3,
  deg2rad,
  identity,
  mat4,
  rotateX,
  rotateY,
  rotateZ,
  scale,
  transformPoint,
  translate,
} from "../core/math.ts";

export type EquipSlot = "face" | "hair" | "upbody" | "lowbody" | "hand" | "foot" | "weapon" | "weaponB";

/** Weapon/accessory attachment spec. `bone` present ⇒ static bind-pose equip path (NPC weapons). */
export interface EquipSpec {
  file: string;
  bone?: string;
  rotDeg?: { x: number; y: number; z: number };
  scale?: number;
  traceStartBone?: string;
  traceEndBone?: string;
}

export type EquipSetMap = Partial<Record<EquipSlot, string | EquipSpec>>;

interface BoundPartEntry {
  slot: string;
  gpuPart: GpuSkinnedPart;
  palette: Float32Array;
  /** Static equip path: palette = pre × equipBinding.worldMat. */
  equipBinding?: EquipBinding;
  pre?: Float32Array;
}

// attachWorld = Scale × D3DXRotationYawPitchRoll(y,x,z) — same composition as
// buildKtdgMatrix (which mirrors KTDGMatrix.cpp:156 YawPitchRoll) with zero translation.
function equipAttachMatrix(out: Mat4, rot: { x: number; y: number; z: number }, s: number) {
  identity(out);
  rotateY(out, deg2rad(rot.y));
  rotateX(out, deg2rad(rot.x));
  rotateZ(out, deg2rad(rot.z));
  scale(out, s, s, s);
}

export class SkinnedActor3D {
  readonly assets: AssetManager;
  readonly renderer: Renderer3D;
  readonly pose: SkeletonPose;
  private boundParts: BoundPartEntry[] = [];
  private weaponTrace: WeaponTraceDef | null = null;
  // Static NPC-weapon equip attachments (spec/bone/attach per equipped binding).
  private equipSpecs: EquipSpec[] = [];
  private equipBindings: EquipBinding[] = [];
  private equipBones: number[] = [];
  private equipAttaches: Mat4[] = [];

  private curClip: SkeletalClip | undefined;
  private curTime = 0;
  private curLoop = true;
  private curSpeed = 1;

  private prevClip: SkeletalClip | undefined;
  private prevTime = 0;
  private prevLoop = true;
  private blendTimer = 0;
  private blendDuration = 0.1;

  readonly modelMatrix: Mat4 = mat4();
  slashTrail: { base: Vec3; tip: Vec3; age: number; maxAge: number }[] = [];
  recordSlash = false;

  constructor(
    assets: AssetManager,
    renderer: Renderer3D,
    primaryKsmName: string,
    extraMotionNames: string[] = [],
    equip?: EquipSetMap,
  ) {
    this.assets = assets;
    this.renderer = renderer;
    const baseKsm = assets.cloneKsm(primaryKsmName);
    if (!baseKsm) throw new Error(`Missing KSM: ${primaryKsmName}`);
    this.pose = new SkeletonPose(baseKsm);

    for (const extra of extraMotionNames) {
      const ek = assets.getKsm(extra);
      if (ek) this.pose.mergeClipsFrom(ek);
    }

    this.applyEquipment(equip ?? {});
    this.play("Wait", true, 1, 0);
  }

  private classifyEmbeddedSlot(partName: string): EquipSlot | "other" {
    const low = partName.toLowerCase();
    if (low.includes("face") || low.includes("head")) return "face";
    if (low.includes("hair")) return "hair";
    if (low.includes("upbody")) return "upbody";
    if (low.includes("lowbody") || low.includes("downbody")) return "lowbody";
    if (low.includes("right_hand") || (low.includes("hand") && !low.includes("left_hand"))) return "hand";
    if (low.includes("foot")) return "foot";
    return "other";
  }

  applyEquipment(equip: EquipSetMap) {
    this.boundParts = [];
    this.weaponTrace = null;
    this.equipSpecs = [];
    this.equipBindings = [];
    this.equipBones = [];
    this.equipAttaches = [];

    // 1. Include embedded KSM parts for any slot NOT overridden by external equipment (prevents z-fighting!)
    for (const ep of this.pose.ksm.parts) {
      const hasTex = ep.subsets.some((s) => s.textureName.length > 0);
      if (!hasTex) continue;
      const slot = this.classifyEmbeddedSlot(ep.name || ep.frameName);
      if (slot !== "other" && equip[slot]) continue;
      this.pose.bindMeshPart(ep);
      this.boundParts.push({
        slot,
        gpuPart: this.renderer.getSkinnedGpuPart(ep),
        palette: new Float32Array(Math.max(1, ep.bones.length) * 16),
      });
    }

    // 2. Attach external equipment parts (Face, Hair, UpBody, LowBody, Hand, Foot, Weapon)
    const slots: EquipSlot[] = ["face", "hair", "upbody", "lowbody", "hand", "foot", "weapon", "weaponB"];
    for (const slot of slots) {
      const raw = equip[slot];
      if (!raw) continue;
      const spec: EquipSpec = typeof raw === "string" ? { file: raw } : raw;
      const cloned = this.assets.cloneMeshForRig(spec.file);
      if (!cloned) continue;
      if (slot === "weapon" && cloned.weaponTrace) {
        this.weaponTrace = cloned.weaponTrace;
      }

      if (spec.bone) {
        // Static bind-pose NPC-weapon path (X2GUNPC: matScale × matRot × attachBone.combineMatrix).
        const binding = this.buildEquipBinding(spec);
        if (!binding) continue;
        this.equipSpecs.push(spec);
        this.equipBindings.push(binding);
        this.equipBones.push(this.resolveActorBone(spec.bone));
        this.equipAttaches.push(mat4());
        let partIdx = 0;
        for (const p of cloned.parts) {
          this.boundParts.push({
            slot,
            gpuPart: this.renderer.getSkinnedGpuPart(p),
            palette: new Float32Array(Math.max(1, p.bones.length) * 16),
            equipBinding: binding,
            pre: binding.pre[partIdx],
          });
          partIdx++;
        }
        continue;
      }

      // Player path: follow the animated hand via the shared skeleton palette.
      for (const p of cloned.parts) {
        this.pose.bindMeshPart(p);
        this.boundParts.push({
          slot,
          gpuPart: this.renderer.getSkinnedGpuPart(p),
          palette: new Float32Array(Math.max(1, p.bones.length) * 16),
        });
      }
    }
  }

  /** Parse the weapon file and build its static bind skeleton binding. */
  private buildEquipBinding(spec: EquipSpec): EquipBinding | null {
    const model = this.assets.getMesh(spec.file);
    if (!model) return null;
    return bindEquipmentParts(model, null, {
      traceStartName: spec.traceStartBone,
      traceEndName: spec.traceEndBone,
    });
  }

  private resolveActorBone(name: string): number {
    const idx = this.pose.ksm.boneIndexByName.get(name.toLowerCase());
    if (idx !== undefined) return idx;
    const alt = this.pose.ksm.boneIndexByName.get("dummy1_rhand");
    return alt ?? 0;
  }

  findClip(...candidates: string[]): SkeletalClip | undefined {
    for (const c of candidates) {
      const hit = this.pose.ksm.clips.get(c.toLowerCase());
      if (hit) return hit;
    }
    return undefined;
  }

  play(clipNames: string | string[], loop = true, speed = 1, blendSec = 0.08, forceRestart = false) {
    const list = Array.isArray(clipNames) ? clipNames : [clipNames];
    const next = this.findClip(...list) ?? this.findClip("Wait", "Wait1", "Wait3", "LobbyWait") ?? this.pose.ksm.clipList[0];
    if (!next) return;
    if (!forceRestart && this.curClip === next && this.curLoop === loop) {
      this.curSpeed = speed;
      return;
    }
    if (this.curClip && blendSec > 0.005) {
      this.prevClip = this.curClip;
      this.prevTime = this.curTime;
      this.prevLoop = this.curLoop;
      this.blendDuration = blendSec;
      this.blendTimer = blendSec;
    } else {
      this.blendTimer = 0;
    }
    this.curClip = next;
    this.curTime = 0;
    this.curLoop = loop;
    this.curSpeed = speed;
  }

  isFinished(): boolean {
    if (!this.curClip || this.curLoop) return false;
    return this.curTime >= this.curClip.durationSec - 0.02;
  }

  getCurrentClipProgress(): number {
    if (!this.curClip || this.curClip.durationSec <= 0) return 0;
    return Math.min(1, this.curTime / this.curClip.durationSec);
  }

  getCurrentClipDuration(): number {
    return this.curClip?.durationSec ?? 0.5;
  }

  update(
    dt: number,
    worldPos: Vec3,
    yawRad: number,
    unitScale = 1.0,
    lockRootXZ = true,
  ) {
    this.curTime += dt * this.curSpeed;
    let blend = 0;
    if (this.blendTimer > 0) {
      this.blendTimer = Math.max(0, this.blendTimer - dt);
      this.prevTime += dt;
      blend = this.blendDuration > 0 ? this.blendTimer / this.blendDuration : 0;
    }

    this.pose.evaluate(
      this.curClip,
      this.curTime,
      this.curLoop,
      this.prevClip,
      this.prevTime,
      this.prevLoop,
      blend,
      lockRootXZ,
    );

    identity(this.modelMatrix);
    translate(this.modelMatrix, worldPos.x, worldPos.y, worldPos.z);
    rotateY(this.modelMatrix, yawRad);
    scale(this.modelMatrix, unitScale, unitScale, unitScale);

    // NPC weapon attachments: attachWorld = Scale×Rot(YawPitchRoll); combine = attach × actorBoneWorld.
    for (let s = 0; s < this.equipBindings.length; s++) {
      const spec = this.equipSpecs[s];
      equipAttachMatrix(this.equipAttaches[s], spec.rotDeg ?? { x: 0, y: 0, z: 0 }, spec.scale ?? 1);
      const boneIdx = this.equipBones[s];
      const actorBone = this.pose.worldMats[boneIdx] ?? this.pose.worldMats[0];
      mulDxInto(this.equipBindings[s].worldMat, this.equipAttaches[s], actorBone);
    }

    for (const bp of this.boundParts) {
      if (bp.equipBinding && bp.pre) {
        const n = bp.palette.length / 16;
        for (let m = 0; m < n; m++) {
          mulDxInto(
            bp.palette.subarray(m * 16, m * 16 + 16),
            bp.pre.subarray(m * 16, m * 16 + 16),
            bp.equipBinding.worldMat,
          );
        }
      } else {
        this.pose.fillSkinPalette(bp.gpuPart.part, bp.palette);
      }
    }

    // Age existing slash trail & append fresh weapon blade sample if swinging!
    const maxAge = 0.20;
    for (const s of this.slashTrail) s.age += dt;
    this.slashTrail = this.slashTrail.filter((s) => s.age < s.maxAge);

    if (this.recordSlash) {
      const sample = this.computeWeaponWorldSegment();
      if (sample) {
        // Subdivide with previous sample so fast swings produce silky-smooth curved ribbons!
        const prev = this.slashTrail[this.slashTrail.length - 1];
        if (prev) {
          const midBase = {
            x: (prev.base.x + sample.base.x) * 0.5,
            y: (prev.base.y + sample.base.y) * 0.5,
            z: (prev.base.z + sample.base.z) * 0.5,
          };
          const midTip = {
            x: (prev.tip.x + sample.tip.x) * 0.5,
            y: (prev.tip.y + sample.tip.y) * 0.5,
            z: (prev.tip.z + sample.tip.z) * 0.5,
          };
          this.slashTrail.push({ base: midBase, tip: midTip, age: dt * 0.5, maxAge });
        }
        this.slashTrail.push({ base: sample.base, tip: sample.tip, age: 0, maxAge });
      }
    }
  }

  private computeWeaponWorldSegment(): { base: Vec3; tip: Vec3 } | null {
    // NPC weapon: trace bind worlds folded with the attach combine (worldMat).
    if (this.equipBindings.length > 0) {
      const b = this.equipBindings[0];
      if (b.traceStart0 && b.traceEnd0) {
        const seg = (m0: Float32Array): Vec3 => {
          const w = new Float32Array(16);
          mulDxInto(w, m0, b.worldMat);
          return transformPoint(this.modelMatrix, { x: w[12], y: w[13], z: w[14] });
        };
        return { base: seg(b.traceStart0), tip: seg(b.traceEnd0) };
      }
      return null;
    }
    const boneName = this.weaponTrace?.parentBoneName ?? "Dummy1_Rhand";
    const bIdx =
      this.pose.ksm.boneIndexByName.get(boneName.toLowerCase()) ??
      this.pose.ksm.boneIndexByName.get("bip01_r_hand");
    if (bIdx === undefined) return null;
    const bm = this.pose.worldMats[bIdx];
    const sL = this.weaponTrace?.startLocal ?? [0, 0, -25];
    const eL = this.weaponTrace?.endLocal ?? [0, 0, -135];

    const toCharSpace = (l: [number, number, number]): Vec3 => ({
      x: l[0] * bm[0] + l[1] * bm[4] + l[2] * bm[8] + bm[12],
      y: l[0] * bm[1] + l[1] * bm[5] + l[2] * bm[9] + bm[13],
      z: l[0] * bm[2] + l[1] * bm[6] + l[2] * bm[10] + bm[14],
    });

    return {
      base: transformPoint(this.modelMatrix, toCharSpace(sL)),
      tip: transformPoint(this.modelMatrix, toCharSpace(eL)),
    };
  }

  submit(
    rimColor: [number, number, number, number] = [0.18, 0.25, 0.42, 0],
    outlineWidth = 1.05,
    brightness = 1.0,
    slashColor: [number, number, number, number] = [1.0, 0.36, 0.18, 0.92],
  ) {
    for (const bp of this.boundParts) {
      this.renderer.submitSkinned({
        gpuPart: bp.gpuPart,
        model: this.modelMatrix,
        bonePalette: bp.palette,
        rimColor,
        outlineWidth,
        brightness,
      });
    }
    if (this.slashTrail.length >= 2) {
      this.renderer.addSlashRibbon(this.slashTrail, slashColor);
    }
  }
}

// ---- Playable 6-Hero Roster & Elsword Live Equipment Sets ----

export type SkillVfxKind = "slash_wave" | "thrust_rush" | "flame_geyser" | "astral_storm" | "lightning_burst" | "phoenix_arrow";

export interface SkillDef {
  keyLabel: "A" | "S" | "D" | "C";
  nameZh: string;
  nameEn: string;
  mpCost: number;
  cooldown: number;
  damageMult: number;
  hits: number;
  range: number;
  clip: string[];
  vfx: SkillVfxKind;
  color: [number, number, number, number];
  iconTex?: string;
}

export interface HeroDef {
  id: string;
  nameZh: string;
  nameEn: string;
  classZh: string;
  classEn: string;
  accentHex: string;
  slashColor: [number, number, number, number];
  cutInTex: string;
  primaryKsm: string;
  extraKsms: string[];
  lobbyReadyClips: string[];
  lobbyWaitClips: string[];
  comboZ: string[][];
  comboX: string[][];
  dashAttackZ: string[];
  dashAttackX: string[];
  jumpAttackZ: string[];
  defaultEquip: EquipSetMap;
  baseHp: number;
  baseAtk: number;
  moveSpeed: number;
  descZh: string;
  skills: [SkillDef, SkillDef, SkillDef, SkillDef];
}

export interface AvatarPreset {
  id: string;
  nameZh: string;
  nameEn: string;
  bonusAtk: number;
  bonusHp: number;
  cutInTex: string;
  slashColor: [number, number, number, number];
  equip: EquipSetMap;
}

export const ELSWORD_AVATAR_PRESETS: AvatarPreset[] = [
  {
    id: "basic",
    nameZh: "紅髮冒險者初始套裝",
    nameEn: "Ruben Adventurer Set",
    bonusAtk: 0,
    bonusHp: 0,
    cutInTex: "HQ_CutIn_Elsword_1.dds",
    slashColor: [1.0, 0.38, 0.14, 0.95],
    equip: {
      face: "Mesh_Elsword_Basic_Face_Sorted.X",
      hair: "Mesh_Elsword_Basic_Hair_Sorted.X",
      upbody: "Mesh_Elsword_Basic_UpBody_Sorted.X",
      lowbody: "Mesh_Elsword_Basic_LowBody_Sorted.X",
      hand: "Mesh_Elsword_Basic_Hand_Sorted.X",
      foot: "Mesh_Elsword_Basic_Foot_Sorted.X",
      weapon: "Mesh_Elsword_Basic_Weapon.X",
    },
  },
  {
    id: "lk_promo",
    nameZh: "領主騎士二轉晉級套裝",
    nameEn: "Lord Knight Promo Avatar",
    bonusAtk: 140,
    bonusHp: 900,
    cutInTex: "HQ_CutIn_Elsword_LK_1.dds",
    slashColor: [0.25, 0.72, 1.0, 0.95],
    equip: {
      face: "Mesh_Elsword_ELK_Basic_Face_Sorted.X",
      hair: "Mesh_Elsword_ELK_Base_Hair_Sorted.X",
      upbody: "Mesh_Elsword_ELK_CASH_Upbody_Sorted.X",
      lowbody: "Mesh_Elsword_ELK_CASH_Lowbody_Sorted.X",
      hand: "Mesh_Elsword_ELK_CASH_Hand_Sorted.X",
      foot: "Mesh_Elsword_ELK_CASH_Foot_Sorted.X",
      weapon: "Mesh_Elsword_ELK_Cash_Weapon_Sorted.X",
    },
  },
  {
    id: "rs_promo",
    nameZh: "符文殺手二轉晉級套裝",
    nameEn: "Rune Slayer Promo Avatar",
    bonusAtk: 165,
    bonusHp: 750,
    cutInTex: "HQ_CutIn_Elsword_RS_1.dds",
    slashColor: [0.68, 0.36, 1.0, 0.95],
    equip: {
      face: "Mesh_Elsword_Basic_Face_Sorted.X",
      hair: "Mesh_Elsword_ERS_Base_Hair_Sorted.X",
      upbody: "Mesh_Elsword_ERS_Cash_Upbody_Sorted.X",
      lowbody: "Mesh_Elsword_ERS_Cash_Lowbody_Sorted.X",
      hand: "Mesh_Elsword_ERS_Cash_Hand_Sorted.X",
      foot: "Mesh_Elsword_ERS_Cash_Foot_Sorted.X",
      weapon: "Mesh_Elsword_ERS_Cash_Weapon_Sorted.X",
    },
  },
  {
    id: "dragon_lk",
    nameZh: "領主鎧甲 · 遠古魔龍巨劍",
    nameEn: "Dragon Slayer Greatsword",
    bonusAtk: 240,
    bonusHp: 1200,
    cutInTex: "HQ_CutIn_Elsword_LK_1.dds",
    slashColor: [1.0, 0.22, 0.28, 0.98],
    equip: {
      face: "Mesh_Elsword_ELK_Basic_Face_Sorted.X",
      hair: "Mesh_Elsword_ELK_Base_Hair_Sorted.X",
      upbody: "Mesh_Elsword_ELK_CASH_Upbody_Sorted.X",
      lowbody: "Mesh_Elsword_ELK_CASH_Lowbody_Sorted.X",
      hand: "Mesh_Elsword_ELK_CASH_Hand_Sorted.X",
      foot: "Mesh_Elsword_ELK_CASH_Foot_Sorted.X",
      weapon: "MESH_ELSWORD_DRAGON_WEAPON_Sorted.X",
    },
  },
];

export const HERO_ROSTER: HeroDef[] = [
  {
    id: "elsword",
    nameZh: "艾索德",
    nameEn: "ELSWORD",
    classZh: "劍士 · Swordman",
    classEn: "Swordman / Lord Knight",
    accentHex: "#ef4444",
    slashColor: [1.0, 0.38, 0.14, 0.95],
    cutInTex: "HQ_CutIn_Elsword_1.dds",
    primaryKsm: "Motion_Elsword_SwordMan.x",
    extraKsms: ["Motion_Elsword_Common.x", "Motion_Elsword_Lobby.x"],
    lobbyReadyClips: ["LobbyReadyAction", "LK_LobbyReadyAction"],
    lobbyWaitClips: ["LobbyWait1", "LobbyWait"],
    comboZ: [["ComboZ1"], ["ComboZ2"], ["ComboZ3"], ["ComboZ4"]],
    comboX: [["ComboX1"], ["ComboX2"], ["ComboX3"]],
    dashAttackZ: ["DashComboZ1"],
    dashAttackX: ["DashAttackX"],
    jumpAttackZ: ["JumpAttackZ"],
    defaultEquip: ELSWORD_AVATAR_PRESETS[0].equip,
    baseHp: 3800,
    baseAtk: 310,
    moveSpeed: 470,
    descZh: "近戰大劍豪傑！擅長霸體突進、烈焰斬擊與爆發火山「烈焰斬 / 三重烈焰」。可在背包即時換裝領主騎士與符文殺手晉級套！",
    skills: [
      {
        keyLabel: "A",
        nameZh: "致命斬擊",
        nameEn: "Mega Slash",
        mpCost: 70,
        cooldown: 4.5,
        damageMult: 2.9,
        hits: 2,
        range: 290,
        clip: ["SP1a_MegaSlash"],
        vfx: "slash_wave",
        color: [1.0, 0.42, 0.14, 0.95],
        iconTex: "DLG_SKILL_ElswordActive_01.tga",
      },
      {
        keyLabel: "S",
        nameZh: "突擊斬",
        nameEn: "Assault Slash",
        mpCost: 100,
        cooldown: 6.0,
        damageMult: 1.35,
        hits: 5,
        range: 340,
        clip: ["SP1a_AssaultSlash"],
        vfx: "thrust_rush",
        color: [0.32, 0.80, 1.0, 0.95],
        iconTex: "DLG_SKILL_ElswordActive_02.tga",
      },
      {
        keyLabel: "D",
        nameZh: "烈焰斬 · 三重噴發",
        nameEn: "Triple Geyser",
        mpCost: 180,
        cooldown: 9.0,
        damageMult: 1.85,
        hits: 6,
        range: 430,
        clip: ["SP2a_FlameGeyser"],
        vfx: "flame_geyser",
        color: [1.0, 0.30, 0.08, 0.98],
        iconTex: "DLG_SKILL_ElswordActive_03.tga",
      },
      {
        keyLabel: "C",
        nameZh: "雙重斬 · 無盡之刃",
        nameEn: "Double Slash",
        mpCost: 250,
        cooldown: 13.0,
        damageMult: 2.35,
        hits: 7,
        range: 460,
        clip: ["SI_SA_ESK_DOUBLE_SLASH", "SI_SA_ELK_SONIC_BLADE"],
        vfx: "astral_storm",
        color: [1.0, 0.78, 0.20, 0.98],
        iconTex: "DLG_SKILL_ElswordActive_04.tga",
      },
    ],
  },
  {
    id: "elesis",
    nameZh: "愛利西斯",
    nameEn: "ELESIS",
    classZh: "自由騎士 · Free Knight",
    classEn: "2014 Flagship · Free Knight",
    accentHex: "#dc2626",
    slashColor: [1.0, 0.16, 0.28, 0.96],
    cutInTex: "HQ_CutIn_Elesis.dds",
    primaryKsm: "Motion_EL.x",
    extraKsms: ["Motion_EL_Common.x", "Motion_EL_Lobby.x"],
    lobbyReadyClips: ["LobbyReadyAction", "LobbyWait"],
    lobbyWaitClips: ["LobbyWait", "Wait"],
    comboZ: [["Combo_Z"], ["Combo_ZZ"], ["Combo_ZZZ"], ["Combo_ZZZZ"]],
    comboX: [["Combo_X"], ["Combo_XX"], ["Combo_XXX"]],
    dashAttackZ: ["Dash_Combo_Z"],
    dashAttackX: ["Dash_Combo_X"],
    jumpAttackZ: ["JumpAttackZ"],
    defaultEquip: {
      face: "Mesh_EL_Basic_Face_Sorted.X",
      hair: "Mesh_EL_Basic_Hair_Sorted.X",
      upbody: "Mesh_EL_Basic_Upbody_Sorted.X",
      lowbody: "Mesh_EL_Basic_Lowbody_Sorted.X",
      hand: "Mesh_EL_Basic_Hand_Sorted.X",
      foot: "Mesh_EL_Basic_Foot_Sorted.X",
      weapon: "Mesh_EL_Basic_Weapon_Sorted.X",
    },
    baseHp: 3900,
    baseAtk: 335,
    moveSpeed: 495,
    descZh: "2014 港版看板女劍士！艾索德的姊姊，疾風與紅蓮雙修，擁有極速突進與毀滅性的無盡之刃。",
    skills: [
      {
        keyLabel: "A",
        nameZh: "紅蓮致命斬",
        nameEn: "Crimson Mega Slash",
        mpCost: 70,
        cooldown: 4.5,
        damageMult: 3.0,
        hits: 2,
        range: 300,
        clip: ["SI_A_EL_MEGA_SLASH"],
        vfx: "slash_wave",
        color: [1.0, 0.18, 0.30, 0.95],
      },
      {
        keyLabel: "S",
        nameZh: "狂野衝擊波",
        nameEn: "Wild Shock",
        mpCost: 110,
        cooldown: 6.5,
        damageMult: 1.6,
        hits: 4,
        range: 410,
        clip: ["SI_SA_EL_WILD_SHOCK"],
        vfx: "phoenix_arrow",
        color: [1.0, 0.32, 0.12, 0.95],
      },
      {
        keyLabel: "D",
        nameZh: "爆裂紅蓮柱",
        nameEn: "Power Burster",
        mpCost: 180,
        cooldown: 9.0,
        damageMult: 1.95,
        hits: 6,
        range: 430,
        clip: ["SI_SA_EL_POWER_BURSTER"],
        vfx: "flame_geyser",
        color: [1.0, 0.14, 0.22, 0.98],
      },
      {
        keyLabel: "C",
        nameZh: "極限無盡之刃",
        nameEn: "Unlimited Blade",
        mpCost: 250,
        cooldown: 13.0,
        damageMult: 2.4,
        hits: 8,
        range: 460,
        clip: ["SI_SA_EL_UNLIMITED_BLADE"],
        vfx: "astral_storm",
        color: [1.0, 0.25, 0.45, 0.98],
      },
    ],
  },
  {
    id: "aisha",
    nameZh: "愛莎",
    nameEn: "AISHA",
    classZh: "魔法師 · Magician",
    classEn: "Elemental Magician",
    accentHex: "#a855f7",
    slashColor: [0.76, 0.36, 1.0, 0.92],
    cutInTex: "HQ_CutIn_Aisha_1.dds",
    primaryKsm: "Motion_Arme.x",
    extraKsms: ["Motion_Arme_Common.x", "Motion_Arme_Lobby.x"],
    lobbyReadyClips: ["LobbyReadyAction"],
    lobbyWaitClips: ["LobbyWait1", "LobbyWait"],
    comboZ: [["ComboZ1"], ["ComboZ2"], ["ComboZ3"]],
    comboX: [["ComboX1"], ["ComboX2"], ["ComboX3"]],
    dashAttackZ: ["DashComboZ1"],
    dashAttackX: ["DashAttackX"],
    jumpAttackZ: ["JumpAttackZ"],
    defaultEquip: {
      face: "Mesh_Arme_Basic_Face_Sorted.X",
      hair: "Mesh_Arme_Basic_Hair_Sorted.X",
      upbody: "Mesh_Arme_Basic_UpBody_Sorted.X",
      lowbody: "Mesh_Arme_Basic_Lowbody_Sorted.X",
      hand: "Mesh_Arme_Basic_Hand_Sorted.X",
      foot: "Mesh_Arme_Basic_Foot_Sorted.X",
      weapon: "Mesh_Arme_Basic_Weapon_Wand.X",
    },
    baseHp: 3200,
    baseAtk: 350,
    moveSpeed: 455,
    descZh: "天才元素魔法師！以連環火球、落雷術與大範圍「隕石召喚」轟炸整片戰場。",
    skills: [
      {
        keyLabel: "A",
        nameZh: "連環火球",
        nameEn: "Chain Fireball",
        mpCost: 75,
        cooldown: 4.5,
        damageMult: 1.5,
        hits: 4,
        range: 420,
        clip: ["SP1a_ChainFireBall"],
        vfx: "phoenix_arrow",
        color: [1.0, 0.46, 0.12, 0.95],
      },
      {
        keyLabel: "S",
        nameZh: "烈風螺旋",
        nameEn: "Gust Screw",
        mpCost: 120,
        cooldown: 6.5,
        damageMult: 1.65,
        hits: 5,
        range: 340,
        clip: ["SP2a_GustScrew"],
        vfx: "flame_geyser",
        color: [0.65, 0.42, 1.0, 0.95],
      },
      {
        keyLabel: "D",
        nameZh: "連鎖閃電",
        nameEn: "Lightning Bolt",
        mpCost: 180,
        cooldown: 9.0,
        damageMult: 1.9,
        hits: 6,
        range: 460,
        clip: ["SP2a_LightningBolts"],
        vfx: "lightning_burst",
        color: [0.45, 0.85, 1.0, 0.98],
      },
      {
        keyLabel: "C",
        nameZh: "隕石召喚",
        nameEn: "Meteor Call",
        mpCost: 260,
        cooldown: 13.5,
        damageMult: 2.55,
        hits: 7,
        range: 520,
        clip: ["SP3a_MeteoCall"],
        vfx: "astral_storm",
        color: [1.0, 0.34, 0.65, 0.98],
      },
    ],
  },
  {
    id: "rena",
    nameZh: "蕾娜",
    nameEn: "RENA",
    classZh: "弓箭手 · Combat Ranger",
    classEn: "Elven Ranger",
    accentHex: "#22c55e",
    slashColor: [0.35, 1.0, 0.48, 0.92],
    cutInTex: "HQ_CutIn_Rena_Wind_Sneaker_1.dds",
    primaryKsm: "Motion_Lire.x",
    extraKsms: ["Motion_Lire_Common.x", "Motion_Lire_Lobby.x"],
    lobbyReadyClips: ["LobbyReadyAction"],
    lobbyWaitClips: ["LobbyWait1", "LobbyWait"],
    comboZ: [["ComboZ1"], ["ComboZ2"], ["ComboZ3"], ["ComboZ4"]],
    comboX: [["ComboX1"], ["ComboX2"], ["ComboX3"]],
    dashAttackZ: ["DashComboZ1"],
    dashAttackX: ["DashAttackX"],
    jumpAttackZ: ["JumpAttackZ"],
    defaultEquip: {
      face: "Mesh_Lire_Basic_Face_Sorted.X",
      hair: "Mesh_Lire_Basic_Hair_Sorted.X",
      upbody: "Mesh_Lire_Basic_UpBody_Sorted.X",
      lowbody: "Mesh_Lire_Basic_LowBody_Sorted.X",
      hand: "Mesh_Lire_Basic_Hand_Sorted.X",
      foot: "Mesh_Lire_Basic_Foot_Sorted.X",
      weapon: "Mesh_Lire_Basic_Weapon_Long_Bow.X",
    },
    baseHp: 3400,
    baseAtk: 325,
    moveSpeed: 505,
    descZh: "精靈族神射手！輕盈二段跳與體術踢擊兼具，必殺技「鳳凰衝擊」橫掃全場直線敵群。",
    skills: [
      {
        keyLabel: "A",
        nameZh: "貫穿之箭",
        nameEn: "Rail Stinger",
        mpCost: 70,
        cooldown: 4.5,
        damageMult: 2.8,
        hits: 2,
        range: 540,
        clip: ["SP1a_PierceArrow"],
        vfx: "phoenix_arrow",
        color: [0.35, 1.0, 0.55, 0.95],
      },
      {
        keyLabel: "S",
        nameZh: "突襲連環踢",
        nameEn: "Assault Kick",
        mpCost: 100,
        cooldown: 6.0,
        damageMult: 1.5,
        hits: 4,
        range: 310,
        clip: ["SP1a_AssaultKick"],
        vfx: "thrust_rush",
        color: [0.52, 1.0, 0.35, 0.95],
      },
      {
        keyLabel: "D",
        nameZh: "完美風暴",
        nameEn: "Perfect Storm",
        mpCost: 180,
        cooldown: 9.0,
        damageMult: 1.85,
        hits: 6,
        range: 420,
        clip: ["SP2a_PerfectStorm"],
        vfx: "flame_geyser",
        color: [0.30, 0.98, 0.68, 0.98],
      },
      {
        keyLabel: "C",
        nameZh: "鳳凰衝擊",
        nameEn: "Phoenix Strike",
        mpCost: 250,
        cooldown: 13.0,
        damageMult: 2.5,
        hits: 7,
        range: 620,
        clip: ["SP3a_StrafePhoenix"],
        vfx: "astral_storm",
        color: [1.0, 0.55, 0.16, 0.98],
      },
    ],
  },
  {
    id: "raven",
    nameZh: "雷文",
    nameEn: "RAVEN",
    classZh: "掠奪者 · Blade Taker",
    classEn: "Nasod Arm Mercenary",
    accentHex: "#f59e0b",
    slashColor: [1.0, 0.65, 0.18, 0.95],
    cutInTex: "HQ_CutIn_Raven_1.dds",
    primaryKsm: "Motion_Raven.x",
    extraKsms: ["Motion_Raven_Common.x", "Motion_Raven_Lobby.x"],
    lobbyReadyClips: ["LobbyReadyAction"],
    lobbyWaitClips: ["LobbyWait2", "LobbyWait"],
    comboZ: [["ComboZ1"], ["ComboZ2"], ["ComboZ3"], ["ComboZ4"]],
    comboX: [["ComboX1"], ["ComboX2"], ["ComboX3"]],
    dashAttackZ: ["DashComboZ1"],
    dashAttackX: ["DashAttackX"],
    jumpAttackZ: ["JumpAttackZ"],
    defaultEquip: {
      hair: "Mesh_Raven_WT_Base_Hair_Sorted.X",
      upbody: "Mesh_Raven_Basic_Upbody_Sorted.X",
      lowbody: "Mesh_Raven_Basic_Lowbody_Sorted.X",
      hand: "Mesh_Raven_Basic_Right_Hand_Sorted.X",
      foot: "Mesh_Raven_Basic_Foot_Sorted.X",
      weapon: "Mesh_Raven_Base_Weapon_Sorted.X",
    },
    baseHp: 3700,
    baseAtk: 345,
    moveSpeed: 500,
    descZh: "克勞爾傭兵團長！左手納斯德機械臂爆裂轟擊搭配右手超高速刀術「七重爆裂」。",
    skills: [
      {
        keyLabel: "A",
        nameZh: "極限加農砲",
        nameEn: "Maximum Cannon",
        mpCost: 75,
        cooldown: 4.5,
        damageMult: 2.9,
        hits: 2,
        range: 310,
        clip: ["SP1a_MaximumCanon"],
        vfx: "slash_wave",
        color: [1.0, 0.58, 0.16, 0.95],
      },
      {
        keyLabel: "S",
        nameZh: "強力突擊",
        nameEn: "Power Assault",
        mpCost: 110,
        cooldown: 6.5,
        damageMult: 1.5,
        hits: 5,
        range: 360,
        clip: ["SP2a_PowerAssault"],
        vfx: "thrust_rush",
        color: [1.0, 0.42, 0.14, 0.95],
      },
      {
        keyLabel: "D",
        nameZh: "加農之刃",
        nameEn: "Cannon Blade",
        mpCost: 180,
        cooldown: 9.0,
        damageMult: 1.9,
        hits: 6,
        range: 460,
        clip: ["SP2a_CanonBlade"],
        vfx: "flame_geyser",
        color: [1.0, 0.52, 0.12, 0.98],
      },
      {
        keyLabel: "C",
        nameZh: "七重爆裂",
        nameEn: "Seven Burst",
        mpCost: 260,
        cooldown: 13.5,
        damageMult: 2.45,
        hits: 7,
        range: 480,
        clip: ["SP3a_SevenBurst"],
        vfx: "astral_storm",
        color: [1.0, 0.72, 0.22, 0.98],
      },
    ],
  },
  {
    id: "eve",
    nameZh: "伊芙",
    nameEn: "EVE",
    classZh: "納斯德女王 · Another Code",
    classEn: "Queen of Nasods",
    accentHex: "#ec4899",
    slashColor: [1.0, 0.48, 0.85, 0.94],
    cutInTex: "HQ_CutIn_Eve_1.dds",
    primaryKsm: "Motion_EVE.x",
    extraKsms: ["Motion_EVE_Common.x", "Motion_EVE_Lobby.x"],
    lobbyReadyClips: ["LobbyReadyAction"],
    lobbyWaitClips: ["LobbyWait1", "LobbyWait"],
    comboZ: [["ComboZ1"], ["ComboZ2"], ["ComboZ3"], ["ComboZ4"]],
    comboX: [["ComboX1"], ["ComboX2"], ["ComboX3"]],
    dashAttackZ: ["DashAttackZ"],
    dashAttackX: ["DashAttackX"],
    jumpAttackZ: ["JumpAttackZ"],
    defaultEquip: {
      hair: "Mesh_Eve_NS_Base_Hair_Sorted.X",
      upbody: "Mesh_Eve_Basic_UpBody_Sorted.X",
      lowbody: "Mesh_Eve_Basic_LowBody_Sorted.X",
      hand: "Mesh_Eve_Basic_Hand_Sorted.X",
      foot: "Mesh_Eve_Basic_Foot_Sorted.X",
      weapon: "Mesh_Eve_Basic_Weapon_Sorted_A.X",
      weaponB: "Mesh_Eve_Basic_Weapon_Sorted_B.X",
    },
    baseHp: 3350,
    baseAtk: 340,
    moveSpeed: 480,
    descZh: "納斯德王族少女！操控莫比與拉比核心進行電磁砲擊、次元守衛召喚與「黑洞生成」。",
    skills: [
      {
        keyLabel: "A",
        nameZh: "幻影衝擊",
        nameEn: "Illusion Strike",
        mpCost: 75,
        cooldown: 4.5,
        damageMult: 1.5,
        hits: 4,
        range: 320,
        clip: ["SP1a_IllusionStrike"],
        vfx: "lightning_burst",
        color: [1.0, 0.45, 0.86, 0.95],
      },
      {
        keyLabel: "S",
        nameZh: "幻影刺針",
        nameEn: "Illusion Stinger",
        mpCost: 120,
        cooldown: 6.5,
        damageMult: 1.65,
        hits: 5,
        range: 420,
        clip: ["SP2a_IllusionStinger"],
        vfx: "thrust_rush",
        color: [0.45, 0.88, 1.0, 0.95],
      },
      {
        keyLabel: "D",
        nameZh: "次元之門 · 守衛",
        nameEn: "Dimension Link",
        mpCost: 190,
        cooldown: 9.5,
        damageMult: 1.9,
        hits: 6,
        range: 500,
        clip: ["SP3a_DimensionLinkGuardian"],
        vfx: "phoenix_arrow",
        color: [0.42, 0.86, 1.0, 0.98],
      },
      {
        keyLabel: "C",
        nameZh: "黑洞生成",
        nameEn: "Generate Black Hole",
        mpCost: 260,
        cooldown: 14.0,
        damageMult: 2.55,
        hits: 8,
        range: 500,
        clip: ["SP3a_GenerateBlackHole"],
        vfx: "astral_storm",
        color: [0.85, 0.35, 1.0, 0.98],
      },
    ],
  },
];
