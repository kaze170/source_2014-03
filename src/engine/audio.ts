// Genuine Elsword OGG BGM Streamer + Procedural WebAudio Combat & UI SFX Synthesizer

export class AudioManager {
  private ctx: AudioContext | null = null;
  private bgmEl: HTMLAudioElement | null = null;
  private currentBgm = "";
  muted = false;
  bgmVolume = 0.42;
  sfxVolume = 0.55;

  constructor() {
    const unlock = () => {
      this.ensureCtx();
      if (this.bgmEl && this.bgmEl.paused && !this.muted && this.currentBgm) {
        this.bgmEl.play().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
  }

  private ensureCtx(): AudioContext | null {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playBgm(trackFile: string, loop = true) {
    const clean = trackFile.split(/[\\/]/).pop()!.toLowerCase();
    if (this.currentBgm === clean && this.bgmEl) return;
    this.currentBgm = clean;
    if (this.bgmEl) {
      this.bgmEl.pause();
      this.bgmEl.src = "";
    }
    const audio = new Audio(`/music/${clean}`);
    audio.loop = loop;
    audio.volume = this.muted ? 0 : this.bgmVolume;
    this.bgmEl = audio;
    if (!this.muted) {
      audio.play().catch(() => {
        // Will auto-resume on first user click/key
      });
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.bgmEl) {
      this.bgmEl.volume = this.muted ? 0 : this.bgmVolume;
      if (!this.muted && this.bgmEl.paused && this.currentBgm) {
        this.bgmEl.play().catch(() => {});
      }
    }
    return this.muted;
  }

  // ---- Crisp Procedural Combat & UI SFX ----

  playUiClick(pitch = 680) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.45, now + 0.06);
    g.gain.setValueAtTime(0.14 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  playSlash(heavy = false) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = heavy ? 0.22 : 0.13;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 1.6);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(heavy ? 950 : 1650, now);
    bp.frequency.exponentialRampToValueAtTime(heavy ? 240 : 480, now + dur);
    bp.Q.value = 1.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime((heavy ? 0.45 : 0.3) * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(bp).connect(g).connect(ctx.destination);
    src.start(now);
  }

  playHitImpact(crit = false) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = crit ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(crit ? 260 : 185, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + (crit ? 0.16 : 0.1));
    g.gain.setValueAtTime((crit ? 0.48 : 0.34) * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (crit ? 0.17 : 0.11));
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (crit ? 0.18 : 0.12));
  }

  playJump() {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.11);
    g.gain.setValueAtTime(0.18 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playDash() {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.1), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 1200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    src.connect(hp).connect(g).connect(ctx.destination);
    src.start(now);
  }

  playSkillCast(tier: 1 | 2 | 3 = 2) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = tier === 3 ? [330, 495, 660, 990] : tier === 2 ? [293, 440, 587] : [262, 392];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now + idx * 0.035);
      osc.frequency.exponentialRampToValueAtTime(f * 1.5, now + idx * 0.035 + 0.28);
      g.gain.setValueAtTime(0.2 * this.sfxVolume, now + idx * 0.035);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.035 + 0.3);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + idx * 0.035);
      osc.stop(now + idx * 0.035 + 0.32);
    });
  }

  playExplosion() {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.42;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 1.3);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(620, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.55 * this.sfxVolume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(lp).connect(g).connect(ctx.destination);
    src.start(now);
  }
}
