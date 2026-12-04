// Authentic HK 2014-03 Title / Server Channel Screen + Live 3D Character Select Stage!

import { Gpu } from "../engine/gpu/device.ts";
import { AssetManager } from "../engine/assets.ts";
import { AudioManager } from "../engine/audio.ts";
import { Renderer3D } from "../engine/renderer3d.ts";
import { Input } from "../core/input.ts";
import { lookAtLH, mat4, multiply, perspectiveLH_ZO } from "../core/math.ts";
import {
  ELSWORD_AVATAR_PRESETS,
  EquipSetMap,
  HERO_ROSTER,
  SkinnedActor3D,
} from "../game/actor3d.ts";
import { PlayerSessionProfile } from "../game/combat.ts";
import { StageWorld3D } from "../game/world3d.ts";

const CHANNELS = [
  { name: "魔奇新手頻道 Ch.1", load: "流暢", pct: 32, tag: "LV 1-20 推薦" },
  { name: "艾德冒險頻道 Ch.2", load: "正常", pct: 58, tag: "組隊熱區" },
  { name: "班德王國頻道 Ch.3", load: "擁擠", pct: 81, tag: "自由對戰" },
  { name: "哈梅爾遠征 Ch.4", load: "流暢", pct: 40, tag: "2014 港版紀念" },
];

export class TitleAndLobbyScreen {
  private gpu: Gpu;
  private assets: AssetManager;
  private audio: AudioManager;
  private renderer: Renderer3D;
  private overlay: HTMLElement;
  private profile: PlayerSessionProfile;
  private onEnterWorld: (mode: "village" | "dungeon") => void;

  private subMode: "title" | "charSelect" = "title";
  private selectedChannel = 0;

  private backdropWorld: StageWorld3D | null = null;
  private previewActor: SkinnedActor3D | null = null;
  private previewState: "ready" | "wait" = "ready";
  private charYaw = Math.PI * 0.44;
  private dragging = false;
  private lastDragX = 0;
  private elapsed = 0;

  private viewMat = mat4();
  private projMat = mat4();
  private viewProjMat = mat4();

  constructor(
    gpu: Gpu,
    assets: AssetManager,
    audio: AudioManager,
    renderer: Renderer3D,
    overlay: HTMLElement,
    profile: PlayerSessionProfile,
    onEnterWorld: (mode: "village" | "dungeon") => void,
    startInCharSelect = false,
  ) {
    this.gpu = gpu;
    this.assets = assets;
    this.audio = audio;
    this.renderer = renderer;
    this.overlay = overlay;
    this.profile = profile;
    this.onEnterWorld = onEnterWorld;

    // Load real Ruben Village 3D backdrop behind the 3D Character Select pedestal!
    this.backdropWorld = new StageWorld3D(
      assets,
      renderer,
      "ruben_village.lua",
      "ruben_village_Linemap.lua",
    );

    if (startInCharSelect) {
      this.enterCharSelect();
    } else {
      this.enterTitle();
    }
  }

  private enterTitle() {
    this.subMode = "title";
    this.audio.playBgm("main.ogg", true);
    this.rebuildPreviewActor();
    this.renderTitleDom();
  }

  private enterCharSelect() {
    this.subMode = "charSelect";
    this.audio.playBgm("lobby2.ogg", true);
    this.charYaw = Math.PI * 0.44;
    this.rebuildPreviewActor();
    this.renderCharSelectDom();
  }

  private rebuildPreviewActor() {
    const hero = HERO_ROSTER.find((h) => h.id === this.profile.heroId) ?? HERO_ROSTER[0];
    let equip: EquipSetMap = hero.defaultEquip;
    if (hero.id === "elsword") {
      const preset = ELSWORD_AVATAR_PRESETS.find((p) => p.id === this.profile.elswordPresetId) ?? ELSWORD_AVATAR_PRESETS[0];
      equip = preset.equip;
    }
    this.previewActor = new SkinnedActor3D(this.assets, this.renderer, hero.primaryKsm, hero.extraKsms, equip);
    this.previewActor.play(hero.lobbyReadyClips, false, 1.0, 0, true);
    this.previewState = "ready";
  }

  private renderTitleDom() {
    const bgUrl =
      this.assets.getTextureDataUrl("dlg_first_loading0_hk.tga") ??
      this.assets.getTextureDataUrl("dlg_sever_select_background01.tga") ??
      "";

    this.overlay.innerHTML = `
      <div class="els-root">
        <div class="els-title-bg" style="${bgUrl ? `background-image: url('${bgUrl}');` : ""}">
          <div class="els-title-shade"></div>

          <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:flex-start;">
            <div>
              <div style="display:inline-block; padding:4px 12px; border-radius:999px; background:rgba(239,68,68,0.88); font-size:12px; font-weight:800; letter-spacing:1.5px; margin-bottom:8px;">
                ELSWORD HK · 2014-03-13 AUTHENTIC KOM BUILD
              </div>
              <h1 style="font-size:44px; font-weight:900; letter-spacing:3px; text-shadow:0 4px 18px #000, 0 0 24px rgba(56,189,248,0.65);">
                艾爾之光 <span style="color:#ffd54f;">ELSWORD</span>
              </h1>
              <div style="font-size:14px; color:#d7e8ff; text-shadow:0 2px 6px #000; margin-top:4px;">
                純正 TypeScript 7 + Bun + WebGPU 3D 骨骼動畫重製版 · 原始 KOM 檔案即時解碼
              </div>
            </div>

            <button id="btn-mute-title" class="els-btn" style="padding:8px 14px; font-size:12px;">
              ${this.audio.muted ? "🔇 開啟音樂" : "🔊 港版原聲 BGM"}
            </button>
          </div>

          <div style="position:relative; z-index:2; display:flex; justify-content:space-between; align-items:flex-end; gap:24px; flex-wrap:wrap;">
            <div class="els-panel" style="padding:16px 20px; max-width:440px;">
              <div style="font-size:13px; font-weight:800; color:#ffd54f; margin-bottom:6px;">
                ✦ 2014-03 自由騎士「愛利西斯」港版紀念伺服器
              </div>
              <div style="font-size:12.5px; line-height:1.65; color:#d2e4ff;">
                完整收錄 6 位 3D 艾爾搜查隊角色、魔奇村莊 3D 場景與 NPC 商店、領主騎士/符文殺手即時 3D 換裝，以及「艾爾之樹」三階段 3D 副本與頭目<b>班德斯</b>！
              </div>
            </div>

            <div class="els-panel" style="width:370px; padding:18px 20px;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <span style="font-weight:900; font-size:15px; color:#ffe082;">選擇伺服器頻道 ·熱血冒險區</span>
                <span style="font-size:11px; color:#7dd3fc;">ONLINE</span>
              </div>
              <div id="channel-list">
                ${CHANNELS.map(
                  (c, idx) => `
                  <div class="els-channel-item ${idx === this.selectedChannel ? "active" : ""}" data-ch="${idx}">
                    <div>
                      <div style="font-size:13px; font-weight:800;">${c.name}</div>
                      <div style="font-size:11px; color:#9cc2f5;">${c.tag}</div>
                    </div>
                    <div style="text-align:right;">
                      <div style="font-size:12px; font-weight:800; color:${c.pct > 75 ? "#fbbf24" : "#4ade80"};">${c.load}</div>
                      <div style="width:58px; height:5px; background:rgba(0,0,0,0.5); border-radius:3px; margin-top:3px; overflow:hidden;">
                        <div style="width:${c.pct}%; height:100%; background:${c.pct > 75 ? "#f59e0b" : "#22c55e"};"></div>
                      </div>
                    </div>
                  </div>
                `,
                ).join("")}
              </div>

              <div style="display:flex; gap:10px; margin-top:12px;">
                <button id="btn-enter-lobby" class="els-btn els-btn-gold" style="flex:1; padding:12px 16px; font-size:15px;">
                  進入角色選擇 (Enter)
                </button>
                <button id="btn-quick-dungeon" class="els-btn els-btn-crimson" style="padding:12px 14px; font-size:13px;" title="直接以艾索德進入艾爾之樹 3D 副本">
                  速戰副本
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.overlay.querySelectorAll<HTMLElement>("[data-ch]").forEach((el) => {
      el.addEventListener("click", () => {
        this.selectedChannel = Number(el.dataset.ch ?? 0);
        this.audio.playUiClick(740);
        this.renderTitleDom();
      });
    });

    this.overlay.querySelector("#btn-mute-title")?.addEventListener("click", () => {
      this.audio.toggleMute();
      this.renderTitleDom();
    });

    this.overlay.querySelector("#btn-enter-lobby")?.addEventListener("click", () => {
      this.audio.playUiClick(880);
      this.enterCharSelect();
    });

    this.overlay.querySelector("#btn-quick-dungeon")?.addEventListener("click", () => {
      this.audio.playSkillCast(2);
      this.onEnterWorld("dungeon");
    });
  }

  private renderCharSelectDom() {
    const hero = HERO_ROSTER.find((h) => h.id === this.profile.heroId) ?? HERO_ROSTER[0];
    const cutInUrl = this.assets.getTextureDataUrl(hero.cutInTex) ?? "";

    this.overlay.innerHTML = `
      <div class="els-root">
        <!-- Drag-to-rotate 3D stage area -->
        <div id="orbit-zone" class="els-click" style="position:absolute; inset:0; cursor:grab;"></div>

        <!-- Top Header -->
        <div style="position:absolute; top:16px; left:22px; right:22px; display:flex; justify-content:space-between; align-items:center;">
          <div style="display:flex; align-items:center; gap:12px;">
            <button id="btn-back-title" class="els-btn" style="padding:7px 14px; font-size:12px;">◀ 返回伺服器</button>
            <div>
              <div style="font-size:18px; font-weight:900; letter-spacing:1.5px; text-shadow:0 2px 8px #000;">
                艾爾搜查隊 · 3D 角色選擇大廳
              </div>
              <div style="font-size:11.5px; color:#bae6fd; text-shadow:0 1px 4px #000;">
                ${CHANNELS[this.selectedChannel].name} · 拖曳畫面可 360° 旋轉檢視真實 3D 骨骼模型
              </div>
            </div>
          </div>

          <div style="display:flex; gap:10px; align-items:center;">
            <button id="btn-pose-replay" class="els-btn" style="padding:7px 14px; font-size:12px;">⚔ 重播登場動作</button>
            <button id="btn-mute-lobby" class="els-btn" style="padding:7px 14px; font-size:12px;">
              ${this.audio.muted ? "🔇 靜音中" : "🔊 大廳音樂"}
            </button>
          </div>
        </div>

        <!-- Left 6-Hero Roster Selector -->
        <div style="position:absolute; left:22px; top:82px; width:252px; display:flex; flex-direction:column; gap:8px;">
          ${HERO_ROSTER.map(
            (h) => `
            <div class="els-hero-card ${h.id === hero.id ? "active" : ""}" data-hero="${h.id}">
              <div style="width:10px; height:36px; border-radius:4px; background:${h.accentHex}; box-shadow:0 0 8px ${h.accentHex};"></div>
              <div style="flex:1;">
                <div style="display:flex; justify-content:space-between; align-items:baseline;">
                  <span style="font-size:15px; font-weight:900;">${h.nameZh}</span>
                  <span style="font-size:10.5px; color:#9ec5ff; font-weight:700;">${h.nameEn}</span>
                </div>
                <div style="font-size:11.5px; color:#cbd5e1;">${h.classZh}</div>
              </div>
              ${h.id === "elesis" ? `<span style="font-size:10px; background:#dc2626; padding:2px 6px; border-radius:4px; font-weight:800;">NEW</span>` : ""}
            </div>
          `,
          ).join("")}

          ${
            hero.id === "elsword"
              ? `
            <div class="els-panel" style="padding:10px 12px; margin-top:4px;">
              <div style="font-size:12px; font-weight:900; color:#ffd54f; margin-bottom:6px;">
                ✦ 艾索德 3D 晉級時裝即時預覽
              </div>
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                ${ELSWORD_AVATAR_PRESETS.map(
                  (p) => `
                  <button class="els-btn ${p.id === this.profile.elswordPresetId ? "els-btn-gold" : ""}" data-preset="${p.id}" style="padding:6px 6px; font-size:11px;">
                    ${p.nameZh.slice(0, 6)}
                  </button>
                `,
                ).join("")}
              </div>
            </div>
          `
              : ""
          }
        </div>

        <!-- Right Character Details & Skills Panel -->
        <div class="els-panel" style="position:absolute; right:22px; top:82px; width:336px; padding:16px 18px; overflow:hidden;">
          ${cutInUrl ? `<img src="${cutInUrl}" style="position:absolute; right:-28px; top:-10px; height:190px; opacity:0.20; pointer-events:none;" />` : ""}
          <div style="position:relative; z-index:2;">
            <div style="font-size:12px; font-weight:800; color:#7dd3fc;">${hero.classEn} · Lv.${this.profile.level}</div>
            <div style="font-size:28px; font-weight:900; color:#fff; margin:2px 0 6px;">
              ${hero.nameZh} <span style="font-size:15px; color:#ffd54f;">${hero.nameEn}</span>
            </div>
            <div style="font-size:12.5px; line-height:1.55; color:#dbeafe; margin-bottom:12px;">
              ${hero.descZh}
            </div>

            <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px; margin-bottom:12px; text-align:center;">
              <div style="background:rgba(0,0,0,0.38); padding:6px; border-radius:6px;">
                <div style="font-size:10px; color:#94a3b8;">生命 HP</div>
                <div style="font-size:14px; font-weight:900; color:#f87171;">${hero.baseHp}</div>
              </div>
              <div style="background:rgba(0,0,0,0.38); padding:6px; border-radius:6px;">
                <div style="font-size:10px; color:#94a3b8;">物理/魔法攻擊</div>
                <div style="font-size:14px; font-weight:900; color:#fbbf24;">${hero.baseAtk}</div>
              </div>
              <div style="background:rgba(0,0,0,0.38); padding:6px; border-radius:6px;">
                <div style="font-size:10px; color:#94a3b8;">機動力</div>
                <div style="font-size:14px; font-weight:900; color:#38bdf8;">${hero.moveSpeed}</div>
              </div>
            </div>

            <div style="font-size:12px; font-weight:800; color:#fde047; margin-bottom:6px;">專屬必殺技 (A / S / D / C)</div>
            <div style="display:flex; flex-direction:column; gap:5px; margin-bottom:14px;">
              ${hero.skills
                .map(
                  (sk) => `
                <div style="display:flex; justify-content:space-between; align-items:center; background:rgba(15,30,62,0.72); padding:6px 10px; border-radius:6px; border:1px solid rgba(125,211,252,0.22);">
                  <div>
                    <span style="display:inline-block; width:18px; font-weight:900; color:#ffd54f;">[${sk.keyLabel}]</span>
                    <span style="font-size:12.5px; font-weight:800;">${sk.nameZh}</span>
                  </div>
                  <span style="font-size:11px; color:#7dd3fc; font-weight:700;">MP ${sk.mpCost}</span>
                </div>
              `,
                )
                .join("")}
            </div>

            <div style="display:flex; flex-direction:column; gap:8px;">
              <button id="btn-start-village" class="els-btn els-btn-gold" style="width:100%; padding:12px; font-size:15px;">
                🏰 進入魔奇村莊 (Enter)
              </button>
              <button id="btn-start-dungeon" class="els-btn els-btn-crimson" style="width:100%; padding:10px; font-size:13.5px;">
                ⚔ 直接挑戰「艾爾之樹」3D 副本
              </button>
            </div>
          </div>
        </div>

        <!-- Bottom Hint -->
        <div style="position:absolute; bottom:14px; left:50%; transform:translateX(-50%); background:rgba(5,12,26,0.78); border:1px solid rgba(125,211,252,0.35); border-radius:999px; padding:6px 18px; font-size:12px; color:#cbd5e1;">
          操作提示：方向鍵移動 · 連按兩次方向鍵衝刺 · <b>Z / X</b> 連段 · <b>A / S / D / C</b> 必殺技 · <b>Ctrl</b> 覺醒
        </div>
      </div>
    `;

    // Orbit drag events
    const orbitZone = this.overlay.querySelector<HTMLElement>("#orbit-zone");
    orbitZone?.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.lastDragX = e.clientX;
    });
    window.addEventListener("pointerup", () => {
      this.dragging = false;
    });
    orbitZone?.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      this.charYaw -= dx * 0.012;
    });

    this.overlay.querySelectorAll<HTMLElement>("[data-hero]").forEach((el) => {
      el.addEventListener("click", () => {
        const id = el.dataset.hero!;
        if (this.profile.heroId === id) return;
        this.profile.heroId = id;
        this.charYaw = Math.PI * 0.44;
        this.audio.playSkillCast(1);
        this.rebuildPreviewActor();
        this.renderCharSelectDom();
      });
    });

    this.overlay.querySelectorAll<HTMLElement>("[data-preset]").forEach((el) => {
      el.addEventListener("click", () => {
        this.profile.elswordPresetId = el.dataset.preset!;
        this.audio.playUiClick(920);
        this.rebuildPreviewActor();
        this.renderCharSelectDom();
      });
    });

    this.overlay.querySelector("#btn-back-title")?.addEventListener("click", () => {
      this.audio.playUiClick(540);
      this.enterTitle();
    });

    this.overlay.querySelector("#btn-pose-replay")?.addEventListener("click", () => {
      const hero2 = HERO_ROSTER.find((h) => h.id === this.profile.heroId) ?? HERO_ROSTER[0];
      this.previewActor?.play(hero2.lobbyReadyClips, false, 1.0, 0.05, true);
      this.previewState = "ready";
      this.audio.playSlash(true);
    });

    this.overlay.querySelector("#btn-mute-lobby")?.addEventListener("click", () => {
      this.audio.toggleMute();
      this.renderCharSelectDom();
    });

    this.overlay.querySelector("#btn-start-village")?.addEventListener("click", () => {
      this.audio.playSkillCast(2);
      this.onEnterWorld("village");
    });

    this.overlay.querySelector("#btn-start-dungeon")?.addEventListener("click", () => {
      this.audio.playSkillCast(3);
      this.onEnterWorld("dungeon");
    });
  }

  updateAndRender(dt: number, input: Input) {
    this.elapsed += dt;

    if (this.subMode === "title") {
      if (input.anyPressed("Enter", "NumpadEnter")) {
        this.audio.playUiClick(880);
        this.enterCharSelect();
      }
    } else {
      if (input.anyPressed("Enter", "NumpadEnter")) {
        this.audio.playSkillCast(2);
        this.onEnterWorld("village");
        return;
      }
      if (input.pressed("ArrowDown") || input.pressed("ArrowRight")) {
        const cur = HERO_ROSTER.findIndex((h) => h.id === this.profile.heroId);
        this.profile.heroId = HERO_ROSTER[(cur + 1) % HERO_ROSTER.length].id;
        this.audio.playUiClick(780);
        this.rebuildPreviewActor();
        this.renderCharSelectDom();
      } else if (input.pressed("ArrowUp") || input.pressed("ArrowLeft")) {
        const cur = HERO_ROSTER.findIndex((h) => h.id === this.profile.heroId);
        this.profile.heroId = HERO_ROSTER[(cur - 1 + HERO_ROSTER.length) % HERO_ROSTER.length].id;
        this.audio.playUiClick(780);
        this.rebuildPreviewActor();
        this.renderCharSelectDom();
      }
    }

    // Render live 3D Ruben Village plaza + 3D Hero Pedestal!
    this.renderer.beginFrame();
    const standPos = this.backdropWorld?.lineMap.startPos ?? { x: 0, y: 0, z: 0 };
    const actorPos = { x: standPos.x + 120, y: standPos.y, z: standPos.z };

    const eye = {
      x: actorPos.x + Math.sin(this.elapsed * 0.25) * 8,
      y: actorPos.y + 82,
      z: actorPos.z - 255,
    };
    const target = {
      x: actorPos.x + 10,
      y: actorPos.y + 68,
      z: actorPos.z,
    };

    lookAtLH(this.viewMat, eye, target, { x: 0, y: 1, z: 0 });
    perspectiveLH_ZO(this.projMat, (42 * Math.PI) / 180, this.gpu.width / Math.max(1, this.gpu.height), 15, 45000);
    multiply(this.viewProjMat, this.projMat, this.viewMat);

    this.backdropWorld?.submitToRenderer(this.renderer, eye);

    if (this.previewActor) {
      const hero = HERO_ROSTER.find((h) => h.id === this.profile.heroId) ?? HERO_ROSTER[0];
      if (this.previewState === "ready") {
        this.previewActor.recordSlash = true;
        if (this.previewActor.isFinished()) {
          this.previewState = "wait";
          this.previewActor.recordSlash = false;
          this.previewActor.play(hero.lobbyWaitClips, true, 1.0, 0.14);
        }
      }
      this.previewActor.update(dt, actorPos, this.charYaw, 1.08, true);
      this.renderer.addGroundShadow(actorPos, 52, 0.5);
      this.renderer.addGroundRing(actorPos, 72 + Math.sin(this.elapsed * 3.5) * 5, [0.35, 0.82, 1.0, 0.65]);
      this.previewActor.submit([0.28, 0.55, 0.95, 0], 0.95, 1.06, hero.slashColor);
    }

    this.renderer.render({
      viewProj: this.viewProjMat,
      camPos: eye,
      clearColor: [0.38, 0.62, 0.92, 1],
      fogColor: [0.68, 0.84, 0.98],
      fogEnabled: true,
      fogNear: 1800,
      fogFar: 18000,
      timeSec: this.elapsed,
    });
  }
}
