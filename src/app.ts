// Top-Level Elsword WebGPU Application Orchestrator

import { Gpu, resizeToDisplay } from "./engine/gpu/device.ts";
import { AssetManager } from "./engine/assets.ts";
import { AudioManager } from "./engine/audio.ts";
import { Renderer3D } from "./engine/renderer3d.ts";
import { Input } from "./core/input.ts";
import { PlayerSessionProfile } from "./game/combat.ts";
import { TitleAndLobbyScreen } from "./screens/lobby3d.ts";
import { WorldSessionScreen } from "./screens/world_session.ts";
import { injectElswordStyles } from "./ui/styles.ts";

export class ElswordApp {
  readonly gpu: Gpu;
  readonly assets: AssetManager;
  readonly audio = new AudioManager();
  readonly renderer: Renderer3D;
  readonly input: Input;
  readonly overlay: HTMLElement;

  readonly profile: PlayerSessionProfile = {
    heroId: "elsword",
    level: 1,
    exp: 0,
    ed: 1200,
    elswordPresetId: "basic",
    hpPotions: 5,
    mpPotions: 5,
    awakenPotions: 2,
    questStep: 0,
  };

  private lobbyScreen: TitleAndLobbyScreen | null = null;
  private worldScreen: WorldSessionScreen | null = null;
  private lastNow = performance.now();

  constructor(gpu: Gpu, assets: AssetManager, overlay: HTMLElement) {
    injectElswordStyles();
    this.gpu = gpu;
    this.assets = assets;
    this.overlay = overlay;
    this.renderer = new Renderer3D(gpu, assets);
    this.input = new Input(document.body);

    this.openLobby(false);
  }

  private openLobby(skipTitle: boolean) {
    this.worldScreen = null;
    this.lobbyScreen = new TitleAndLobbyScreen(
      this.gpu,
      this.assets,
      this.audio,
      this.renderer,
      this.overlay,
      this.profile,
      (mode) => this.openWorld(mode),
      skipTitle,
    );
  }

  private openWorld(mode: "village" | "dungeon") {
    this.lobbyScreen = null;
    this.worldScreen = new WorldSessionScreen(
      this.gpu,
      this.assets,
      this.audio,
      this.renderer,
      this.overlay,
      this.profile,
      mode,
      () => this.openLobby(true),
    );
  }

  startLoop() {
    this.lastNow = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastNow) / 1000));
      this.lastNow = now;

      resizeToDisplay(this.gpu);

      if (this.lobbyScreen) {
        this.lobbyScreen.updateAndRender(dt, this.input);
      } else if (this.worldScreen) {
        this.worldScreen.updateAndRender(dt, this.input);
      }

      this.input.endFrame();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
