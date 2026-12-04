// 3D Elsword Action Combat, Skill VFX, Ruben Monster/Boss AI & Stage Encounter Controller

import { AssetManager } from "../engine/assets.ts";
import { AudioManager } from "../engine/audio.ts";
import { Renderer3D } from "../engine/renderer3d.ts";
import { Input } from "../core/input.ts";
import { Vec3, clamp, lerp } from "../core/math.ts";
import { LineBodyState, LineMapRuntime } from "./linemap.ts";
import { bankComboScore } from "./dungeon_progress.ts";
import {
  ELSWORD_AVATAR_PRESETS,
  EquipSetMap,
  HERO_ROSTER,
  HeroDef,
  SkinnedActor3D,
  SkillDef,
} from "./actor3d.ts";

export interface FloatingDamage {
  worldPos: Vec3;
  amount: number;
  crit: boolean;
  isPlayerHurt: boolean;
  isHeal?: boolean;
  age: number;
  maxAge: number;
}

export interface ActiveVfxInstance {
  kind: SkillDef["vfx"] | "hit_spark" | "dash_ring" | "awaken_burst" | "boss_slam";
  origin: Vec3;
  dirSign: number;
  horizDir: Vec3;
  color: [number, number, number, number];
  age: number;
  duration: number;
}

export interface LootDrop3D {
  pos: Vec3;
  velY: number;
  groundY: number;
  kind: "ed" | "hp_orb" | "mp_orb";
  amount: number;
  age: number;
  collected: boolean;
}

export interface MonsterArchetype {
  id: string;
  nameZh: string;
  nameEn: string;
  ksm: string;
  weapon?: string;
  /** Attachment bone on the monster skeleton (lua WEAPON_BONE_NAME). */
  weaponBone?: string;
  /** Attachment rotation in degrees (lua WEAPON_ROTAION_X/Y/Z). */
  weaponRotDeg?: { x: number; y: number; z: number };
  /** Uniform attachment scale (lua WEAPON_SCALE_*). */
  weaponScale?: number;
  /** Slash-trace bones (lua SLASH_TRACE_TOP/BOTTOM_BONE). */
  weaponTrace?: [string, string];
  scale: number;
  maxHp: number;
  atk: number;
  moveSpeed: number;
  attackRange: number;
  attackClips: string[];
  walkClips: string[];
  hurtClips: string[];
  isBoss: boolean;
  hpBars: number;
}

// Roster from Dungeon_Ruben_El_Tree_Normal.lua + per-NPC lua configs (data037):
// STAGE1: chicken + thief_thin_zero (+box); STAGE2: benders_thief + chicken_female;
// BOSS: benders (boss) + giant pporu elite.
export const RUBEN_MONSTERS: Record<string, MonsterArchetype> = {
  chicken: {
    id: "chicken",
    nameZh: "森林小雞",
    nameEn: "El Tree Chicken",
    ksm: "Motion_CHICKEN_ELTREE.x",
    scale: 1.0,
    maxHp: 950,
    atk: 55,
    moveSpeed: 200,
    attackRange: 95,
    attackClips: ["AttackA", "AttackB"],
    walkClips: ["Walk"],
    hurtClips: ["Damage", "DamageDownFront"],
    isBoss: false,
    hpBars: 1,
  },
  chicken_female: {
    id: "chicken_female",
    nameZh: "森林母雞",
    nameEn: "El Tree Chicken (Female)",
    ksm: "Motion_CHICKEN_ELTREE_FEMALE.x",
    scale: 1.0,
    maxHp: 1100,
    atk: 62,
    moveSpeed: 205,
    attackRange: 95,
    attackClips: ["AttackA", "AttackB"],
    walkClips: ["Walk"],
    hurtClips: ["Damage", "DamageDownFront"],
    isBoss: false,
    hpBars: 1,
  },
  giant_pporu: {
    id: "giant_pporu",
    nameZh: "巨型白噗魯",
    nameEn: "Giant White Pporu",
    ksm: "Motion_GiantPporu_Red.x",
    scale: 1.25,
    maxHp: 2500,
    atk: 110,
    moveSpeed: 235,
    attackRange: 175,
    attackClips: ["Combo1", "Combo2", "DashAttack"],
    walkClips: ["Walk"],
    hurtClips: ["DamageSmall", "DamageBig"],
    isBoss: false,
    hpBars: 2,
  },
  thief_thin_zero: {
    id: "thief_thin_zero",
    nameZh: "疾盜賊 · 薄零",
    nameEn: "Thief Thin Zero",
    ksm: "Motion_Thief_Thin_Zero.x",
    weapon: "Mesh_Thief_Thin_Zero_Weapon_Sorted.X",
    weaponBone: "Dummy01",
    weaponScale: 1.2,
    scale: 1.3,
    maxHp: 2000,
    atk: 98,
    moveSpeed: 260,
    attackRange: 145,
    attackClips: ["Attack", "DashAttack"],
    walkClips: ["Walk"],
    hurtClips: ["DamageSmall", "DamageBig"],
    isBoss: false,
    hpBars: 1,
  },
  benders_thief: {
    id: "benders_thief",
    nameZh: "班德斯盜賊",
    nameEn: "Benders Thief",
    ksm: "Motion_Benders_Thief.X",
    weapon: "Mesh_Benders_Thief_Weapon.X",
    weaponBone: "Dummy1_Rhand",
    weaponRotDeg: { x: 0, y: 90, z: 100 },
    weaponScale: 0.4,
    weaponTrace: ["TRACE_START0", "TRACE_END0"],
    scale: 1.0,
    maxHp: 3100,
    atk: 128,
    moveSpeed: 275,
    attackRange: 165,
    attackClips: ["Combo1", "Combo2", "Attack"],
    walkClips: ["Walk"],
    hurtClips: ["DamageSmall", "DamageBig"],
    isBoss: false,
    hpBars: 2,
  },
  benders: {
    id: "benders",
    nameZh: "盜賊頭目 · 班德斯",
    nameEn: "BOSS · BENDERS",
    ksm: "Motion_New_Benders.x",
    weapon: "Mesh_Benders_Basic_Weapon.X",
    weaponBone: "Dummy01",
    weaponRotDeg: { x: 0, y: 90, z: 100 },
    weaponTrace: ["TRACE_START0", "TRACE_END0"],
    scale: 1.2,
    maxHp: 13500,
    atk: 185,
    moveSpeed: 265,
    attackRange: 205,
    attackClips: ["Combo1", "Combo2", "ComboA", "AttackRing"],
    walkClips: ["Walk", "Dash"],
    hurtClips: ["DamageSmall", "DamageBig"],
    isBoss: true,
    hpBars: 5,
  },
  // NCT_THING_BOX (Chest.lua): static breakable, MAX_HP 2024, no AI chase.
  chest: {
    id: "chest",
    nameZh: "寶箱",
    nameEn: "Chest",
    ksm: "Motion_Chest.x",
    scale: 1.0,
    maxHp: 2024,
    atk: 0,
    moveSpeed: 0,
    attackRange: 0,
    attackClips: [],
    walkClips: [],
    hurtClips: ["Damage", "Open"],
    isBoss: false,
    hpBars: 1,
  },
};

export interface EnemyUnit {
  uid: number;
  arch: MonsterArchetype;
  /** Original CX2UnitManager NPC_UNIT_ID (625=GATE, 134=PPORU, …). */
  npcId?: number;
  /** Gate WAIT_INVINCIBLE until LiveActiveNPCNum()==0 (CF rule). */
  invincible?: boolean;
  /** Stage NPC_GROUP MONSTER_GRADE → reward type factor. */
  monsterGrade?: 0 | 1 | 2;
  /** NCT_THING_BOX (IS_NPC=FALSE) — not LiveActiveNPCNum / clear / rank kill. */
  isThing?: boolean;
  actor: SkinnedActor3D;
  body: LineBodyState;
  hp: number;
  maxHp: number;
  state: "idle" | "chase" | "windup" | "attack" | "hurt" | "dead";
  stateTimer: number;
  attackCooldown: number;
  hitDealt: boolean;
  superArmor: boolean;
  flashTimer: number;
  deathFade: number;
}

export interface PlayerSessionProfile {
  heroId: string;
  level: number;
  exp: number;
  ed: number;
  elswordPresetId: string;
  hpPotions: number;
  mpPotions: number;
  awakenPotions: number;
  questStep: number; // 0 = Talk to Hagus, 1 = Clear Tree of El, 2 = Report back / Mastered!
}

export class CombatPlayer {
  hero: HeroDef;
  actor: SkinnedActor3D;
  body: LineBodyState;

  hp: number;
  maxHp: number;
  mp: number;
  maxMp = 300;
  atk: number;

  awakenBeads = 1;
  awakenTimer = 0;
  superArmorTimer = 0;
  invulnTimer = 0;
  flashTimer = 0;

  state: "locomotion" | "attack" | "skill" | "hurt" = "locomotion";
  dashing = false;
  private lastTapDir = 0;
  private lastTapTime = 0;

  private comboType: "z" | "x" | "dashZ" | "dashX" | "airZ" = "z";
  private comboStep = 0;
  private queuedNext: "z" | "x" | null = null;
  private swingHitIds = new Set<number>();

  activeSkill: SkillDef | null = null;
  private skillTicksFired = 0;
  skillCooldowns = [0, 0, 0, 0];
  potionCooldown = 0;

  comboCount = 0;
  maxCombo = 0;
  comboDecayTimer = 0;
  totalDamageDealt = 0;
  damageTaken = 0;
  /** Original ComboManager ComboScoreFull (banked on combo break: ceil(n/5)*n). */
  comboScoreFull = 0;
  /** m_TechPointFull — skill TECH_POINT / damage techPoint accumulation. */
  techScoreFull = 0;
  /** GetTotalRecoveryHP — HP restored during the run (potions etc). */
  totalRecoveryHP = 0;
  /** Unique skill kinds used (GetUsingKindOfSkill). */
  readonly skillsUsed = new Set<number>();
  /** Run kill weights for rank monster weight. */
  killNormal = 0;
  killMiddleBoss = 0;
  killBoss = 0;
  /** Run EXP offered from kills (m_iRewardEXP). */
  runExp = 0;
  /** ED coins collected from floor during the run (m_iCollectedED). */
  runEdCollected = 0;

  cutInTex = "";
  slashColor: [number, number, number, number];

  constructor(
    assets: AssetManager,
    renderer: Renderer3D,
    lineMap: LineMapRuntime,
    profile: PlayerSessionProfile,
  ) {
    this.hero = HERO_ROSTER.find((h) => h.id === profile.heroId) ?? HERO_ROSTER[0];
    let equip: EquipSetMap = this.hero.defaultEquip;
    let bonusHp = 0;
    let bonusAtk = 0;
    this.cutInTex = this.hero.cutInTex;
    this.slashColor = [...this.hero.slashColor] as [number, number, number, number];

    if (this.hero.id === "elsword") {
      const preset = ELSWORD_AVATAR_PRESETS.find((p) => p.id === profile.elswordPresetId) ?? ELSWORD_AVATAR_PRESETS[0];
      equip = preset.equip;
      bonusHp = preset.bonusHp;
      bonusAtk = preset.bonusAtk;
      this.cutInTex = preset.cutInTex;
      this.slashColor = [...preset.slashColor] as [number, number, number, number];
    }

    this.actor = new SkinnedActor3D(assets, renderer, this.hero.primaryKsm, this.hero.extraKsms, equip);
    this.body = lineMap.createBodyAtStart(true);

    const lvlScale = 1 + (profile.level - 1) * 0.08;
    this.maxHp = Math.round(this.hero.baseHp * lvlScale + bonusHp);
    this.hp = this.maxHp;
    this.mp = 150;
    this.atk = Math.round(this.hero.baseAtk * lvlScale + bonusAtk);
  }

  refreshAvatar(profile: PlayerSessionProfile) {
    if (this.hero.id !== "elsword") return;
    const preset = ELSWORD_AVATAR_PRESETS.find((p) => p.id === profile.elswordPresetId) ?? ELSWORD_AVATAR_PRESETS[0];
    this.actor.applyEquipment(preset.equip);
    this.cutInTex = preset.cutInTex;
    this.slashColor = [...preset.slashColor] as [number, number, number, number];
    const lvlScale = 1 + (profile.level - 1) * 0.08;
    this.maxHp = Math.round(this.hero.baseHp * lvlScale + preset.bonusHp);
    this.hp = Math.min(this.hp, this.maxHp);
    this.atk = Math.round(this.hero.baseAtk * lvlScale + preset.bonusAtk);
  }

  get effectiveAtk(): number {
    return this.awakenTimer > 0 ? Math.round(this.atk * 1.3) : this.atk;
  }

  update(
    dt: number,
    nowSec: number,
    input: Input,
    lineMap: LineMapRuntime,
    enemies: EnemyUnit[],
    audio: AudioManager,
    onSkillCutIn: (skill: SkillDef, cutInTex: string) => void,
    onSpawnVfx: (v: ActiveVfxInstance) => void,
    onDamageNumber: (d: FloatingDamage) => void,
    onHitStop: (sec: number, shake: number) => void,
    profile: PlayerSessionProfile,
    combatEnabled: boolean,
  ) {
    // Passive MP regeneration (classic Elsword +6 MP/sec)
    this.mp = Math.min(this.maxMp, this.mp + 7.5 * dt);
    for (let i = 0; i < 4; i++) this.skillCooldowns[i] = Math.max(0, this.skillCooldowns[i] - dt);
    this.potionCooldown = Math.max(0, this.potionCooldown - dt);
    this.awakenTimer = Math.max(0, this.awakenTimer - dt);
    this.superArmorTimer = Math.max(0, this.superArmorTimer - dt);
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.flashTimer = Math.max(0, this.flashTimer - dt);

    if (this.comboDecayTimer > 0) {
      this.comboDecayTimer -= dt;
      if (this.comboDecayTimer <= 0) {
        // X2ComboManager: on combo interval end, ComboScoreFull += ceil(n/5)*n
        this.comboScoreFull += bankComboScore(this.comboCount);
        this.comboCount = 0;
      }
    }

    // Quick-slot Potions (1 = HP, 2 = MP, 3 = Awakening)
    if (this.potionCooldown <= 0) {
      if (input.pressed("Digit1") && profile.hpPotions > 0 && this.hp < this.maxHp) {
        profile.hpPotions--;
        const heal = Math.round(this.maxHp * 0.45);
        const before = this.hp;
        this.hp = Math.min(this.maxHp, this.hp + heal);
        this.totalRecoveryHP += this.hp - before;
        this.potionCooldown = 1.2;
        audio.playUiClick(880);
        onDamageNumber({ worldPos: { ...this.body.pos, y: this.body.pos.y + 110 }, amount: heal, crit: false, isPlayerHurt: false, isHeal: true, age: 0, maxAge: 0.9 });
      } else if (input.pressed("Digit2") && profile.mpPotions > 0 && this.mp < this.maxMp) {
        profile.mpPotions--;
        this.mp = Math.min(this.maxMp, this.mp + 150);
        this.potionCooldown = 1.2;
        audio.playUiClick(980);
      } else if (input.pressed("Digit3") && profile.awakenPotions > 0) {
        profile.awakenPotions--;
        this.awakenBeads = Math.min(3, this.awakenBeads + 1);
        this.mp = Math.min(this.maxMp, this.mp + 100);
        this.potionCooldown = 1.2;
        audio.playSkillCast(1);
      }
    }

    // Awakening Trigger (Ctrl or KeyV)
    if (combatEnabled && input.anyPressed("ControlLeft", "ControlRight", "KeyV") && this.awakenBeads > 0 && this.awakenTimer <= 0) {
      this.awakenTimer = 30 * this.awakenBeads;
      this.awakenBeads = 0;
      this.invulnTimer = 0.8;
      audio.playSkillCast(3);
      audio.playExplosion();
      onHitStop(0.08, 14);
      onSpawnVfx({
        kind: "awaken_burst",
        origin: { ...this.body.pos },
        dirSign: this.body.isRight ? 1 : -1,
        horizDir: lineMap.segments[this.body.lineIndex]?.horizDir ?? { x: 1, y: 0, z: 0 },
        color: [1.0, 0.22, 0.26, 1.0],
        age: 0,
        duration: 0.65,
      });
      // Awakening burst damages & launches nearby enemies!
      for (const e of enemies) {
        if (e.state === "dead") continue;
        const d = Math.hypot(e.body.pos.x - this.body.pos.x, e.body.pos.y - this.body.pos.y, e.body.pos.z - this.body.pos.z);
        if (d < 290) {
          this.dealDamageToEnemy(e, Math.round(this.effectiveAtk * 1.8), true, 220, 420, audio, onDamageNumber, onSpawnVfx);
        }
      }
    }

    // Special Active Skills (A, S, D, C)
    if (combatEnabled && this.state !== "skill" && this.state !== "hurt") {
      const skillKeys = ["KeyA", "KeyS", "KeyD", "KeyC"];
      for (let si = 0; si < 4; si++) {
        if (input.pressed(skillKeys[si])) {
          const sk = this.hero.skills[si];
          if (this.skillCooldowns[si] <= 0 && this.mp >= sk.mpCost) {
            this.mp -= sk.mpCost;
            this.skillCooldowns[si] = sk.cooldown;
            this.state = "skill";
            this.activeSkill = sk;
            this.skillsUsed.add(si);
            this.skillTicksFired = 0;
            this.superArmorTimer = 1.4;
            this.invulnTimer = 1.1;
            this.body.velAlong = (this.body.isRight ? 1 : -1) * (sk.vfx === "thrust_rush" ? 380 : 60);
            this.actor.play(sk.clip, false, 1.12, 0.05, true);
            this.actor.recordSlash = true;
            audio.playSkillCast(sk.mpCost >= 200 ? 3 : sk.mpCost >= 140 ? 2 : 1);
            onSkillCutIn(sk, this.cutInTex);
            const seg = lineMap.segments[this.body.lineIndex];
            onSpawnVfx({
              kind: sk.vfx,
              origin: { ...this.body.pos },
              dirSign: this.body.isRight ? 1 : -1,
              horizDir: seg ? seg.horizDir : { x: 1, y: 0, z: 0 },
              color: sk.color,
              age: 0,
              duration: sk.mpCost >= 180 ? 1.05 : 0.72,
            });
            break;
          }
        }
      }
    }

    // State Machine Execution
    const leftDown = input.anyDown("ArrowLeft");
    const rightDown = input.anyDown("ArrowRight");
    const jumpPressed = input.anyPressed("ArrowUp", "Space");
    const dropDown = input.isDown("ArrowDown");

    // Double-tap Left/Right or Shift to Dash!
    if (input.pressed("ArrowRight")) {
      if (this.lastTapDir === 1 && nowSec - this.lastTapTime < 0.28) {
        this.dashing = true;
        audio.playDash();
        onSpawnVfx({ kind: "dash_ring", origin: { ...this.body.pos }, dirSign: 1, horizDir: { x: 1, y: 0, z: 0 }, color: [0.65, 0.9, 1, 0.8], age: 0, duration: 0.25 });
      }
      this.lastTapDir = 1;
      this.lastTapTime = nowSec;
    }
    if (input.pressed("ArrowLeft")) {
      if (this.lastTapDir === -1 && nowSec - this.lastTapTime < 0.28) {
        this.dashing = true;
        audio.playDash();
        onSpawnVfx({ kind: "dash_ring", origin: { ...this.body.pos }, dirSign: -1, horizDir: { x: 1, y: 0, z: 0 }, color: [0.65, 0.9, 1, 0.8], age: 0, duration: 0.25 });
      }
      this.lastTapDir = -1;
      this.lastTapTime = nowSec;
    }
    if (input.anyDown("ShiftLeft", "ShiftRight") && (leftDown || rightDown)) {
      if (!this.dashing) audio.playDash();
      this.dashing = true;
    }
    if (!leftDown && !rightDown) {
      this.dashing = false;
    }

    if (this.state === "hurt") {
      this.actor.recordSlash = false;
      this.body.velAlong *= Math.pow(0.05, dt);
      if (this.actor.isFinished()) {
        this.state = "locomotion";
      }
    } else if (this.state === "skill" && this.activeSkill) {
      const sk = this.activeSkill;
      const prog = this.actor.getCurrentClipProgress();
      this.body.velAlong *= Math.pow(0.12, dt);

      // Multi-hit ticks distributed across 0.16 .. 0.78 of the skill animation!
      const targetTicks = Math.min(sk.hits, Math.floor(clamp((prog - 0.12) / 0.68, 0, 0.999) * sk.hits) + (prog >= 0.12 ? 1 : 0));
      while (this.skillTicksFired < targetTicks) {
        this.skillTicksFired++;
        if (sk.vfx === "flame_geyser" || sk.vfx === "astral_storm") audio.playExplosion();
        else audio.playSlash(true);
        const dirSign = this.body.isRight ? 1 : -1;
        const seg = lineMap.segments[this.body.lineIndex];
        const hx = seg ? seg.horizDir.x : 1;
        const hz = seg ? seg.horizDir.z : 0;

        for (const e of enemies) {
          if (e.state === "dead") continue;
          const dx = e.body.pos.x - this.body.pos.x;
          const dz = e.body.pos.z - this.body.pos.z;
          const forwardProj = (dx * hx + dz * hz) * dirSign;
          const dy = Math.abs(e.body.pos.y - this.body.pos.y);
          if (forwardProj >= -85 && forwardProj <= sk.range && dy < 240) {
            const crit = Math.random() < 0.42;
            const dmg = Math.round(this.effectiveAtk * sk.damageMult * (crit ? 1.5 : 1.0) * (0.92 + Math.random() * 0.16));
            const isLast = this.skillTicksFired === sk.hits;
            this.dealDamageToEnemy(
              e,
              dmg,
              crit,
              dirSign * (isLast ? 160 : 45),
              isLast && (sk.vfx === "flame_geyser" || sk.vfx === "astral_storm") ? 460 : 90,
              audio,
              onDamageNumber,
              onSpawnVfx,
            );
            onHitStop(isLast ? 0.055 : 0.025, isLast ? 11 : 5);
          }
        }
      }

      if (this.actor.isFinished()) {
        this.state = "locomotion";
        this.activeSkill = null;
        this.actor.recordSlash = false;
      }
    } else if (this.state === "attack") {
      const prog = this.actor.getCurrentClipProgress();
      this.body.velAlong *= Math.pow(0.06, dt);

      // Queue next combo step!
      if (combatEnabled && prog >= 0.15) {
        if (input.pressed("KeyZ")) this.queuedNext = "z";
        else if (input.pressed("KeyX")) this.queuedNext = "x";
      }

      // Active melee hitbox window [0.22 .. 0.62]
      if (prog >= 0.20 && prog <= 0.65) {
        const dirSign = this.body.isRight ? 1 : -1;
        const seg = lineMap.segments[this.body.lineIndex];
        const hx = seg ? seg.horizDir.x : 1;
        const hz = seg ? seg.horizDir.z : 0;
        const isHeavy = this.comboType === "x" || this.comboType === "dashX";
        const isFinisher =
          (this.comboType === "z" && this.comboStep >= this.hero.comboZ.length - 1) ||
          (this.comboType === "x" && this.comboStep >= this.hero.comboX.length - 1) ||
          this.comboType === "dashX";

        for (const e of enemies) {
          if (e.state === "dead" || this.swingHitIds.has(e.uid)) continue;
          const dx = e.body.pos.x - this.body.pos.x;
          const dz = e.body.pos.z - this.body.pos.z;
          const forwardProj = (dx * hx + dz * hz) * dirSign;
          const dy = Math.abs(e.body.pos.y - this.body.pos.y);
          const reach = isHeavy ? 215 : 190;
          if (forwardProj >= -55 && forwardProj <= reach && dy < 145) {
            this.swingHitIds.add(e.uid);
            const crit = Math.random() < (this.awakenTimer > 0 ? 0.45 : 0.25);
            const mult = (isHeavy ? 1.48 : 1.08) * (1 + this.comboStep * 0.16);
            const dmg = Math.round(this.effectiveAtk * mult * (crit ? 1.5 : 1.0) * (0.93 + Math.random() * 0.14));
            this.mp = Math.min(this.maxMp, this.mp + (isHeavy ? 20 : 13));
            if (this.comboCount > 0 && this.comboCount % 14 === 0) {
              this.awakenBeads = Math.min(3, this.awakenBeads + 1);
            }
            this.dealDamageToEnemy(
              e,
              dmg,
              crit,
              dirSign * (isFinisher ? 210 : 75),
              this.comboType === "dashX" || (isHeavy && isFinisher) ? 390 : 0,
              audio,
              onDamageNumber,
              onSpawnVfx,
            );
            onHitStop(isFinisher || crit ? 0.042 : 0.022, isFinisher ? 7 : 3.5);
          }
        }
      }

      // Combo Chain Cancel or Finish!
      if (this.queuedNext && prog >= 0.48 && this.body.grounded) {
        const nextBtn = this.queuedNext;
        this.queuedNext = null;
        const table = nextBtn === "z" ? this.hero.comboZ : this.hero.comboX;
        const nextStep = this.comboType === nextBtn ? this.comboStep + 1 : 0;
        if (nextStep < table.length) {
          if (rightDown) this.body.isRight = true;
          else if (leftDown) this.body.isRight = false;
          this.startSwing(nextBtn, nextStep, audio);
        }
      } else if (this.actor.isFinished()) {
        this.state = "locomotion";
        this.actor.recordSlash = false;
      }
    } else {
      // Locomotion state
      this.actor.recordSlash = false;
      let moveSign = 0;
      if (rightDown) { moveSign = 1; this.body.isRight = true; }
      else if (leftDown) { moveSign = -1; this.body.isRight = false; }

      const speed = this.hero.moveSpeed * (this.dashing ? 1.58 : 1.0);
      this.body.velAlong = moveSign * speed;

      if (jumpPressed && !dropDown && this.body.jumpsLeft > 0) {
        this.body.grounded = false;
        this.body.velY = this.body.jumpsLeft === 2 ? 930 : 810;
        this.body.jumpsLeft--;
        audio.playJump();
      }

      // Initiate Z / X Attack!
      if (combatEnabled && (input.pressed("KeyZ") || input.pressed("KeyX"))) {
        const isX = input.pressed("KeyX");
        if (!this.body.grounded) {
          this.startSwing("airZ", 0, audio);
        } else if (this.dashing) {
          this.startSwing(isX ? "dashX" : "dashZ", 0, audio);
        } else {
          this.startSwing(isX ? "x" : "z", 0, audio);
        }
      } else {
        // Choose crisp locomotion animation
        if (!this.body.grounded) {
          this.actor.play(this.body.velY > 80 ? ["JumpUp"] : ["JumpDown"], false, 1.1, 0.08);
        } else if (moveSign !== 0) {
          this.actor.play(this.dashing ? ["Dash"] : ["Walk"], true, this.dashing ? 1.25 : 1.15, 0.08);
        } else {
          this.actor.play(["Wait", "Wait3", "Wait1"], true, 1.0, 0.12);
        }
      }
    }

    // Step 3D Curved LineMap Physics!
    lineMap.stepPhysics(this.body, dt, 2650, dropDown && jumpPressed);

    // Facing Yaw along current 3D LineMap tangent
    const facingYaw = this.body.isRight ? this.body.yawRad : this.body.yawRad + Math.PI;
    this.actor.update(dt, this.body.pos, facingYaw, 1.0, true);
  }

  private startSwing(kind: "z" | "x" | "dashZ" | "dashX" | "airZ", step: number, audio: AudioManager) {
    this.state = "attack";
    this.comboType = kind;
    this.comboStep = step;
    this.queuedNext = null;
    this.swingHitIds.clear();
    this.actor.recordSlash = true;

    let clip: string[];
    let speed = 1.28;
    let lunge = 140;
    if (kind === "z") {
      clip = this.hero.comboZ[Math.min(step, this.hero.comboZ.length - 1)];
      lunge = 135 + step * 30;
    } else if (kind === "x") {
      clip = this.hero.comboX[Math.min(step, this.hero.comboX.length - 1)];
      speed = 1.20;
      lunge = 165 + step * 35;
    } else if (kind === "dashZ") {
      clip = this.hero.dashAttackZ;
      lunge = 330;
    } else if (kind === "dashX") {
      clip = this.hero.dashAttackX;
      lunge = 390;
      this.superArmorTimer = 0.45;
    } else {
      clip = this.hero.jumpAttackZ;
      lunge = this.body.velAlong * 0.8;
    }

    if (kind !== "airZ") {
      this.body.velAlong = (this.body.isRight ? 1 : -1) * lunge;
    }
    audio.playSlash(kind === "x" || kind === "dashX");
    this.actor.play(clip, false, speed, 0.05, true);
  }

  private dealDamageToEnemy(
    e: EnemyUnit,
    dmg: number,
    crit: boolean,
    knockAlong: number,
    launchY: number,
    audio: AudioManager,
    onDamageNumber: (d: FloatingDamage) => void,
    onSpawnVfx: (v: ActiveVfxInstance) => void,
  ) {
    // Gate WAIT_INVINCIBLE until LiveActiveNPCNum()==0 (CF_STAGE0_SUB0_TRIGGER0)
    if (e.invincible) return;
    e.hp = Math.max(0, e.hp - dmg);
    e.flashTimer = 0.14;
    this.totalDamageDealt += dmg;
    this.comboCount++;
    this.maxCombo = Math.max(this.maxCombo, this.comboCount);
    this.comboDecayTimer = 3.8;
    if (this.state === "skill" && this.activeSkill) {
      this.techScoreFull += 15 + this.activeSkill.hits * 5;
    }
    audio.playHitImpact(crit);

    onDamageNumber({
      worldPos: {
        x: e.body.pos.x + (Math.random() - 0.5) * 35,
        y: e.body.pos.y + (e.arch.isBoss ? 145 : 105) + Math.random() * 25,
        z: e.body.pos.z,
      },
      amount: dmg,
      crit,
      isPlayerHurt: false,
      age: 0,
      maxAge: 0.85,
    });

    onSpawnVfx({
      kind: "hit_spark",
      origin: { x: e.body.pos.x, y: e.body.pos.y + 72, z: e.body.pos.z },
      dirSign: 1,
      horizDir: { x: 1, y: 0, z: 0 },
      color: crit ? [1.0, 0.85, 0.22, 1.0] : [1.0, 0.52, 0.25, 0.95],
      age: 0,
      duration: 0.24,
    });

    if (e.hp <= 0) {
      e.state = "dead";
      e.stateTimer = 0;
      e.deathFade = 1.0;
      e.body.velAlong = knockAlong * 1.3;
      if (launchY > 0) {
        e.body.grounded = false;
        e.body.velY = Math.max(launchY, 320);
      }
      // Chest.lua DYING → ANIM Open; monsters fall via DamageDownFront.
      if (e.isThing) e.actor.play(["Open", ...e.arch.hurtClips], false, 1.0, 0.06, true);
      else e.actor.play(["DamageDownFront", "DamageAirDown", ...e.arch.hurtClips], false, 1.0, 0.06, true);
      return;
    }

    if (!e.superArmor && !e.arch.isBoss) {
      e.state = "hurt";
      e.stateTimer = 0.36;
      e.body.velAlong = knockAlong;
      if (launchY > 0) {
        e.body.grounded = false;
        e.body.velY = launchY;
      }
      e.actor.play(e.arch.hurtClips, false, 1.15, 0.04, true);
    } else if (e.arch.isBoss && !e.superArmor && Math.random() < 0.35) {
      e.state = "hurt";
      e.stateTimer = 0.25;
      e.body.velAlong = knockAlong * 0.35;
      e.actor.play(e.arch.hurtClips, false, 1.2, 0.04, true);
    }
  }

  receiveDamage(
    rawDmg: number,
    knockSign: number,
    audio: AudioManager,
    onDamageNumber: (d: FloatingDamage) => void,
    onHitStop: (sec: number, shake: number) => void,
  ) {
    if (this.invulnTimer > 0) return;
    const dmg = Math.max(12, Math.round(rawDmg * (0.9 + Math.random() * 0.2)));
    this.hp = Math.max(1, this.hp - dmg); // Hero auto-revives with Willpower at 1 HP or uses Resurrection Stone!
    this.damageTaken += dmg;
    this.mp = Math.min(this.maxMp, this.mp + 18);
    this.flashTimer = 0.18;
    this.invulnTimer = 0.65;
    audio.playHitImpact(false);
    onHitStop(0.03, 6);

    onDamageNumber({
      worldPos: { x: this.body.pos.x, y: this.body.pos.y + 115, z: this.body.pos.z },
      amount: dmg,
      crit: false,
      isPlayerHurt: true,
      age: 0,
      maxAge: 0.9,
    });

    if (this.superArmorTimer <= 0 && this.state !== "skill") {
      this.state = "hurt";
      this.actor.recordSlash = false;
      this.body.velAlong = knockSign * 190;
      this.actor.play(["DamageSmallFront", "DamageSmallBack"], false, 1.25, 0.04, true);
    }
  }

  submitToRenderer(renderer: Renderer3D) {
    renderer.addGroundShadow(this.body.pos, 46, 0.46);
    if (this.awakenTimer > 0) {
      renderer.addGroundRing(this.body.pos, 64 + Math.sin(this.awakenTimer * 8) * 6, [1.0, 0.22, 0.28, 0.72]);
    }
    let rim: [number, number, number, number] = [0.20, 0.30, 0.48, 0];
    if (this.flashTimer > 0) {
      rim = [1.0, 0.35, 0.35, 0.65];
    } else if (this.awakenTimer > 0) {
      rim = [1.0, 0.24, 0.28, 0.14];
    } else if (this.superArmorTimer > 0) {
      rim = [1.0, 0.76, 0.18, 0.22];
    }
    this.actor.submit(rim, 1.05, 1.04, this.slashColor);
  }
}

// ---- Enemy AI Updater ----

export function spawnStageEnemy(
  uid: number,
  archKey: keyof typeof RUBEN_MONSTERS,
  startPosKey: number,
  assets: AssetManager,
  renderer: Renderer3D,
  lineMap: LineMapRuntime,
  opts?: { npcId?: number; invincible?: boolean; startRight?: boolean; monsterGrade?: 0 | 1 | 2; isThing?: boolean },
): EnemyUnit {
  const arch = RUBEN_MONSTERS[archKey];
  const equip: EquipSetMap = arch.weapon
    ? {
        weapon: {
          file: arch.weapon,
          bone: arch.weaponBone ?? "Dummy1_Rhand",
          rotDeg: arch.weaponRotDeg,
          scale: arch.weaponScale,
          traceStartBone: arch.weaponTrace?.[0],
          traceEndBone: arch.weaponTrace?.[1],
        },
      }
    : {};
  const actor = new SkinnedActor3D(assets, renderer, arch.ksm, [], equip);
  // START_POS is an AddStartPos key (not a ratio along the map)
  const body = lineMap.createBodyAtStartPos(startPosKey, opts?.startRight ?? false);
  return {
    uid,
    arch,
    npcId: opts?.npcId,
    invincible: opts?.invincible ?? false,
    monsterGrade: opts?.monsterGrade ?? 0,
    isThing: opts?.isThing ?? false,
    actor,
    body,
    hp: arch.maxHp,
    maxHp: arch.maxHp,
    state: "idle",
    stateTimer: 0.4 + Math.random() * 0.5,
    attackCooldown: 0.8 + Math.random() * 0.8,
    hitDealt: false,
    superArmor: false,
    flashTimer: 0,
    deathFade: 1,
  };
}

export function updateEnemyAI(
  e: EnemyUnit,
  dt: number,
  player: CombatPlayer,
  lineMap: LineMapRuntime,
  audio: AudioManager,
  onDamageNumber: (d: FloatingDamage) => void,
  onHitStop: (sec: number, shake: number) => void,
  onSpawnVfx: (v: ActiveVfxInstance) => void,
  onDropLoot: (pos: Vec3, isBoss: boolean, enemy?: EnemyUnit) => void,
) {
  e.flashTimer = Math.max(0, e.flashTimer - dt);
  e.attackCooldown = Math.max(0, e.attackCooldown - dt);

  if (e.state === "dead") {
    e.stateTimer += dt;
    e.body.velAlong *= Math.pow(0.08, dt);
    lineMap.stepPhysics(e.body, dt);
    // Original NPCUnitDieReq applies EXP/ED the same frame the kill lands —
    // do not wait for the death anim, or CT_GAME can rank before the last kill pays out.
    if (e.deathFade === 1) {
      onDropLoot(e.body.pos, e.arch.isBoss, e);
      e.deathFade = 0.99;
    }
    if (e.stateTimer > 0.55) {
      e.deathFade = Math.max(0, 1 - (e.stateTimer - 0.55) / 0.65);
    }
    const yaw = e.body.isRight ? e.body.yawRad : e.body.yawRad + Math.PI;
    e.actor.update(dt, e.body.pos, yaw, e.arch.scale, true);
    return;
  }

  const seg = lineMap.segments[e.body.lineIndex];
  const hx = seg ? seg.horizDir.x : 1;
  const hz = seg ? seg.horizDir.z : 0;
  const dx = player.body.pos.x - e.body.pos.x;
  const dy = player.body.pos.y - e.body.pos.y;
  const dz = player.body.pos.z - e.body.pos.z;
  const signedAlong = dx * hx + dz * hz;
  const dist = Math.hypot(dx, dy, dz);

  // NCT_THING_BOX / static gate: breakable props never chase or wind up.
  if (e.isThing || e.arch.moveSpeed === 0) {
    if (e.state === "hurt") {
      e.stateTimer -= dt;
      if (e.stateTimer <= 0) e.state = "idle";
    } else {
      e.state = "idle";
      e.actor.play(["Wait"], true, 1.0, 0.12);
    }
    lineMap.stepPhysics(e.body, dt);
    const propYaw = e.body.isRight ? e.body.yawRad : e.body.yawRad + Math.PI;
    e.actor.update(dt, e.body.pos, propYaw, e.arch.scale, true);
    return;
  }

  if (e.state === "hurt") {
    e.actor.recordSlash = false;
    e.stateTimer -= dt;
    e.body.velAlong *= Math.pow(0.08, dt);
    if (e.stateTimer <= 0 && e.body.grounded) {
      e.state = "chase";
    }
  } else if (e.state === "windup") {
    e.stateTimer -= dt;
    e.body.velAlong = 0;
    e.superArmor = true;
    if (e.stateTimer <= 0) {
      e.state = "attack";
      e.hitDealt = false;
      const clip = e.arch.attackClips[Math.floor(Math.random() * e.arch.attackClips.length)];
      e.actor.play([clip], false, e.arch.isBoss ? 1.15 : 1.05, 0.06, true);
      e.actor.recordSlash = Boolean(e.arch.weapon);
      e.body.velAlong = (e.body.isRight ? 1 : -1) * (e.arch.isBoss ? 290 : 140);
      audio.playSlash(e.arch.isBoss);
    }
  } else if (e.state === "attack") {
    const prog = e.actor.getCurrentClipProgress();
    e.body.velAlong *= Math.pow(0.1, dt);
    if (!e.hitDealt && prog >= 0.32 && prog <= 0.65) {
      if (Math.abs(signedAlong) <= e.arch.attackRange && Math.abs(dy) < 130) {
        e.hitDealt = true;
        player.receiveDamage(e.arch.atk, signedAlong >= 0 ? 1 : -1, audio, onDamageNumber, onHitStop);
        if (e.arch.isBoss) {
          onSpawnVfx({
            kind: "boss_slam",
            origin: { ...e.body.pos },
            dirSign: e.body.isRight ? 1 : -1,
            horizDir: { x: hx, y: 0, z: hz },
            color: [1.0, 0.35, 0.12, 0.9],
            age: 0,
            duration: 0.45,
          });
        }
      }
    }
    if (e.actor.isFinished()) {
      e.state = "chase";
      e.superArmor = false;
      e.actor.recordSlash = false;
      e.attackCooldown = e.arch.isBoss ? 1.35 : 1.7 + Math.random() * 0.7;
    }
  } else {
    // Idle / Chase
    e.superArmor = false;
    e.actor.recordSlash = false;
    if (dist < 780) {
      e.body.isRight = signedAlong >= 0;
      if (Math.abs(signedAlong) <= e.arch.attackRange * 0.88 && Math.abs(dy) < 120 && e.attackCooldown <= 0) {
        e.state = "windup";
        e.stateTimer = e.arch.isBoss ? 0.32 : 0.38;
        e.actor.play(["Wait"], true, 1.3, 0.05);
      } else if (Math.abs(signedAlong) > e.arch.attackRange * 0.7) {
        e.body.velAlong = (signedAlong >= 0 ? 1 : -1) * e.arch.moveSpeed;
        e.actor.play(e.arch.walkClips, true, 1.1, 0.1);
      } else {
        e.body.velAlong = 0;
        e.actor.play(["Wait"], true, 1.0, 0.1);
      }
    } else {
      e.body.velAlong = 0;
      e.actor.play(["Wait"], true, 1.0, 0.12);
    }
  }

  lineMap.stepPhysics(e.body, dt);
  const yaw = e.body.isRight ? e.body.yawRad : e.body.yawRad + Math.PI;
  e.actor.update(dt, e.body.pos, yaw, e.arch.scale * (e.deathFade < 0.99 ? lerp(0.82, 1, e.deathFade) : 1), true);
}

// ---- Render Active 3D Skill & Combat VFX ----

export function renderActiveVfxList(
  list: ActiveVfxInstance[],
  dt: number,
  renderer: Renderer3D,
  camPos: Vec3,
) {
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i];
    v.age += dt;
    if (v.age >= v.duration) {
      list.splice(i, 1);
      continue;
    }
    const p = v.age / v.duration;
    const fade = 1 - p;
    const hx = v.horizDir.x * v.dirSign;
    const hz = v.horizDir.z * v.dirSign;

    if (v.kind === "hit_spark") {
      renderer.addBillboard(v.origin, camPos, 65 + p * 95, 65 + p * 95, [v.color[0], v.color[1], v.color[2], fade], 1);
      renderer.addGroundRing({ x: v.origin.x, y: v.origin.y - 68, z: v.origin.z }, 30 + p * 75, [v.color[0], v.color[1], v.color[2], fade * 0.6]);
    } else if (v.kind === "dash_ring") {
      renderer.addBillboard(
        { x: v.origin.x, y: v.origin.y + 55, z: v.origin.z },
        camPos,
        55 + p * 110,
        95 + p * 60,
        [v.color[0], v.color[1], v.color[2], fade * 0.85],
        3,
      );
    } else if (v.kind === "awaken_burst" || v.kind === "boss_slam") {
      renderer.addGroundRing(v.origin, 60 + p * 340, [v.color[0], v.color[1], v.color[2], fade]);
      renderer.addPillar(v.origin, 55 + p * 65, 290 * (1 - p * 0.3), [v.color[0], v.color[1], v.color[2], fade * 0.85]);
    } else if (v.kind === "slash_wave") {
      const dist = 85 + p * 230;
      const c = { x: v.origin.x + hx * dist, y: v.origin.y + 75, z: v.origin.z + hz * dist };
      renderer.addBillboard(c, camPos, 175 + p * 120, 185 + p * 85, [v.color[0], v.color[1], v.color[2], fade], 3);
      renderer.addGroundRing({ x: c.x, y: v.origin.y, z: c.z }, 70 + p * 120, [v.color[0], v.color[1], v.color[2], fade * 0.8]);
    } else if (v.kind === "thrust_rush") {
      for (let k = 0; k < 3; k++) {
        const d = 70 + k * 75 + p * 165;
        const c = { x: v.origin.x + hx * d, y: v.origin.y + 68, z: v.origin.z + hz * d };
        renderer.addBillboard(c, camPos, 120, 120, [v.color[0], v.color[1], v.color[2], fade * 0.9], 3);
      }
    } else if (v.kind === "flame_geyser") {
      // Iconic Triple Geyser: 3 staggered towering volcanic pillars erupting forward!
      for (let k = 0; k < 3; k++) {
        const delay = k * 0.14;
        const lp = clamp((p - delay) / (1 - delay), 0, 1);
        if (lp <= 0) continue;
        const lf = Math.sin(lp * Math.PI);
        const d = 105 + k * 125;
        const base = { x: v.origin.x + hx * d, y: v.origin.y, z: v.origin.z + hz * d };
        renderer.addPillar(base, 58 + lp * 28, 360 * Math.min(1, lp * 3.2), [v.color[0], v.color[1], v.color[2], lf]);
        renderer.addGroundRing(base, 55 + lp * 95, [1.0, 0.72, 0.22, lf]);
      }
    } else if (v.kind === "astral_storm" || v.kind === "lightning_burst") {
      for (let k = 0; k < 4; k++) {
        const d = 80 + k * 105;
        const base = { x: v.origin.x + hx * d, y: v.origin.y, z: v.origin.z + hz * d };
        const pulse = Math.sin(clamp((p * 1.3 - k * 0.08), 0, 1) * Math.PI);
        if (pulse > 0.01) {
          renderer.addPillar(base, 46, 420, [v.color[0], v.color[1], v.color[2], pulse * 0.92]);
          renderer.addBillboard({ x: base.x, y: base.y + 110, z: base.z }, camPos, 150, 150, [1, 0.95, 0.75, pulse * 0.7], 1);
          renderer.addGroundRing(base, 65 + p * 110, [v.color[0], v.color[1], v.color[2], pulse * 0.85]);
        }
      }
    } else if (v.kind === "phoenix_arrow") {
      const dist = 70 + p * 540;
      const c = { x: v.origin.x + hx * dist, y: v.origin.y + 72, z: v.origin.z + hz * dist };
      renderer.addBillboard(c, camPos, 210, 130, [v.color[0], v.color[1], v.color[2], fade], 1);
      renderer.addGroundRing({ x: c.x, y: v.origin.y, z: c.z }, 65, [v.color[0], v.color[1], v.color[2], fade * 0.75]);
    }
  }
}
