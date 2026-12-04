// Unified 3D Ruben Village Hub + NPC Shops/Quests + Ruben Dungeon Map + 3-Stage Tree of El Dungeon!

import { Gpu } from "../engine/gpu/device.ts";
import { AssetManager } from "../engine/assets.ts";
import { AudioManager } from "../engine/audio.ts";
import { GpuStaticPart, Renderer3D } from "../engine/renderer3d.ts";
import { Input } from "../core/input.ts";
import {
  Vec3,
  clamp,
  lerp,
  lookAtLH,
  mat4,
  multiply,
  perspectiveLH_ZO,
  projectWorldToScreen,
} from "../core/math.ts";
import {
  ELSWORD_AVATAR_PRESETS,
  HERO_ROSTER,
  SkinnedActor3D,
  SkillDef,
} from "../game/actor3d.ts";
import {
  ActiveVfxInstance,
  CombatPlayer,
  EnemyUnit,
  FloatingDamage,
  LootDrop3D,
  PlayerSessionProfile,
  RUBEN_MONSTERS,
  renderActiveVfxList,
  spawnStageEnemy,
  updateEnemyAI,
} from "../game/combat.ts";
import {
  EL_TREE_DUNGEON_ID,
  bankComboScore,
  RANK_NAME,
  applyExp,
  clearBonusExp,
  computeDungeonRanks,
  getNpcKillReward,
} from "../game/dungeon_progress.ts";

// overall rank comes from computeDungeonRanks(...).total (ResultData_new thresholds)

import { StageWorld3D, buildKtdgMatrix } from "../game/world3d.ts";

interface VillageNpc {
  id: "hagus" | "anne" | "lowe" | "ariel";
  nameZh: string;
  roleZh: string;
  portraitTex: string;
  pos: Vec3;
  yaw: number;
  companionActor: SkinnedActor3D;
}

type DungeonDifficulty = "normal";

/** El Tree only has Normal (Dungeon_Ruben_El_Tree_Normal.lua). */
const DIFF_META: Record<DungeonDifficulty, { label: string; hpMult: number; atkMult: number; rewardMult: number; color: string }> = {
  normal: { label: "普通 NORMAL ★", hpMult: 1.0, atkMult: 1.0, rewardMult: 1.0, color: "#4ade80" },
};

/** NPC_UNIT_ID → RUBEN_MONSTERS key. */
type NpcArchKey = keyof typeof RUBEN_MONSTERS;

interface ElTreeNpcSpawn {
  npcId: number;
  archKey: NpcArchKey;
  /** AddStartPos key from START_POS table (not a ratio). */
  startPos: number;
  /** CLEAR_COND0 NPC_ID — stage clears when this npc dies. */
  clearTarget?: boolean;
  /** Gate (625): WAIT_INVINCIBLE until LiveActiveNPCNum()==0. */
  isGate?: boolean;
  /** Decorative gate post (626) — not a clear target. */
  isGatePost?: boolean;
  /** Spawned by boss START CF, not the static NPC_GROUP roster. */
  isSummoned?: boolean;
  /** STAGE NPC_GROUP MONSTER_GRADE (MG_NORMAL=0, MG_BOSS=1, MG_MIDDLE=2). */
  monsterGrade?: 0 | 1 | 2;
  /** NCT_THING_BOX (IS_NPC=FALSE) — breakable prop, not LiveActiveNPCNum / clear target. */
  isThing?: boolean;
}

interface ElTreeStageDef {
  titleZh: string;
  worldLua: string;
  lineLua: string;
  bgm: string;
  /** From Dungeon_Ruben_El_Tree_Normal.lua STAGE_LIST NPC_GROUP. */
  npcs: ElTreeNpcSpawn[];
  /** CT_STAGE next index, or -1 for CT_GAME (dungeon clear). */
  nextStage: number;
  isBossStage: boolean;
}

/** Authoritative roster from /tmp/eltree_full.json (STAGE_LIST). */
const DUNGEON_STAGES: ElTreeStageDef[] = [
  {
    titleZh: "艾爾之樹 · 第一區 (森林入口)",
    worldLua: "Ruben_El_Tree_Stage1.lua",
    lineLua: "Ruben_El_Tree_Stage1_LineMap.lua",
    bgm: "music034_stage.ogg",
    // STAGE0: 201@2,3,7,9; 618@5,6; 625@12; 626@12 — CLEAR kill {625} → CT_STAGE
    npcs: [
      { npcId: 201, archKey: "thief_thin_zero", startPos: 2 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 3 },
      { npcId: 618, archKey: "chicken", startPos: 5 },
      { npcId: 618, archKey: "chicken", startPos: 6 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 7 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 9 },
      { npcId: 625, archKey: "thief_thin_zero", startPos: 12, clearTarget: true, isGate: true },
      { npcId: 626, archKey: "thief_thin_zero", startPos: 12, isGatePost: true },
    ],
    nextStage: 1,
    isBossStage: false,
  },
  {
    titleZh: "艾爾之樹 · 第二區 (精靈浮島)",
    worldLua: "Ruben_El_Tree_Stage2.lua",
    lineLua: "Ruben_El_Tree_Stage2_LineMap.lua",
    bgm: "music034_stage.ogg",
    // STAGE1: 632@2; 618@6,13,24,37,44,46; 201@7,19,20,31; 625@42; 626@42
    npcs: [
      { npcId: 632, archKey: "chicken_female", startPos: 2 },
      { npcId: 618, archKey: "chicken", startPos: 6 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 7 },
      { npcId: 618, archKey: "chicken", startPos: 13 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 19 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 20 },
      { npcId: 618, archKey: "chicken", startPos: 24 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 31 },
      { npcId: 618, archKey: "chicken", startPos: 37 },
      { npcId: 618, archKey: "chicken", startPos: 44 },
      { npcId: 618, archKey: "chicken", startPos: 46 },
      { npcId: 625, archKey: "thief_thin_zero", startPos: 42, clearTarget: true, isGate: true },
      { npcId: 626, archKey: "thief_thin_zero", startPos: 42, isGatePost: true },
    ],
    nextStage: 2,
    isBossStage: false,
  },
  {
    titleZh: "艾爾之樹 · 首領決戰 (班德斯巢穴)",
    worldLua: "Ruben_El_Tree_Stage_Boss.lua",
    lineLua: "Ruben_El_Tree_Stage_Boss_LineMap.lua",
    bgm: "music006_boss.ogg",
    // STAGE2: boss 5@16; 201@11,20; CHEST 20@6 — CLEAR kill {134} → CT_GAME
    // 134 (giant pporu) is CreateNPCReq-summoned by Benders (CREATED_NPC_DROP_TIMES 2).
    npcs: [
      // STAGE2 NPC_GROUP: 5@16 MONSTER_GRADE:1 + BOSS_GAUGE; 201@11,20; chest 20@6.
      { npcId: 5, archKey: "benders", startPos: 16, monsterGrade: 1 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 11 },
      { npcId: 201, archKey: "thief_thin_zero", startPos: 20 },
      { npcId: 20, archKey: "chest", startPos: 6, isThing: true },
      // 134 not listed — Benders START summons it (see loadDungeonStage boss branch);
      // keep clearTarget here so checkSubStageClear can resolve clearId.
      { npcId: 134, archKey: "giant_pporu", startPos: 16, clearTarget: true, isSummoned: true },
    ],
    nextStage: -1,
    isBossStage: true,
  },
];

export class WorldSessionScreen {
  private gpu: Gpu;
  private assets: AssetManager;
  private audio: AudioManager;
  private renderer: Renderer3D;
  private overlay: HTMLElement;
  private profile: PlayerSessionProfile;
  private onBackToLobby: () => void;

  private mode: "village" | "dungeon";
  private difficulty: DungeonDifficulty = "normal";
  private stageIndex = 0;
  private stageTime = 0;
  private totalDungeonTime = 0;
  /** Snapshot of original-style ranks + rewards at CT_GAME. */
  private lastRunResult: {
    ranks: ReturnType<typeof computeDungeonRanks>;
    edGained: number;
    expGained: number;
    clearBonus: number;
    rankBonus: number;
    levelBefore: number;
    levelAfter: number;
    oldExp: number;
    newExp: number;
  } | null = null;
  private stageCleared = false;
  private stageClearTimer = -1;
  private stageHadClearTarget = false;
  private stageClearSpawned = false;
  private dungeonCleared = false;
  private bossWarningTimer = 0;

  private stageWorld!: StageWorld3D;
  private player!: CombatPlayer;
  private gateParts: GpuStaticPart[] = [];
  private gatePos: Vec3 = { x: 0, y: 0, z: 0 };
  private gateYaw = 0;

  private npcs: VillageNpc[] = [];
  private enemies: EnemyUnit[] = [];
  private vfxList: ActiveVfxInstance[] = [];
  private dmgList: FloatingDamage[] = [];
  private lootList: LootDrop3D[] = [];
  private nextUid = 1;

  private activeModal: "none" | "inventory" | "dungeonMap" | "npc" | "controls" | "clearResult" = "none";
  private activeNpc: VillageNpc | null = null;
  private coboGiftClaimed = false;

  private camEye: Vec3 = { x: 0, y: 200, z: -900 };
  private camTarget: Vec3 = { x: 0, y: 90, z: 0 };
  private camInitialized = false;
  private hitStopTimer = 0;
  private shakeAmp = 0;
  private freezeEnemiesTimer = 0;
  private elapsed = 0;

  private viewMat = mat4();
  private projMat = mat4();
  private viewProjMat = mat4();

  // Live DOM elements updated at 60fps without full innerHTML rebuild
  private domRefs: {
    hpFill?: HTMLElement;
    hpText?: HTMLElement;
    mpFill?: HTMLElement;
    mpText?: HTMLElement;
    beads?: HTMLElement;
    lvlBadge?: HTMLElement;
    edText?: HTMLElement;
    bossWrap?: HTMLElement;
    bossName?: HTMLElement;
    bossFill?: HTMLElement;
    bossHpText?: HTMLElement;
    comboWrap?: HTMLElement;
    bossWarn?: HTMLElement;
    worldLayer?: HTMLElement;
    cutInLayer?: HTMLElement;
    modalLayer?: HTMLElement;
    skillSlots: { root: HTMLElement; cd: HTMLElement }[];
    potionCounts: HTMLElement[];
  } = { skillSlots: [], potionCounts: [] };

  constructor(
    gpu: Gpu,
    assets: AssetManager,
    audio: AudioManager,
    renderer: Renderer3D,
    overlay: HTMLElement,
    profile: PlayerSessionProfile,
    initialMode: "village" | "dungeon",
    onBackToLobby: () => void,
  ) {
    this.gpu = gpu;
    this.assets = assets;
    this.audio = audio;
    this.renderer = renderer;
    this.overlay = overlay;
    this.profile = profile;
    this.mode = initialMode;
    this.onBackToLobby = onBackToLobby;

    const gateMesh = assets.getMesh("El_Tree_Gate.x");
    if (gateMesh) {
      this.gateParts = gateMesh.parts.map((p) => renderer.getStaticGpuPart(p));
    }

    this.buildBaseHudDom();
    if (initialMode === "village") {
      this.loadVillage();
    } else {
      this.startDungeon("normal");
    }

    // Debug hook for automated checks (only with #debug in the URL).
    if (typeof location !== "undefined" && location.hash.includes("debug")) {
      (window as unknown as { __world?: WorldSessionScreen }).__world = this;
    }
  }

  private loadVillage() {
    this.mode = "village";
    this.activeModal = "none";
    this.dungeonCleared = false;
    this.stageCleared = true;
    this.enemies = [];
    this.vfxList = [];
    this.dmgList = [];
    this.lootList = [];
    this.camInitialized = false;

    this.stageWorld = new StageWorld3D(this.assets, this.renderer, "ruben_village.lua", "ruben_village_Linemap.lua");
    this.audio.playBgm("village_ruben.ogg", true);

    this.player = new CombatPlayer(this.assets, this.renderer, this.stageWorld.lineMap, this.profile);
    this.player.body = this.stageWorld.lineMap.createBodyAtRatio(0.12, true);

    // Gate at far right of Ruben Village
    const gBody = this.stageWorld.lineMap.createBodyAtRatio(0.94, false);
    this.gatePos = gBody.pos;
    this.gateYaw = gBody.yawRad;

    // 4 Interactive Village NPCs with 3D companion models & genuine KOM portraits!
    const npcDefs: {
      id: VillageNpc["id"];
      nameZh: string;
      roleZh: string;
      portraitTex: string;
      ratio: number;
      standHeroIdx: number;
    }[] = [
      { id: "hagus", nameZh: "村長 哈거斯", roleZh: "魔奇村長 · 史詩任務", portraitTex: "HQ_UI_NPC_HAGERS_BODY.tga", ratio: 0.26, standHeroIdx: 1 },
      { id: "anne", nameZh: "武器店 安", roleZh: "補給品 & 3D 晉級時裝", portraitTex: "HQ_UI_NPC_ANNE_BODY.tga", ratio: 0.46, standHeroIdx: 2 },
      { id: "lowe", nameZh: "騎士團 羅爾", roleZh: "連段教學 · 魔力灌注", portraitTex: "HQ_UI_NPC_LOW_BODY.tga", ratio: 0.65, standHeroIdx: 4 },
      { id: "ariel", nameZh: "科保 阿莉爾", roleZh: "小隊角色切換 · 補給箱", portraitTex: "ARIEL_RURIEL.tga", ratio: 0.81, standHeroIdx: 5 },
    ];

    this.npcs = npcDefs.map((nd) => {
      const nb = this.stageWorld.lineMap.createBodyAtRatio(nd.ratio, false);
      // Pick a distinct El Search Party companion rig so the village feels bustling & alive!
      let hDef = HERO_ROSTER[nd.standHeroIdx % HERO_ROSTER.length];
      if (hDef.id === this.profile.heroId) {
        hDef = HERO_ROSTER[(nd.standHeroIdx + 1) % HERO_ROSTER.length];
      }
      const actor = new SkinnedActor3D(this.assets, this.renderer, hDef.primaryKsm, hDef.extraKsms, hDef.defaultEquip);
      actor.play(hDef.lobbyWaitClips, true, 1.0, 0);
      return {
        id: nd.id,
        nameZh: nd.nameZh,
        roleZh: nd.roleZh,
        portraitTex: nd.portraitTex,
        pos: nb.pos,
        yaw: Math.PI * 0.46, // face toward camera
        companionActor: actor,
      };
    });

    this.rebuildSkillIconsDom();
    this.renderModalDom();
  }

  private resetRunTelemetry() {
    const p = this.player;
    if (!p) return;
    p.comboScoreFull = 0;
    p.techScoreFull = 0;
    p.totalRecoveryHP = 0;
    p.skillsUsed.clear();
    p.killNormal = 0;
    p.killMiddleBoss = 0;
    p.killBoss = 0;
    p.runExp = 0;
    p.runEdCollected = 0;
    p.totalDamageDealt = 0;
    p.damageTaken = 0;
    p.maxCombo = 0;
    p.comboCount = 0;
  }

  /** CT_GAME path: original ranks + clear/rank EXP on run EXP (ResultProcess :2054-2063). */
  private completeDungeon() {
    const p = this.player;
    if (!p) {
      this.activeModal = "clearResult";
      this.renderModalDom();
      return;
    }
    const runExp = p.runExp;
    if (p.comboCount > 0) {
      p.comboScoreFull += bankComboScore(p.comboCount);
      p.comboCount = 0;
    }
    const ranks = computeDungeonRanks({
      dungeonIdAndDiff: EL_TREE_DUNGEON_ID,
      playSec: this.totalDungeonTime,
      comboScore: p.comboScoreFull,
      techScore: p.techScoreFull,
      skillsUsed: p.skillsUsed.size,
      totalGivenDamage: p.totalDamageDealt,
      totalAttackedDamage: p.damageTaken,
      totalRecoveryHP: p.totalRecoveryHP,
      baseHP: p.maxHp,
      kills: {
        normal: p.killNormal,
        lowElite: 0,
        highElite: 0,
        middleBoss: p.killMiddleBoss,
        boss: p.killBoss,
      },
    });
    // ResultProcess :2060/:2063 — both bonuses use run EXP (m_nEXP), not each other.
    const clearBonus = clearBonusExp(runExp); // floor(runExp * 0.3)
    const rankBonus = Math.floor(runExp * ranks.rankBonusRate); // rate already capped 0.15
    const levelBefore = this.profile.level;
    const oldExp = this.profile.exp;
    if (clearBonus > 0) {
      const ap = applyExp(this.profile.exp, clearBonus);
      this.profile.exp = ap.exp;
      this.profile.level = ap.level;
    }
    if (rankBonus > 0) {
      const ap = applyExp(this.profile.exp, rankBonus);
      this.profile.exp = ap.exp;
      this.profile.level = ap.level;
    }
    const edGained = p.runEdCollected; // coins already credited on pickup
    this.lastRunResult = {
      ranks,
      edGained,
      expGained: clearBonus + rankBonus,
      clearBonus,
      rankBonus,
      levelBefore,
      levelAfter: this.profile.level,
      oldExp,
      newExp: this.profile.exp,
    };
    // Rewards applied; CT_GAME caller plays win pose then opens the modal.
  }

  private startDungeon(diff: DungeonDifficulty) {
    this.mode = "dungeon";
    this.difficulty = diff;
    this.activeModal = "none";
    this.stageIndex = 0;
    this.totalDungeonTime = 0;
    this.dungeonCleared = false;
    this.npcs = [];
    this.lastRunResult = null;

    // Create fresh CombatPlayer & load Stage 1
    this.loadDungeonStage(0, true);
    this.resetRunTelemetry();
    this.rebuildSkillIconsDom();
    this.renderModalDom();
  }

  private loadDungeonStage(idx: number, resetPlayer: boolean) {
    this.stageIndex = idx;
    this.stageTime = 0;
    this.stageCleared = false;
    this.stageClearTimer = -1;
    this.enemies = [];
    this.vfxList = [];
    this.dmgList = [];
    this.lootList = [];
    this.camInitialized = false;

    const st = DUNGEON_STAGES[idx];
    this.stageWorld = new StageWorld3D(this.assets, this.renderer, st.worldLua, st.lineLua);
    this.audio.playBgm(st.bgm, true);

    // Player: red-team start index 0 — InitPosition(true, 0) → GetRedTeamStartPosition(0)
    if (resetPlayer || !this.player) {
      this.player = new CombatPlayer(this.assets, this.renderer, this.stageWorld.lineMap, this.profile);
    } else {
      this.player.state = "locomotion";
      this.player.mp = Math.min(this.player.maxMp, this.player.mp + 65);
    }
    this.player.body = this.stageWorld.lineMap.createBodyAtTeamStart(0, true);

    const dm = DIFF_META[this.difficulty];
    let gateSpawn: { pos: { x: number; y: number; z: number }; yaw: number } | null = null;
    this.stageHadClearTarget = st.npcs.some((n) => n.clearTarget === true);
    this.stageClearSpawned = false;

    for (const sp of st.npcs) {
      try {
        // Summoned mid-fight (Benders START) — handled after the roster loop
        if (sp.isSummoned) continue;
        // Gate post 626: decorative — not an enemy unit
        if (sp.isGatePost) {
          const body = this.stageWorld.lineMap.createBodyAtStartPos(sp.startPos, false);
          if (!gateSpawn) gateSpawn = { pos: { ...body.pos }, yaw: body.yawRad };
          continue;
        }
        const isGate = sp.isGate === true;
        const e = spawnStageEnemy(
          this.nextUid++,
          sp.archKey,
          sp.startPos,
          this.assets,
          this.renderer,
          this.stageWorld.lineMap,
          {
            npcId: sp.npcId,
            // CF: gate stays WAIT_INVINCIBLE while LiveActiveNPCNum() != 0
            invincible: isGate,
            monsterGrade: sp.monsterGrade ?? 0,
            isThing: sp.isThing === true,
          },
        );
        e.maxHp = Math.round(e.maxHp * dm.hpMult);
        e.hp = e.maxHp;
        e.arch = { ...e.arch, atk: Math.round(e.arch.atk * dm.atkMult) };
        if (isGate) {
          // Gate does not chase — CF gate is a static obstacle until opened
          e.arch = { ...e.arch, moveSpeed: 0, attackRange: 0 };
          e.body = this.stageWorld.lineMap.createBodyAtStartPos(sp.startPos, false);
          gateSpawn = { pos: { ...e.body.pos }, yaw: e.body.yawRad };
        }
        this.enemies.push(e);
        if (sp.clearTarget) this.stageClearSpawned = true;
      } catch (err) {
        console.error(`spawn failed npc ${sp.npcId}/${sp.archKey}@${sp.startPos}:`, err);
      }
    }

    // Fallback gate marker if only gate mesh is used without enemy (village path keeps ratio)
    if (gateSpawn) {
      this.gatePos = gateSpawn.pos;
      this.gateYaw = gateSpawn.yaw;
    } else {
      const gBody = this.stageWorld.lineMap.createBodyAtRatio(0.95, false);
      this.gatePos = gBody.pos;
      this.gateYaw = gBody.yawRad;
    }

    // Benders START_STATE → BENDERS_START_START_FUNC: CreateNPCReq_LUA2(134, delay 0.01).
    // 134 is NOT in NPC_GROUP; it is summoned when the boss fight begins.
    if (st.isBossStage) {
      const summon = st.npcs.find((n) => n.clearTarget === true && n.npcId === 134);
      if (summon && !this.enemies.some((e) => e.npcId === 134)) {
        try {
          const e = spawnStageEnemy(
            this.nextUid++,
            summon.archKey,
            summon.startPos,
            this.assets,
            this.renderer,
            this.stageWorld.lineMap,
            { npcId: summon.npcId },
          );
          e.maxHp = Math.round(e.maxHp * dm.hpMult);
          e.hp = e.maxHp;
          e.arch = { ...e.arch, atk: Math.round(e.arch.atk * dm.atkMult) };
          this.enemies.push(e);
          this.stageClearSpawned = true;
        } catch (err) {
          console.error("summon 134 failed:", err);
        }
      }
      this.bossWarningTimer = 2.4;
      this.audio.playSkillCast(3);
    } else {
      this.bossWarningTimer = 0;
    }
  }

  /**
   * Original clear-check (X2DungeonSubStage): CC_KILL_NPC_TYPE on CLEAR_COND NPC_ID.
   * Stage0/1 clear when gate 625 dies; Stage2 when 134 dies → CT_GAME.
   * No player walk-to-portal (that was self-invented).
   */
  private checkSubStageClear() {
    if (this.stageCleared || this.stageClearTimer >= 0 || !this.stageHadClearTarget) return;
    const st = DUNGEON_STAGES[this.stageIndex];
    const clearId = st.npcs.find((n) => n.clearTarget)?.npcId;
    if (clearId === undefined) return;
    // originalCount guard: if clear target never spawned this stage, never clear
    if (!this.stageClearSpawned) return;
    // Still alive?
    if (this.enemies.some((e) => e.npcId === clearId && e.state !== "dead")) return;

    this.stageCleared = true;
    // DELAY_TIME_CLEAR_SUB_STAGE absent from El Tree CLEAR_COND → C++ default 0.0f:
    // ClearSubStage fires the same frame the kill condition is met.
    this.stageClearTimer = 0;
  }

  /** Gate CF: while LiveActiveNPCNum()!=0 gate stays invincible; ==0 → open. */
  private updateGateInvincibility() {
    // LiveActiveNPCNum: TN_MONSTER + IsActiveMonster — things (IS_NPC=FALSE) and gates excluded.
    const liveActive = this.enemies.filter(
      (e) =>
        e.state !== "dead" &&
        e.npcId !== undefined &&
        e.npcId !== 625 &&
        e.npcId !== 626 &&
        e.isThing !== true,
    ).length;
    for (const e of this.enemies) {
      if (e.npcId === 625 && e.invincible && liveActive === 0 && e.state !== "dead") {
        e.invincible = false;
        this.audio.playSkillCast(2);
      }
    }
  }

  private buildBaseHudDom() {
    this.overlay.innerHTML = `
      <div class="els-root">
        <!-- 3D Projected Nameplates & Floating Damage Numbers -->
        <div id="els-world-layer" style="position:absolute; inset:0; pointer-events:none; overflow:hidden;"></div>

        <!-- Top-Left Classic Elsword Character Gauge -->
        <div class="els-hud-tl">
          <div class="els-hud-badge">
            <div style="font-size:11px; color:#93c5fd; font-weight:800;">LV</div>
            <div id="hud-lvl" style="font-size:22px; font-weight:900; color:#ffd54f; line-height:1;">1</div>
            <div id="hud-hero-short" style="font-size:10px; font-weight:800; color:#fff; margin-top:2px;">艾索德</div>
          </div>

          <div style="display:flex; flex-direction:column; gap:5px;">
            <div style="display:flex; align-items:center; gap:8px;">
              <div id="hud-beads" style="display:flex; gap:5px;"></div>
              <span id="hud-ed" style="font-size:12px; font-weight:800; color:#fde047; text-shadow:0 1px 4px #000;">0 ED</span>
            </div>

            <div class="els-bar-track">
              <div id="hud-hp-fill" class="els-bar-fill-hp" style="width:100%;"></div>
              <div id="hud-hp-text" class="els-bar-text">3800 / 3800</div>
            </div>

            <div class="els-bar-track">
              <div id="hud-mp-fill" class="els-bar-fill-mp" style="width:50%;"></div>
              <div class="els-mp-tick" style="left:33.33%;"></div>
              <div class="els-mp-tick" style="left:66.66%;"></div>
              <div id="hud-mp-text" class="els-bar-text">MP 150 / 300</div>
            </div>
          </div>
        </div>

        <!-- Top-Right Stage Title & Action Buttons -->
        <div style="position:absolute; top:14px; right:16px; display:flex; flex-direction:column; align-items:flex-end; gap:8px;">
          <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
            <button id="btn-open-map" class="els-btn els-btn-crimson" style="padding:6px 12px; font-size:12px;">⚔ 副本開始 (M)</button>
            <button id="btn-open-inv" class="els-btn els-btn-gold" style="padding:6px 12px; font-size:12px;">🎒 裝備時裝 (I)</button>
            <button id="btn-switch-mode" class="els-btn" style="padding:6px 12px; font-size:12px;">🏰 回魔奇村莊</button>
            <button id="btn-back-char" class="els-btn" style="padding:6px 12px; font-size:12px;">👥 切換角色</button>
            <button id="btn-help" class="els-btn" style="padding:6px 10px; font-size:12px;">❓ 出招表</button>
            <button id="btn-mute" class="els-btn" style="padding:6px 10px; font-size:12px;">🔊</button>
          </div>
        </div>

        <!-- Boss Multi-Bar Gauge -->
        <div id="hud-boss-wrap" class="els-boss-hud" style="display:none;">
          <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:5px;">
            <span id="hud-boss-name" style="font-size:15px; font-weight:900; color:#fca5a5;">BOSS · 盜賊頭目 班德斯</span>
            <span id="hud-boss-hp" style="font-size:12px; font-weight:800; color:#fde047;">13500 / 13500</span>
          </div>
          <div style="height:14px; background:rgba(0,0,0,0.75); border-radius:7px; overflow:hidden; border:1px solid rgba(255,150,150,0.5);">
            <div id="hud-boss-fill" style="height:100%; width:100%; background:linear-gradient(90deg,#991b1b,#ef4444,#fbbf24); transition:width 0.1s;"></div>
          </div>
        </div>

        <!-- Boss Warning & Stage Clear GO! Prompt -->
        <div id="hud-boss-warn" style="display:none; position:absolute; inset:0; align-items:center; justify-content:center; background:rgba(120,0,15,0.28); pointer-events:none;">
          <div style="background:linear-gradient(90deg,transparent,rgba(153,27,27,0.92),transparent); padding:20px 90px; border-top:2px solid #fca5a5; border-bottom:2px solid #fca5a5; text-align:center;">
            <div style="font-size:42px; font-weight:900; letter-spacing:6px; color:#fecaca; text-shadow:0 0 20px #ef4444;">⚠ WARNING ⚠</div>
            <div style="font-size:20px; font-weight:900; color:#fde047; margin-top:4px;">首領登場 · 巨斧盜賊頭目「班德斯 BENDERS」</div>
          </div>
        </div>

        <!-- Combo Counter -->
        <div id="hud-combo" class="els-combo-box" style="display:none;"></div>

        <!-- Bottom-Left Controls Strip -->
        <div style="position:absolute; left:16px; bottom:16px; background:rgba(7,15,32,0.82); border:1px solid rgba(125,211,252,0.35); border-radius:9px; padding:7px 13px; font-size:11.5px; color:#dbeafe;">
          <b>← →</b> 移動 (連按衝刺) · <b>↑/Space</b> 二段跳 · <b>Z / X</b> 連擊 · <b>A S D C</b> 必殺技 · <b>Ctrl</b> 覺醒 · <b>F</b> 互動/進門
        </div>

        <!-- Bottom-Right Quick Potions + 4 Skill Slots -->
        <div class="els-skill-bar">
          <div style="display:flex; gap:6px;" id="hud-potion-group">
            <div class="els-slot" data-pot="1" style="width:46px; height:46px;" title="生命藥水 (按鍵 1)">
              <span class="els-slot-key">1</span>
              <div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; font-size:20px;">🧪</div>
              <span class="els-slot-mp" id="pot-cnt-0">5</span>
            </div>
            <div class="els-slot" data-pot="2" style="width:46px; height:46px;" title="魔力藥水 +150 MP (按鍵 2)">
              <span class="els-slot-key">2</span>
              <div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; font-size:20px;">💧</div>
              <span class="els-slot-mp" id="pot-cnt-1">5</span>
            </div>
            <div class="els-slot" data-pot="3" style="width:46px; height:46px;" title="艾爾覺醒秘藥 (按鍵 3)">
              <span class="els-slot-key">3</span>
              <div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; font-size:20px;">🔥</div>
              <span class="els-slot-mp" id="pot-cnt-2">2</span>
            </div>
          </div>

          <div id="hud-skills-group" style="display:flex; gap:7px;"></div>
        </div>

        <!-- Skill Cut-In Layer -->
        <div id="els-cutin-layer" class="els-cutin" style="display:none;"></div>

        <!-- Interactive Modal Layer (Dungeon Map / Inventory / NPC Shop / Clear Result) -->
        <div id="els-modal-layer"></div>
      </div>
    `;

    this.domRefs.worldLayer = this.overlay.querySelector("#els-world-layer") as HTMLElement;
    this.domRefs.hpFill = this.overlay.querySelector("#hud-hp-fill") as HTMLElement;
    this.domRefs.hpText = this.overlay.querySelector("#hud-hp-text") as HTMLElement;
    this.domRefs.mpFill = this.overlay.querySelector("#hud-mp-fill") as HTMLElement;
    this.domRefs.mpText = this.overlay.querySelector("#hud-mp-text") as HTMLElement;
    this.domRefs.beads = this.overlay.querySelector("#hud-beads") as HTMLElement;
    this.domRefs.lvlBadge = this.overlay.querySelector("#hud-lvl") as HTMLElement;
    this.domRefs.edText = this.overlay.querySelector("#hud-ed") as HTMLElement;
    this.domRefs.bossWrap = this.overlay.querySelector("#hud-boss-wrap") as HTMLElement;
    this.domRefs.bossName = this.overlay.querySelector("#hud-boss-name") as HTMLElement;
    this.domRefs.bossFill = this.overlay.querySelector("#hud-boss-fill") as HTMLElement;
    this.domRefs.bossHpText = this.overlay.querySelector("#hud-boss-hp") as HTMLElement;
    this.domRefs.comboWrap = this.overlay.querySelector("#hud-combo") as HTMLElement;
    this.domRefs.bossWarn = this.overlay.querySelector("#hud-boss-warn") as HTMLElement;
    this.domRefs.cutInLayer = this.overlay.querySelector("#els-cutin-layer") as HTMLElement;
    this.domRefs.modalLayer = this.overlay.querySelector("#els-modal-layer") as HTMLElement;
    this.domRefs.potionCounts = [
      this.overlay.querySelector("#pot-cnt-0") as HTMLElement,
      this.overlay.querySelector("#pot-cnt-1") as HTMLElement,
      this.overlay.querySelector("#pot-cnt-2") as HTMLElement,
    ];

    this.overlay.querySelector("#btn-open-map")?.addEventListener("click", () => {
      this.audio.playUiClick(820);
      this.activeModal = this.activeModal === "dungeonMap" ? "none" : "dungeonMap";
      this.renderModalDom();
    });

    this.overlay.querySelector("#btn-open-inv")?.addEventListener("click", () => {
      this.audio.playUiClick(820);
      this.activeModal = this.activeModal === "inventory" ? "none" : "inventory";
      this.renderModalDom();
    });

    this.overlay.querySelector("#btn-switch-mode")?.addEventListener("click", () => {
      this.audio.playUiClick(720);
      if (this.mode !== "village") this.loadVillage();
    });

    this.overlay.querySelector("#btn-back-char")?.addEventListener("click", () => {
      this.audio.playUiClick(620);
      this.onBackToLobby();
    });

    this.overlay.querySelector("#btn-help")?.addEventListener("click", () => {
      this.audio.playUiClick(760);
      this.activeModal = this.activeModal === "controls" ? "none" : "controls";
      this.renderModalDom();
    });

    const muteBtn = this.overlay.querySelector("#btn-mute") as HTMLElement;
    muteBtn?.addEventListener("click", () => {
      const m = this.audio.toggleMute();
      muteBtn.textContent = m ? "🔇" : "🔊";
    });

    this.overlay.querySelectorAll<HTMLElement>("[data-pot]").forEach((el) => {
      el.addEventListener("click", () => {
        const code = `Digit${el.dataset.pot}`;
        window.dispatchEvent(new KeyboardEvent("keydown", { code }));
        setTimeout(() => window.dispatchEvent(new KeyboardEvent("keyup", { code })), 40);
      });
    });
  }

  private rebuildSkillIconsDom() {
    const heroShort = this.overlay.querySelector("#hud-hero-short");
    if (heroShort && this.player) heroShort.textContent = this.player.hero.nameZh;

    const wrap = this.overlay.querySelector("#hud-skills-group") as HTMLElement;
    if (!wrap || !this.player) return;

    const fallbackEmoji = ["⚔️", "🌪️", "🌋", "✨"];
    wrap.innerHTML = this.player.hero.skills
      .map((sk, idx) => {
        const iconUrl = sk.iconTex ? this.assets.getTextureDataUrl(sk.iconTex) : null;
        return `
          <div class="els-slot" data-sk="${sk.keyLabel}" title="${sk.nameZh} (${sk.mpCost} MP)">
            <span class="els-slot-key">${sk.keyLabel}</span>
            ${
              iconUrl
                ? `<img src="${iconUrl}" style="width:100%; height:100%; object-fit:cover;" />`
                : `<div style="width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; background:radial-gradient(circle, rgba(56,189,248,0.28), transparent);">
                    <span style="font-size:19px;">${fallbackEmoji[idx]}</span>
                    <span style="font-size:9.5px; font-weight:800; color:#e2e8f0;">${sk.nameZh.slice(0, 4)}</span>
                  </div>`
            }
            <span class="els-slot-mp">${sk.mpCost}</span>
            <div class="els-slot-cd" style="display:none;"></div>
          </div>
        `;
      })
      .join("");

    this.domRefs.skillSlots = Array.from(wrap.querySelectorAll<HTMLElement>("[data-sk]")).map((root) => {
      root.addEventListener("click", () => {
        const code = `Key${root.dataset.sk}`;
        window.dispatchEvent(new KeyboardEvent("keydown", { code }));
        setTimeout(() => window.dispatchEvent(new KeyboardEvent("keyup", { code })), 40);
      });
      return { root, cd: root.querySelector(".els-slot-cd") as HTMLElement };
    });
  }

  private renderModalDom() {
    const ml = this.domRefs.modalLayer;
    if (!ml) return;
    if (this.activeModal === "none") {
      ml.innerHTML = "";
      return;
    }

    if (this.activeModal === "dungeonMap") {
      const mapUrl = this.assets.getTextureDataUrl("DLG_UI_Town_RUBEN_Map01.dds") ?? "";
      ml.innerHTML = `
        <div class="els-click" style="position:fixed; inset:0; background:rgba(3,8,20,0.72); display:flex; align-items:center; justify-content:center; z-index:30;">
          <div class="els-panel" style="width:min(680px, 92vw); padding:22px 24px; position:relative; overflow:hidden;">
            ${mapUrl ? `<img src="${mapUrl}" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; opacity:0.26; pointer-events:none;" />` : ""}
            <div style="position:relative; z-index:2;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
                <div>
                  <div style="font-size:12px; color:#7dd3fc; font-weight:800;">RUBEN REGION DUNGEON SELECT</div>
                  <div style="font-size:24px; font-weight:900; color:#ffd54f;">魔奇地區副本選擇 · 1-1 艾爾之樹</div>
                </div>
                <button id="modal-close" class="els-btn" style="padding:6px 12px;">✕ 關閉</button>
              </div>

              <div style="background:rgba(8,18,38,0.86); border:1px solid rgba(125,211,252,0.35); border-radius:10px; padding:14px 16px; margin-bottom:14px;">
                <div style="font-size:15px; font-weight:900; color:#fff; margin-bottom:4px;">
                  🌲 艾爾之樹 (Tree of El) — 全 3 區真實 3D 浮島關卡
                </div>
                <div style="font-size:12.5px; color:#cbd5e1; line-height:1.6;">
                  盜賊頭目<b>「班德斯 Benders」</b>率領威廉噗魯潛入了神聖的艾爾之樹！突破森林入口與精靈浮島，擊敗班德斯奪回艾爾結晶！
                </div>
              </div>

              <div style="font-size:13px; font-weight:800; color:#fde047; margin-bottom:8px;">難度：</div>
              <div style="display:grid; grid-template-columns:1fr; gap:10px; margin-bottom:18px;">
                <div class="els-channel-item active" style="flex-direction:column; align-items:flex-start; gap:4px; padding:12px;">
                  <div style="font-size:14px; font-weight:900; color:#4ade80;">普通 NORMAL ★</div>
                  <div style="font-size:11.5px; color:#dbeafe;">艾爾之樹僅開放一般難度 (Dungeon_Ruben_El_Tree_Normal)</div>
                </div>
              </div>

              <div style="display:flex; justify-content:flex-end; gap:10px;">
                <button id="btn-launch-dg" class="els-btn els-btn-crimson" style="padding:12px 28px; font-size:16px;">
                  ⚔ 立即出發挑戰 (Enter)
                </button>
              </div>
            </div>
          </div>
        </div>
      `;
      ml.querySelector("#modal-close")?.addEventListener("click", () => {
        this.activeModal = "none";
        this.renderModalDom();
      });
      ml.querySelector("#btn-launch-dg")?.addEventListener("click", () => {
        this.audio.playSkillCast(3);
        this.startDungeon(this.difficulty);
      });
      return;
    }

    if (this.activeModal === "inventory") {
      ml.innerHTML = `
        <div class="els-click" style="position:fixed; inset:0; background:rgba(3,8,20,0.70); display:flex; align-items:center; justify-content:center; z-index:30;">
          <div class="els-panel" style="width:min(620px, 92vw); padding:20px 24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
              <div style="font-size:21px; font-weight:900; color:#ffd54f;">🎒 角色裝備與 3D 時裝衣櫥</div>
              <button id="modal-close" class="els-btn" style="padding:6px 12px;">✕ 關閉 (I)</button>
            </div>

            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-bottom:14px;">
              <div style="background:rgba(0,0,0,0.38); padding:10px; border-radius:8px;">
                <div style="font-size:11px; color:#94a3b8;">目前角色</div>
                <div style="font-size:16px; font-weight:900;">${this.player.hero.nameZh} Lv.${this.profile.level}</div>
              </div>
              <div style="background:rgba(0,0,0,0.38); padding:10px; border-radius:8px;">
                <div style="font-size:11px; color:#94a3b8;">綜合攻擊力</div>
                <div style="font-size:16px; font-weight:900; color:#fbbf24;">${this.player.effectiveAtk} ATK</div>
              </div>
              <div style="background:rgba(0,0,0,0.38); padding:10px; border-radius:8px;">
                <div style="font-size:11px; color:#94a3b8;">持有艾爾幣</div>
                <div style="font-size:16px; font-weight:900; color:#4ade80;">${this.profile.ed.toLocaleString()} ED</div>
              </div>
            </div>

            ${
              this.player.hero.id === "elsword"
                ? `
              <div style="font-size:13px; font-weight:800; color:#7dd3fc; margin-bottom:8px;">
                ✦ 點擊即時切換艾索德 3D 武器與晉級鎧甲 (立即套用至場上 3D 模型！)：
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:14px;">
                ${ELSWORD_AVATAR_PRESETS.map(
                  (p) => `
                  <div class="els-channel-item ${p.id === this.profile.elswordPresetId ? "active" : ""}" data-eq="${p.id}" style="flex-direction:column; align-items:flex-start; gap:4px; padding:12px;">
                    <div style="font-size:14px; font-weight:900; color:#fff;">${p.nameZh}</div>
                    <div style="font-size:11.5px; color:#fde047;">攻擊 +${p.bonusAtk} · 生命 +${p.bonusHp}</div>
                  </div>
                `,
                ).join("")}
              </div>
            `
                : `
              <div style="background:rgba(15,30,62,0.7); padding:12px; border-radius:8px; margin-bottom:14px; font-size:13px; color:#dbeafe;">
                目前穿戴：<b>${this.player.hero.nameZh} 專屬冒險者全套 3D 裝備</b>。切換為「艾索德」可體驗領主騎士/符文殺手/遠古魔龍巨劍即時 3D 換裝！
              </div>
            `
            }

            <div style="font-size:13px; font-weight:800; color:#7dd3fc; margin-bottom:8px;">✦ 快速切換操控英雄：</div>
            <div style="display:grid; grid-template-columns:repeat(6, 1fr); gap:6px;">
              ${HERO_ROSTER.map(
                (h) => `
                <button class="els-btn ${h.id === this.profile.heroId ? "els-btn-gold" : ""}" data-switch-hero="${h.id}" style="padding:8px 4px; font-size:12px;">
                  ${h.nameZh}
                </button>
              `,
              ).join("")}
            </div>
          </div>
        </div>
      `;
      ml.querySelector("#modal-close")?.addEventListener("click", () => {
        this.activeModal = "none";
        this.renderModalDom();
      });
      ml.querySelectorAll<HTMLElement>("[data-eq]").forEach((el) => {
        el.addEventListener("click", () => {
          this.profile.elswordPresetId = el.dataset.eq!;
          this.player.refreshAvatar(this.profile);
          this.audio.playSkillCast(1);
          this.renderModalDom();
        });
      });
      ml.querySelectorAll<HTMLElement>("[data-switch-hero]").forEach((el) => {
        el.addEventListener("click", () => {
          this.profile.heroId = el.dataset.switchHero!;
          const oldPos = { ...this.player.body.pos };
          const oldLine = this.player.body.lineIndex;
          const oldT = this.player.body.t;
          this.player = new CombatPlayer(this.assets, this.renderer, this.stageWorld.lineMap, this.profile);
          this.player.body.pos = oldPos;
          this.player.body.lineIndex = oldLine;
          this.player.body.t = oldT;
          this.rebuildSkillIconsDom();
          this.audio.playSkillCast(2);
          this.renderModalDom();
        });
      });
      return;
    }

    if (this.activeModal === "npc" && this.activeNpc) {
      const npc = this.activeNpc;
      const pUrl = this.assets.getTextureDataUrl(npc.portraitTex) ?? "";
      let bodyHtml = "";

      if (npc.id === "hagus") {
        const qStep = this.profile.questStep;
        bodyHtml = `
          <div style="font-size:14px; line-height:1.7; color:#e2e8f0; margin-bottom:14px;">
            ${
              qStep === 0
                ? "「年輕的冒險者啊！盜賊<b>班德斯</b>剛剛搶走了魔奇村神聖的艾爾結晶，逃往東邊的<b>艾爾之樹</b>了！拜託你前往奪回結晶！」"
                : qStep === 1
                  ? "「前往村莊最右側的傳送門（或按下 <b>M</b>）挑戰<b>1-1 艾爾之樹</b>，擊敗第三區的頭目班德斯吧！」"
                  : "「太感謝你了！艾爾之樹重獲光明！」"
            }
          </div>
          <div style="display:flex; gap:10px;">
            ${
              qStep === 0
                ? `<button id="npc-quest-accept" class="els-btn els-btn-gold">📜 接受史詩任務</button>`
                : qStep >= 2
                  ? `<button id="npc-quest-reward" class="els-btn els-btn-gold">🏆 回報任務完成</button>`
                  : `<button id="npc-go-dg" class="els-btn els-btn-crimson">⚔ 立即前往艾爾之樹副本</button>`
            }
          </div>
        `;
      } else if (npc.id === "anne") {
        bodyHtml = `
          <div style="font-size:13.5px; line-height:1.6; color:#e2e8f0; margin-bottom:12px;">
            「歡迎光臨魔奇武器與鍊金商店！出發副本前別忘了補充生命與魔力藥水喔！」(持有：<b style="color:#fde047;">${this.profile.ed} ED</b>)
          </div>
          <div style="display:grid; grid-template-columns:repeat(2,1fr); gap:8px; margin-bottom:12px;">
            <!-- ItemTemplet 77000 초급 포션 / 77010 초급 마나포션 — Price col (SPT_GP=ED) -->
            <button class="els-btn" data-buy="hp">🧪 生命藥水<br/><span style="font-size:11px; color:#fde047;">100 ED</span></button>
            <button class="els-btn" data-buy="mp">💧 魔力藥水<br/><span style="font-size:11px; color:#fde047;">150 ED</span></button>
          </div>
          <button id="npc-open-wardrobe" class="els-btn els-btn-gold" style="width:100%;">✨ 開啟 3D 晉級時裝與武器換裝間</button>
        `;
      } else if (npc.id === "lowe") {
        bodyHtml = `
          <div style="font-size:13.5px; line-height:1.65; color:#e2e8f0; margin-bottom:12px;">
            「我是魔奇騎士團教官羅爾！記住艾爾戰鬥精髓：<br/>
            1. 連按兩次 <b>→→</b> 衝刺接近敵人，接 <b>Z Z Z Z</b> 累積魔力！<br/>
            2. 魔力達 100/200/300 時按 <b>A / S / D / C</b> 施放無敵必殺技！<br/>
            3. 按下 <b>Ctrl</b> 引爆艾爾覺醒珠，攻擊力提升 30%！」
          </div>
          <button id="npc-full-buff" class="els-btn els-btn-gold">📖 完成連段教學講解</button>
        `;
      } else {
        bodyHtml = `
          <div style="font-size:13.5px; line-height:1.65; color:#e2e8f0; margin-bottom:12px;">
            「冒險者你好！科保公司為慶祝 2014 港版紀念伺服器開放，特別準備了免費冒險支援箱，還可以隨時切換小隊成員喔！」
          </div>
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <button id="npc-cobo-gift" class="els-btn els-btn-gold" ${this.coboGiftClaimed ? "disabled style='opacity:0.5;'" : ""}>
              💬 ${this.coboGiftClaimed ? "已聽完科保說明" : "聽取科保公司說明"}
            </button>
            <button id="npc-open-wardrobe" class="els-btn">👥 切換角色 / 3D 時裝</button>
          </div>
        `;
      }

      ml.innerHTML = `
        <div class="els-click" style="position:fixed; inset:0; background:rgba(3,8,20,0.62); display:flex; align-items:flex-end; justify-content:center; padding-bottom:44px; z-index:30;">
          <div class="els-panel" style="width:min(700px, 94vw); padding:20px 24px; display:flex; gap:20px; align-items:center;">
            ${
              pUrl
                ? `<img src="${pUrl}" style="width:148px; height:148px; object-fit:contain; border-radius:10px; background:rgba(255,255,255,0.06); border:1px solid rgba(255,213,79,0.4);" />`
                : ""
            }
            <div style="flex:1;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                <div>
                  <span style="font-size:20px; font-weight:900; color:#ffd54f;">${npc.nameZh}</span>
                  <span style="font-size:12px; color:#7dd3fc; margin-left:8px;">${npc.roleZh}</span>
                </div>
                <button id="modal-close" class="els-btn" style="padding:5px 12px; font-size:12px;">離開對話</button>
              </div>
              ${bodyHtml}
            </div>
          </div>
        </div>
      `;

      ml.querySelector("#modal-close")?.addEventListener("click", () => {
        this.activeModal = "none";
        this.renderModalDom();
      });
      ml.querySelector("#npc-quest-accept")?.addEventListener("click", () => {
        // Original village dialogue grants no free ED — quest flags only.
        this.profile.questStep = 1;
        this.audio.playSkillCast(2);
        this.renderModalDom();
      });
      ml.querySelector("#npc-quest-reward")?.addEventListener("click", () => {
        this.profile.questStep = 2;
        this.audio.playSkillCast(3);
        this.renderModalDom();
      });
      ml.querySelector("#npc-go-dg")?.addEventListener("click", () => {
        this.activeModal = "dungeonMap";
        this.renderModalDom();
      });
      ml.querySelector("#npc-open-wardrobe")?.addEventListener("click", () => {
        this.activeModal = "inventory";
        this.renderModalDom();
      });
      // ItemTemplet.xlsx: 77000=100 ED, 77010=150 ED (Price / PriceType GP). No priced awakening potion.
      ml.querySelectorAll<HTMLElement>("[data-buy]").forEach((el) => {
        el.addEventListener("click", () => {
          const kind = el.dataset.buy!;
          const cost = kind === "mp" ? 150 : 100;
          if (this.profile.ed < cost) return;
          this.profile.ed -= cost;
          if (kind === "hp") this.profile.hpPotions += 1;
          else this.profile.mpPotions += 1;
          this.audio.playUiClick(950);
          this.renderModalDom();
        });
      });
      ml.querySelector("#npc-full-buff")?.addEventListener("click", () => {
        // Tutorial text only — no free full heal / awaken beads (self-invented).
        this.audio.playSkillCast(3);
        this.activeModal = "none";
        this.renderModalDom();
      });
      ml.querySelector("#npc-cobo-gift")?.addEventListener("click", () => {
        if (this.coboGiftClaimed) return;
        this.coboGiftClaimed = true;
        // No free ED/potions — original Cobo NPC has no such gift.
        this.audio.playSkillCast(3);
        this.renderModalDom();
      });
      return;
    }

    if (this.activeModal === "controls") {
      ml.innerHTML = `
        <div class="els-click" style="position:fixed; inset:0; background:rgba(3,8,20,0.72); display:flex; align-items:center; justify-content:center; z-index:30;">
          <div class="els-panel" style="width:min(540px, 92vw); padding:20px 24px;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
              <div style="font-size:20px; font-weight:900; color:#ffd54f;">⚔ 艾爾之光 連段與技能出招表</div>
              <button id="modal-close" class="els-btn" style="padding:5px 12px;">✕ 關閉</button>
            </div>
            <div style="font-size:13px; line-height:1.85; color:#e2e8f0;">
              • <b>基本連擊</b>：<b>Z → Z → Z → Z</b> (快速四連斬，穩定回魔)<br/>
              • <b>重擊挑空</b>：<b>X → X → X</b> (高傷破防擊飛)<br/>
              • <b>衝刺突襲</b>：連按 <b>→→</b> (或按住 Shift) + <b>Z</b> 或 <b>X</b><br/>
              • <b>空中斬擊</b>：<b>↑ / Space</b> 二段跳躍中按 <b>Z</b> (按 <b>↓ + Space</b> 可下跳平台)<br/>
              • <b>四大必殺技</b>：<b>A</b> (70 MP) · <b>S</b> (100 MP) · <b>D</b> (180 MP) · <b>C</b> (250 MP 終極奧義)<br/>
              • <b>艾爾覺醒</b>：<b>Ctrl</b> 或 <b>V</b> (爆發紅蓮霸體氣場，全傷害 +30%)<br/>
              • <b>快捷鍵</b>：<b>1/2/3</b> 喝藥水 · <b>I</b> 3D 換裝衣櫥 · <b>M</b> 副本選單 · <b>F</b> 對話/進門
            </div>
          </div>
        </div>
      `;
      ml.querySelector("#modal-close")?.addEventListener("click", () => {
        this.activeModal = "none";
        this.renderModalDom();
      });
      return;
    }

    if (this.activeModal === "clearResult") {
      const r = this.lastRunResult;
      const rankKey = r ? RANK_NAME[r.ranks.total] : "D";
      const rankTexMap: Record<string, string> = {
        SS: "HQ_Rank_SS.dds", S: "HQ_Rank_S.dds", A: "HQ_Rank_A.dds",
        B: "HQ_Rank_B.dds", C: "HQ_Rank_C.dds", D: "HQ_Rank_D.dds", F: "HQ_Rank_F.dds",
      };
      const rankUrl = this.assets.getTextureDataUrl(rankTexMap[rankKey] ?? "") ?? "";
      const axisRow = (label: string, rt: number, raw?: number) => {
        const name = RANK_NAME[rt];
        const rawTxt = raw !== undefined ? ` <small style="opacity:.55">(${raw.toFixed(1)})</small>` : "";
        return `<div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.85;">
          <span style="color:#94a3b8;">${label}</span>
          <b class="ws-rank rt-${rt}" style="color:#ffd54f;">${name}${rawTxt}</b>
        </div>`;
      };
      const levelLine = r && r.levelAfter > r.levelBefore
        ? `<div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.85;">
             <span style="color:#94a3b8;">角色等級</span>
             <b style="color:#4ade80;">Lv.${r.levelBefore} → Lv.${r.levelAfter} UP!</b>
           </div>`
        : `<div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.85;">
             <span style="color:#94a3b8;">角色等級</span>
             <b style="color:#e2e8f0;">Lv.${this.profile.level}</b>
           </div>`;
      ml.innerHTML = `
        <div class="els-click" style="position:fixed; inset:0; background:rgba(3,8,20,0.62); display:flex; align-items:center; justify-content:center; z-index:30;">
          <div class="els-panel" style="width:min(580px, 92vw); padding:24px 28px; text-align:center;">
            <div style="font-size:13px; font-weight:800; color:#7dd3fc; letter-spacing:2px;">DUNGEON CLEAR · 副本完全突破！</div>
            <div style="font-size:26px; font-weight:900; color:#ffd54f; margin:4px 0 12px;">
              艾爾之樹 · 擊破盜賊頭目班德斯！
            </div>

            <div style="display:flex; align-items:center; justify-content:center; gap:26px; margin-bottom:16px;">
              ${
                rankUrl
                  ? `<img src="${rankUrl}" style="width:120px; height:120px; object-fit:contain; filter:drop-shadow(0 0 18px rgba(255,215,64,0.65));" />`
                  : `<div style="font-size:68px; font-weight:900; color:#ffd54f;">${rankKey}</div>`
              }
              <div style="text-align:left; font-size:14px; line-height:1.7; color:#e2e8f0; width:260px;">
                ${axisRow("通關時間 (Time)", r?.ranks.time ?? 0, r?.ranks.timeRaw)}
                ${axisRow("受傷 (Damage)", r?.ranks.damaged ?? 0, r?.ranks.damageRaw)}
                ${axisRow("連段 (Combo)", r?.ranks.combo ?? 0, r?.ranks.comboRaw)}
                ${axisRow("技術 (Tech)", r?.ranks.technical ?? 0, r?.ranks.techRaw)}
                <div style="border-top:1px solid rgba(148,163,184,.25); margin:6px 0;"></div>
                <div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.85;">
                  <span style="color:#94a3b8;">EXP</span>
                  <b style="color:#4ade80;">+${r?.expGained ?? 0} <small style="opacity:.6">(clear ${r?.clearBonus ?? 0} + rank ${r?.rankBonus ?? 0})</small></b>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.85;">
                  <span style="color:#94a3b8;">ED 收集</span>
                  <b style="color:#fde047;">+${(r?.edGained ?? 0).toLocaleString()}</b>
                </div>
                ${levelLine}
                <div style="display:flex;justify-content:space-between;font-size:13px;line-height:1.85;">
                  <span style="color:#94a3b8;">Max Combo</span>
                  <b>${this.player?.maxCombo ?? 0} HITS</b>
                </div>
              </div>
            </div>

            <div style="display:flex; justify-content:center; gap:14px;">
              <button id="btn-res-replay" class="els-btn els-btn-crimson" style="padding:12px 24px; font-size:15px;">
                ⚔ 再次挑戰副本
              </button>
              <button id="btn-res-village" class="els-btn els-btn-gold" style="padding:12px 24px; font-size:15px;">
                🏰 凱旋返回魔奇村莊
              </button>
            </div>
          </div>
        </div>
      `;
      ml.querySelector("#btn-res-replay")?.addEventListener("click", () => {
        this.audio.playSkillCast(2);
        this.startDungeon(this.difficulty);
      });
      ml.querySelector("#btn-res-village")?.addEventListener("click", () => {
        this.audio.playUiClick(820);
        this.loadVillage();
      });
    }
  }

  private triggerSkillCutIn(sk: SkillDef, cutInTex: string) {
    this.freezeEnemiesTimer = 0.36;
    const layer = this.domRefs.cutInLayer;
    if (!layer) return;
    const url = this.assets.getTextureDataUrl(cutInTex);
    layer.style.display = "block";
    layer.innerHTML = `
      <div class="els-cutin-streak"></div>
      ${url ? `<img class="els-cutin-img" src="${url}" />` : ""}
      <div class="els-cutin-title">${sk.nameZh} <span style="font-size:20px; color:#bae6fd;">${sk.nameEn}</span></div>
    `;
    setTimeout(() => {
      layer.style.display = "none";
    }, 860);
  }

  private spawnMonsterLoot(pos: Vec3, isBoss: boolean, enemy?: import("../game/combat.ts").EnemyUnit) {
    const p = this.player;
    const npcId = enemy?.npcId;
    // Stage NPC_GROUP MONSTER_GRADE (MG_NORMAL=0 / MG_BOSS=1 / MG_MIDDLE=2); things never pay EXP.
    const grade: 0 | 1 | 2 = enemy?.isThing ? 0 : (enemy?.monsterGrade ?? (isBoss ? 1 : 0));
    // Original: EXP paid on kill (drop table); ED offered as floor coins (EDProperty roll).
    let edOffer = 0;
    if (p && npcId !== undefined && !enemy?.isThing) {
      const rew = getNpcKillReward(npcId, 2 /* EL_TREE_NPC_LEVEL */, grade);
      if (rew.exp > 0) {
        p.runExp += rew.exp;
        const ap = applyExp(this.profile.exp, rew.exp);
        this.profile.exp = ap.exp;
        if (ap.leveled) this.profile.level = ap.level;
      }
      if (rew.edDrops && rew.ed > 0) edOffer = rew.ed;
      if (grade === 1) p.killBoss++;
      else p.killNormal++;
    } else if (p && npcId !== undefined && enemy?.isThing) {
      // NCT_THING_BOX: DropTable row (0 EXP / ED only), no rank kill weight.
      const rew = getNpcKillReward(npcId, 2, 0);
      if (rew.edDrops && rew.ed > 0) edOffer = rew.ed;
    }
    // Floor loot: one ED coin when the table pays out, plus optional orbs (presentation).
    if (edOffer > 0) {
      this.lootList.push({
        pos: { x: pos.x + (Math.random() - 0.5) * 40, y: pos.y + 35, z: pos.z + (Math.random() - 0.5) * 20 },
        velY: 420 + Math.random() * 260,
        groundY: pos.y,
        kind: "ed",
        amount: edOffer,
        age: 0,
        collected: false,
      });
    }
    const orbCount = isBoss ? 4 : 2;
    for (let i = 0; i < orbCount; i++) {
      const r = Math.random();
      const kind: LootDrop3D["kind"] = r < 0.5 ? "mp_orb" : "hp_orb";
      this.lootList.push({
        pos: {
          x: pos.x + (Math.random() - 0.5) * (isBoss ? 150 : 65),
          y: pos.y + 35,
          z: pos.z + (Math.random() - 0.5) * 20,
        },
        velY: 420 + Math.random() * 260,
        groundY: pos.y,
        kind,
        amount: 45,
        age: 0,
        collected: false,
      });
    }
  }

  updateAndRender(dt: number, input: Input) {
    this.elapsed += dt;

    // Global modal hotkeys
    if (input.pressed("KeyI") && this.activeModal !== "clearResult") {
      this.audio.playUiClick(800);
      this.activeModal = this.activeModal === "inventory" ? "none" : "inventory";
      this.renderModalDom();
    }
    if (input.pressed("KeyM") && this.activeModal !== "clearResult") {
      this.audio.playUiClick(800);
      this.activeModal = this.activeModal === "dungeonMap" ? "none" : "dungeonMap";
      this.renderModalDom();
    }
    if (input.pressed("Escape") && this.activeModal !== "none" && this.activeModal !== "clearResult") {
      this.activeModal = "none";
      this.renderModalDom();
    }
    if (this.activeModal === "dungeonMap" && input.anyPressed("Enter", "NumpadEnter")) {
      this.audio.playSkillCast(3);
      this.startDungeon(this.difficulty);
      return;
    }

    // Hit-stop & Camera Shake timers
    if (this.bossWarningTimer > 0) this.bossWarningTimer = Math.max(0, this.bossWarningTimer - dt);
    if (this.freezeEnemiesTimer > 0) this.freezeEnemiesTimer = Math.max(0, this.freezeEnemiesTimer - dt);
    if (this.shakeAmp > 0) this.shakeAmp = Math.max(0, this.shakeAmp - dt * 36);

    let simDt = dt;
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      simDt = dt * 0.08;
    }

    const controlsActive = this.activeModal === "none" && !this.dungeonCleared;

    // Update Player
    if (this.dungeonCleared) {
      // Play Hero's 3D LobbyWin pose!
      this.player.actor.update(dt, this.player.body.pos, Math.PI * 0.44, 1.05, true);
    } else {
      this.player.update(
        simDt,
        this.elapsed,
        controlsActive ? input : new Input(document.createElement("div")),
        this.stageWorld.lineMap,
        this.enemies,
        this.audio,
        (sk, tex) => this.triggerSkillCutIn(sk, tex),
        (v) => this.vfxList.push(v),
        (d) => this.dmgList.push(d),
        (sec, shk) => {
          this.hitStopTimer = Math.max(this.hitStopTimer, sec);
          this.shakeAmp = Math.max(this.shakeAmp, shk);
        },
        this.profile,
        true,
      );
    }

    // Mode-specific logic
    if (this.mode === "village") {
      for (const npc of this.npcs) {
        npc.companionActor.update(dt, npc.pos, npc.yaw, 1.0, true);
      }
      // Check F key interaction with nearest NPC or Gate!
      if (controlsActive && input.pressed("KeyF")) {
        const gateDist = Math.hypot(this.player.body.pos.x - this.gatePos.x, this.player.body.pos.z - this.gatePos.z);
        if (gateDist < 175) {
          this.audio.playUiClick(880);
          this.activeModal = "dungeonMap";
          this.renderModalDom();
        } else {
          for (const npc of this.npcs) {
            const nd = Math.hypot(this.player.body.pos.x - npc.pos.x, this.player.body.pos.z - npc.pos.z);
            if (nd < 155) {
              this.audio.playUiClick(860);
              this.activeNpc = npc;
              this.activeModal = "npc";
              this.renderModalDom();
              break;
            }
          }
        }
      }
    } else {
      // Dungeon mode!
      if (!this.dungeonCleared) {
        this.stageTime += dt;
        this.totalDungeonTime += dt;
      }

      const enemyDt = this.freezeEnemiesTimer > 0 ? simDt * 0.05 : simDt;
      let aliveCount = 0;
      for (const e of this.enemies) {
        if (e.state !== "dead") aliveCount++;
        // CT_GAME ends combat — living enemies freeze (no AI/attacks); dead ones finish fade.
        if (this.dungeonCleared && e.state !== "dead") {
          e.body.velAlong = 0;
          e.actor.update(enemyDt, e.body.pos, e.body.isRight ? e.body.yawRad : e.body.yawRad + Math.PI, e.arch.scale, true);
          continue;
        }
        updateEnemyAI(
          e,
          enemyDt,
          this.player,
          this.stageWorld.lineMap,
          this.audio,
          (d) => this.dmgList.push(d),
          (sec, shk) => {
            this.hitStopTimer = Math.max(this.hitStopTimer, sec);
            this.shakeAmp = Math.max(this.shakeAmp, shk);
          },
          (v) => this.vfxList.push(v),
          (pos, isBoss, enemy) => this.spawnMonsterLoot(pos, isBoss, enemy),
        );
      }
      this.enemies = this.enemies.filter((e) => !(e.state === "dead" && e.deathFade <= 0.02));

      // Update & magnetize 3D Loot Drops!
      for (const l of this.lootList) {
        if (l.collected) continue;
        l.age += dt;
        if (l.pos.y > l.groundY || l.velY > 0) {
          l.velY -= 1600 * dt;
          l.pos.y = Math.max(l.groundY, l.pos.y + l.velY * dt);
        }
        const dx = this.player.body.pos.x - l.pos.x;
        const dy = this.player.body.pos.y + 50 - l.pos.y;
        const dz = this.player.body.pos.z - l.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (l.age > 0.35 && dist < 240) {
          const pull = clamp((240 - dist) * 8 * dt, 0.12, 0.65);
          l.pos.x += dx * pull;
          l.pos.y += dy * pull;
          l.pos.z += dz * pull;
          if (dist < 48) {
            l.collected = true;
            this.audio.playUiClick(1120);
            if (l.kind === "ed") {
              this.profile.ed += l.amount;
              if (this.player) this.player.runEdCollected += l.amount;
            }
            else if (l.kind === "hp_orb") this.player.hp = Math.min(this.player.maxHp, this.player.hp + 180);
            else this.player.mp = Math.min(this.player.maxMp, this.player.mp + 45);
          }
        }
      }
      this.lootList = this.lootList.filter((l) => !l.collected && l.age < 18);

      // Gate CF open + original clear-check (kill CLEAR_COND NPC)
      this.updateGateInvincibility();
      this.checkSubStageClear();

      // CT_STAGE / CT_GAME after clear delay (original ClearSubStage → DungeonStageLoadReq)
      if (this.stageCleared && this.stageClearTimer >= 0 && !this.dungeonCleared) {
        this.stageClearTimer -= dt;
        if (this.stageClearTimer <= 0) {
          this.stageClearTimer = -1;
          const st = DUNGEON_STAGES[this.stageIndex];
          if (st.nextStage < 0) {
            // CT_GAME = 4 — original EndGame: ranks + clear/rank EXP (no free ED / level++)
            this.dungeonCleared = true;
            this.completeDungeon(); // ranks + clear/rank EXP into lastRunResult
            if (this.profile.questStep === 1) this.profile.questStep = 2;
            this.audio.playBgm("musicwin.ogg", false);
            this.player.actor.recordSlash = false;
            this.player.actor.play(["LobbyWin", "Wait"], true, 1.0, 0.1, true);
            // Original shows result after win pose (~1.15s)
            setTimeout(() => {
              this.activeModal = "clearResult";
              this.renderModalDom();
            }, 1150);
          } else {
            // CT_STAGE = 1 — load next sub-stage immediately (no portal walk)
            this.audio.playSkillCast(1);
            this.loadDungeonStage(st.nextStage, false);
            return;
          }
        }
      }
    }

    // ---- Compute Smooth 3D Curved-Track Camera ----
    const desiredCam = this.dungeonCleared
      ? {
          eye: { x: this.player.body.pos.x, y: this.player.body.pos.y + 88, z: this.player.body.pos.z - 280 },
          target: { x: this.player.body.pos.x, y: this.player.body.pos.y + 72, z: this.player.body.pos.z },
        }
      : this.stageWorld.lineMap.computeSideCamera(
          this.player.body,
          this.mode === "village" ? 820 : 880,
          190,
          98,
        );

    if (!this.camInitialized) {
      this.camEye = { ...desiredCam.eye };
      this.camTarget = { ...desiredCam.target };
      this.camInitialized = true;
    } else {
      const k = 1 - Math.exp(-7.5 * dt);
      this.camEye.x = lerp(this.camEye.x, desiredCam.eye.x, k);
      this.camEye.y = lerp(this.camEye.y, desiredCam.eye.y, k);
      this.camEye.z = lerp(this.camEye.z, desiredCam.eye.z, k);
      this.camTarget.x = lerp(this.camTarget.x, desiredCam.target.x, k);
      this.camTarget.y = lerp(this.camTarget.y, desiredCam.target.y, k);
      this.camTarget.z = lerp(this.camTarget.z, desiredCam.target.z, k);
    }

    const shakeX = this.shakeAmp > 0 ? (Math.random() - 0.5) * this.shakeAmp * 2 : 0;
    const shakeY = this.shakeAmp > 0 ? (Math.random() - 0.5) * this.shakeAmp * 2 : 0;
    const finalEye = { x: this.camEye.x + shakeX, y: this.camEye.y + shakeY, z: this.camEye.z };
    const finalTarget = { x: this.camTarget.x + shakeX, y: this.camTarget.y + shakeY, z: this.camTarget.z };

    lookAtLH(this.viewMat, finalEye, finalTarget, { x: 0, y: 1, z: 0 });
    perspectiveLH_ZO(this.projMat, (45 * Math.PI) / 180, this.gpu.width / Math.max(1, this.gpu.height), 20, 50000);
    multiply(this.viewProjMat, this.projMat, this.viewMat);

    // ---- Submit 3D World, Gate, Characters, Monsters & VFX to WebGPU ----
    this.renderer.beginFrame();
    this.stageWorld.submitToRenderer(this.renderer, finalEye);

    // Village dungeon-entry portal only (original F-tag interaction).
    // Dungeon gates are NPC 625 at START_POS — no ring/pillar markers.
    if (this.gateParts.length > 0 && this.mode === "village") {
      const gateModel = buildKtdgMatrix(
        this.gatePos,
        { x: 0, y: (-this.gateYaw * 180) / Math.PI, z: 0 },
        { x: 1.05, y: 1.05, z: 1.05 },
      );
      for (const gp of this.gateParts) {
        this.renderer.submitStatic({
          gpuPart: gp,
          model: gateModel,
          tint: [1, 1, 1, 1],
          uvScroll: [0, 0],
          isSky: false,
          additive: false,
          alphaBlend: false,
          unlit: false,
        });
      }
    }

    // Submit Village NPCs
    for (const npc of this.npcs) {
      this.renderer.addGroundShadow(npc.pos, 44, 0.44);
      this.renderer.addGroundRing(npc.pos, 58, [1.0, 0.82, 0.28, 0.55]);
      npc.companionActor.submit([0.3, 0.45, 0.75, 0], 1.0, 1.02);
    }

    // Submit Enemies
    for (const e of this.enemies) {
      this.renderer.addGroundShadow(e.body.pos, e.arch.isBoss ? 68 : 42, 0.44 * e.deathFade);
      let rim: [number, number, number, number] = [0.22, 0.16, 0.28, 0];
      if (e.flashTimer > 0) rim = [1.0, 0.95, 0.85, 0.72];
      else if (e.superArmor) rim = [1.0, 0.28, 0.12, 0.28];
      e.actor.submit(rim, e.arch.isBoss ? 1.25 : 1.0, 1.0, [1.0, 0.24, 0.16, 0.9]);
    }

    // Submit 3D Loot Orbs
    for (const l of this.lootList) {
      const col: [number, number, number, number] =
        l.kind === "ed" ? [1.0, 0.84, 0.18, 0.95] : l.kind === "hp_orb" ? [1.0, 0.28, 0.35, 0.95] : [0.28, 0.78, 1.0, 0.95];
      const bobY = l.pos.y + 18 + Math.sin(this.elapsed * 6 + l.pos.x) * 6;
      this.renderer.addBillboard({ x: l.pos.x, y: bobY, z: l.pos.z }, finalEye, 34, 34, col, 1);
    }

    // Submit Player
    this.player.submitToRenderer(this.renderer);

    // Submit Active 3D Skill & Combat VFX
    renderActiveVfxList(this.vfxList, simDt, this.renderer, finalEye);

    const isBossStage = this.mode === "dungeon" && this.stageIndex === DUNGEON_STAGES.length - 1;
    this.renderer.render({
      viewProj: this.viewProjMat,
      camPos: finalEye,
      clearColor: isBossStage ? [0.22, 0.36, 0.58, 1] : [0.42, 0.68, 0.96, 1],
      fogColor: isBossStage ? [0.46, 0.58, 0.78] : [0.70, 0.86, 0.99],
      fogEnabled: true,
      fogNear: 2200,
      fogFar: 22000,
      timeSec: this.elapsed,
    });

    // ---- Sync 60fps HUD & World-Projected 3D Tags ----
    this.syncHudDom(dt);
  }

  private syncHudDom(dt: number) {
    const r = this.domRefs;
    const p = this.player;
    if (r.hpFill) r.hpFill.style.width = `${clamp((p.hp / p.maxHp) * 100, 0, 100).toFixed(1)}%`;
    if (r.hpText) r.hpText.textContent = `HP ${p.hp} / ${p.maxHp}`;
    if (r.mpFill) r.mpFill.style.width = `${clamp((p.mp / p.maxMp) * 100, 0, 100).toFixed(1)}%`;
    if (r.mpText) r.mpText.textContent = `MP ${Math.floor(p.mp)} / ${p.maxMp}`;
    if (r.lvlBadge) r.lvlBadge.textContent = String(this.profile.level);
    if (r.edText) {
      r.edText.textContent =
        p.awakenTimer > 0
          ? `🔥 覺醒中 (${Math.ceil(p.awakenTimer)}s) · ${this.profile.ed.toLocaleString()} ED`
          : `${this.profile.ed.toLocaleString()} ED`;
    }
    if (r.beads) {
      r.beads.innerHTML = [0, 1, 2]
        .map((i) => `<div class="els-bead ${i < p.awakenBeads || p.awakenTimer > 0 ? "filled" : ""}"></div>`)
        .join("");
    }

    // Skill cooldowns & MP readiness
    for (let i = 0; i < r.skillSlots.length; i++) {
      const slot = r.skillSlots[i];
      const sk = p.hero.skills[i];
      const cd = p.skillCooldowns[i];
      const ready = cd <= 0 && p.mp >= sk.mpCost;
      slot.root.classList.toggle("ready", ready);
      slot.root.style.opacity = p.mp >= sk.mpCost || cd > 0 ? "1" : "0.58";
      if (cd > 0.05) {
        slot.cd.style.display = "flex";
        slot.cd.textContent = cd.toFixed(1);
      } else {
        slot.cd.style.display = "none";
      }
    }

    if (r.potionCounts[0]) r.potionCounts[0].textContent = String(this.profile.hpPotions);
    if (r.potionCounts[1]) r.potionCounts[1].textContent = String(this.profile.mpPotions);
    if (r.potionCounts[2]) r.potionCounts[2].textContent = String(this.profile.awakenPotions);

    // Boss HP Bar
    const boss = this.enemies.find((e) => e.arch.isBoss && e.state !== "dead");
    if (r.bossWrap) {
      if (boss) {
        r.bossWrap.style.display = "block";
        if (r.bossName) r.bossName.textContent = `☠ ${boss.arch.nameZh}`;
        if (r.bossHpText) r.bossHpText.textContent = `${boss.hp} / ${boss.maxHp}`;
        if (r.bossFill) r.bossFill.style.width = `${clamp((boss.hp / boss.maxHp) * 100, 0, 100).toFixed(1)}%`;
      } else {
        r.bossWrap.style.display = "none";
      }
    }

    if (r.bossWarn) {
      r.bossWarn.style.display = this.bossWarningTimer > 0 ? "flex" : "none";
    }

    // No GO banner — original advances via CT_STAGE immediately after clear delay.

    // Combo Counter
    if (r.comboWrap) {
      if (p.comboCount >= 2) {
        const grade = p.comboCount >= 25 ? "EXCELLENT!!" : p.comboCount >= 12 ? "GREAT!" : "GOOD!";
        r.comboWrap.style.display = "block";
        r.comboWrap.innerHTML = `
          <div style="font-size:46px; font-weight:900; font-style:italic; color:#ffd54f; line-height:0.95;">
            ${p.comboCount} <span style="font-size:20px; color:#fff;">HITS</span>
          </div>
          <div style="font-size:14px; font-weight:900; color:#38bdf8; letter-spacing:2px;">${grade}</div>
        `;
      } else {
        r.comboWrap.style.display = "none";
      }
    }

    // Project 3D Nameplates, NPC Prompts & Floating Damage Numbers!
    if (r.worldLayer) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const parts: string[] = [];

      // Village NPC Labels
      if (this.mode === "village") {
        for (const npc of this.npcs) {
          const sc = projectWorldToScreen(this.viewProjMat, { x: npc.pos.x, y: npc.pos.y + 148, z: npc.pos.z }, vw, vh);
          if (!sc.visible) continue;
          const near = Math.hypot(p.body.pos.x - npc.pos.x, p.body.pos.z - npc.pos.z) < 155;
          parts.push(`
            <div class="els-tag3d els-click" data-click-npc="${npc.id}" style="left:${sc.x.toFixed(1)}px; top:${sc.y.toFixed(1)}px; cursor:pointer;">
              ${
                npc.id === "hagus" && this.profile.questStep !== 1
                  ? `<div style="font-size:20px; font-weight:900; color:#fde047; text-shadow:0 2px 6px #000;">${this.profile.questStep === 0 ? "❗" : "❓"}</div>`
                  : ""
              }
              <div style="background:rgba(8,18,40,0.85); border:1px solid ${near ? "#ffd54f" : "rgba(125,211,252,0.45)"}; border-radius:6px; padding:3px 9px;">
                <div style="font-size:12px; font-weight:900; color:#ffd54f;">${npc.nameZh}</div>
                <div style="font-size:10px; color:#bae6fd;">${near ? "按 [F] 或點擊對話" : npc.roleZh}</div>
              </div>
            </div>
          `);
        }

        // Village Gate Tag
        const gSc = projectWorldToScreen(this.viewProjMat, { x: this.gatePos.x, y: this.gatePos.y + 185, z: this.gatePos.z }, vw, vh);
        if (gSc.visible) {
          const nearG = Math.hypot(p.body.pos.x - this.gatePos.x, p.body.pos.z - this.gatePos.z) < 175;
          parts.push(`
            <div class="els-tag3d els-click" data-click-gate="1" style="left:${gSc.x.toFixed(1)}px; top:${gSc.y.toFixed(1)}px; cursor:pointer;">
              <div style="background:rgba(127,29,29,0.9); border:1.5px solid #fde047; border-radius:8px; padding:4px 12px;">
                <div style="font-size:13px; font-weight:900; color:#fde047;">⚔ 艾爾之樹 副本入口</div>
                <div style="font-size:10.5px; color:#fecaca;">${nearG ? "按 [F] 進入副本" : "向右前進或點擊進入"}</div>
              </div>
            </div>
          `);
        }
      } else {
        // Enemy Overhead HP Bars
        for (const e of this.enemies) {
          if (e.state === "dead" || e.arch.isBoss) continue;
          const sc = projectWorldToScreen(this.viewProjMat, { x: e.body.pos.x, y: e.body.pos.y + 132, z: e.body.pos.z }, vw, vh);
          if (!sc.visible) continue;
          const pct = clamp((e.hp / e.maxHp) * 100, 0, 100);
          parts.push(`
            <div class="els-tag3d" style="left:${sc.x.toFixed(1)}px; top:${sc.y.toFixed(1)}px;">
              <div style="font-size:10.5px; font-weight:800; color:#fee2e2; text-shadow:0 1px 3px #000; margin-bottom:2px;">${e.arch.nameZh}</div>
              <div style="width:68px; height:6px; background:rgba(0,0,0,0.75); border:1px solid rgba(255,255,255,0.4); border-radius:3px; overflow:hidden; margin:0 auto;">
                <div style="width:${pct.toFixed(0)}%; height:100%; background:#ef4444;"></div>
              </div>
            </div>
          `);
        }
      }

      // Floating Damage Numbers
      for (let i = this.dmgList.length - 1; i >= 0; i--) {
        const d = this.dmgList[i];
        d.age += dt;
        if (d.age >= d.maxAge) {
          this.dmgList.splice(i, 1);
          continue;
        }
        const prog = d.age / d.maxAge;
        const sc = projectWorldToScreen(
          this.viewProjMat,
          { x: d.worldPos.x, y: d.worldPos.y + prog * 68, z: d.worldPos.z },
          vw,
          vh,
        );
        if (!sc.visible) continue;
        const alpha = 1 - Math.pow(prog, 2.2);
        const fontSize = d.crit ? 30 : d.isPlayerHurt ? 21 : 23;
        const color = d.isHeal ? "#4ade80" : d.isPlayerHurt ? "#fb7185" : d.crit ? "#fde047" : "#ffffff";
        parts.push(`
          <div class="els-dmg" style="left:${sc.x.toFixed(1)}px; top:${sc.y.toFixed(1)}px; font-size:${fontSize}px; color:${color}; opacity:${alpha.toFixed(2)};">
            ${d.isHeal ? "+" : d.crit ? "CRIT! " : ""}${d.amount}
          </div>
        `);
      }

      r.worldLayer.innerHTML = parts.join("");

      // Bind clickable NPC / Gate overhead tags if in village
      if (this.mode === "village") {
        r.worldLayer.querySelectorAll<HTMLElement>("[data-click-npc]").forEach((el) => {
          el.addEventListener("click", () => {
            const npc = this.npcs.find((n) => n.id === el.dataset.clickNpc);
            if (npc) {
              this.audio.playUiClick(860);
              this.activeNpc = npc;
              this.activeModal = "npc";
              this.renderModalDom();
            }
          });
        });
        r.worldLayer.querySelector("[data-click-gate]")?.addEventListener("click", () => {
          this.audio.playUiClick(880);
          this.activeModal = "dungeonMap";
          this.renderModalDom();
        });
      }
    }
  }
}
