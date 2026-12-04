// Authentic Elsword HK 2014-03 Anime Action MMO UI Stylesheet

export function injectElswordStyles() {
  if (document.getElementById("els-styles")) return;
  const st = document.createElement("style");
  st.id = "els-styles";
  st.textContent = `
    .els-root {
      position: fixed; inset: 0; pointer-events: none;
      font-family: "Microsoft JhengHei", "PingFang HK", "Noto Sans TC", "Segoe UI", sans-serif;
      color: #f4f8ff; overflow: hidden;
    }
    .els-click { pointer-events: auto; }
    .els-btn {
      pointer-events: auto; cursor: pointer;
      border: 1.5px solid rgba(130, 210, 255, 0.72);
      background: linear-gradient(180deg, #2568c9 0%, #123b82 55%, #0b2559 100%);
      color: #ffffff; font-weight: 800; letter-spacing: 1px;
      border-radius: 8px; padding: 10px 20px; font-size: 14px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255,255,255,0.35);
      transition: transform 0.12s ease, filter 0.12s ease, box-shadow 0.12s ease;
      text-shadow: 0 1px 3px rgba(0,0,0,0.8);
    }
    .els-btn:hover { transform: translateY(-1.5px); filter: brightness(1.14); box-shadow: 0 6px 20px rgba(45,165,255,0.45); }
    .els-btn:active { transform: translateY(1px); }
    .els-btn-gold {
      border-color: #ffe27a;
      background: linear-gradient(180deg, #ffb326 0%, #e06d06 58%, #9e3d00 100%);
      box-shadow: 0 4px 18px rgba(255, 136, 0, 0.45), inset 0 1px 0 rgba(255,255,255,0.5);
    }
    .els-btn-crimson {
      border-color: #ff9a9a;
      background: linear-gradient(180deg, #ef3b3b 0%, #b81424 58%, #730915 100%);
      box-shadow: 0 4px 18px rgba(239, 59, 59, 0.45), inset 0 1px 0 rgba(255,255,255,0.45);
    }
    .els-panel {
      pointer-events: auto;
      background: linear-gradient(180deg, rgba(14, 26, 52, 0.92) 0%, rgba(7, 13, 28, 0.95) 100%);
      border: 1.5px solid rgba(105, 182, 255, 0.52);
      border-radius: 12px;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255,255,255,0.16);
      backdrop-filter: blur(8px);
    }

    /* Title / Server Select Screen */
    .els-title-bg {
      position: absolute; inset: 0; background-size: cover; background-position: center;
      display: flex; flex-direction: column; justify-content: space-between;
      padding: 28px 36px; pointer-events: auto;
    }
    .els-title-shade {
      position: absolute; inset: 0;
      background: radial-gradient(circle at 50% 38%, rgba(5,12,28,0.12) 0%, rgba(4,9,22,0.82) 100%);
      pointer-events: none;
    }
    .els-channel-item {
      display: flex; align-items: center; justify-content: space-between;
      padding: 9px 14px; border-radius: 7px; cursor: pointer;
      background: rgba(18, 38, 76, 0.72); border: 1px solid rgba(110, 175, 255, 0.28);
      margin-bottom: 6px; transition: background 0.12s, border-color 0.12s;
    }
    .els-channel-item.active, .els-channel-item:hover {
      background: rgba(38, 98, 196, 0.85); border-color: #ffd659;
    }

    /* 3D Lobby Hero Cards */
    .els-hero-card {
      pointer-events: auto; cursor: pointer;
      padding: 10px 14px; border-radius: 10px;
      background: rgba(10, 20, 42, 0.82);
      border: 1.5px solid rgba(110, 170, 240, 0.35);
      transition: all 0.14s ease;
      display: flex; align-items: center; gap: 10px;
    }
    .els-hero-card:hover { background: rgba(24, 48, 96, 0.9); transform: translateX(3px); }
    .els-hero-card.active {
      border-color: #ffd54f;
      background: linear-gradient(90deg, rgba(42, 92, 184, 0.92), rgba(18, 38, 82, 0.92));
      box-shadow: 0 0 18px rgba(255, 213, 79, 0.38);
    }

    /* Top-left Classic Elsword HUD */
    .els-hud-tl {
      position: absolute; top: 14px; left: 16px;
      display: flex; align-items: flex-start; gap: 12px;
    }
    .els-hud-badge {
      width: 64px; height: 64px; border-radius: 12px;
      background: linear-gradient(145deg, #1d4d9e, #0a1936);
      border: 2px solid #ffd54f;
      box-shadow: 0 4px 14px rgba(0,0,0,0.65);
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      position: relative; overflow: hidden;
    }
    .els-bar-track {
      width: 268px; height: 17px; border-radius: 9px;
      background: rgba(6, 12, 24, 0.88);
      border: 1.5px solid rgba(160, 205, 255, 0.5);
      overflow: hidden; position: relative;
      box-shadow: inset 0 2px 5px rgba(0,0,0,0.75);
    }
    .els-bar-fill-hp {
      height: 100%;
      background: linear-gradient(90deg, #dc2626 0%, #fb7185 65%, #fecdd3 100%);
      transition: width 0.12s ease-out;
    }
    .els-bar-fill-mp {
      height: 100%;
      background: linear-gradient(90deg, #1d4ed8 0%, #38bdf8 70%, #bae6fd 100%);
      transition: width 0.08s linear;
    }
    .els-bar-text {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      font-size: 11px; font-weight: 800; text-shadow: 0 1px 2px #000, 0 0 4px #000;
    }
    .els-mp-tick {
      position: absolute; top: 0; bottom: 0; width: 1.5px;
      background: rgba(255, 255, 255, 0.65);
    }
    .els-bead {
      width: 15px; height: 15px; border-radius: 50%;
      border: 1.5px solid rgba(255,200,200,0.65);
      background: rgba(30, 12, 22, 0.85);
      transition: all 0.15s ease;
    }
    .els-bead.filled {
      background: radial-gradient(circle at 35% 35%, #fff0f0, #ff3b5c 55%, #99001b 100%);
      box-shadow: 0 0 10px #ff3b5c; border-color: #fff;
    }

    /* Bottom-right Skill & Quick-Item Slots */
    .els-skill-bar {
      position: absolute; right: 18px; bottom: 16px;
      display: flex; align-items: flex-end; gap: 12px;
    }
    .els-slot {
      width: 56px; height: 56px; border-radius: 10px;
      background: linear-gradient(180deg, rgba(16,32,64,0.92), rgba(7,14,30,0.96));
      border: 2px solid rgba(120, 185, 255, 0.65);
      position: relative; overflow: hidden;
      box-shadow: 0 5px 14px rgba(0,0,0,0.65);
      pointer-events: auto; cursor: pointer;
    }
    .els-slot.ready {
      border-color: #ffd54f;
      box-shadow: 0 0 14px rgba(255, 213, 79, 0.45);
    }
    .els-slot-key {
      position: absolute; top: 2px; left: 5px;
      font-size: 11px; font-weight: 900; color: #ffe57f;
      text-shadow: 0 1px 3px #000, 0 0 4px #000; z-index: 3;
    }
    .els-slot-mp {
      position: absolute; bottom: 2px; right: 4px;
      font-size: 10px; font-weight: 800; color: #8be4ff;
      text-shadow: 0 1px 2px #000, 0 0 4px #000; z-index: 3;
    }
    .els-slot-cd {
      position: absolute; inset: 0; background: rgba(4, 8, 18, 0.78);
      display: flex; align-items: center; justify-content: center;
      font-size: 16px; font-weight: 900; color: #ffd54f; z-index: 4;
    }

    /* Boss HP Gauge */
    .els-boss-hud {
      position: absolute; top: 16px; left: 50%; transform: translateX(-50%);
      width: min(520px, 56vw);
      background: rgba(12, 10, 24, 0.88);
      border: 1.5px solid rgba(255, 110, 110, 0.75);
      border-radius: 10px; padding: 8px 14px;
      box-shadow: 0 6px 24px rgba(0,0,0,0.7);
    }

    /* Combo Counter */
    .els-combo-box {
      position: absolute; right: 28px; top: 34%;
      text-align: right; pointer-events: none;
      text-shadow: 0 3px 10px rgba(0,0,0,0.9);
    }

    /* Anime Skill Cut-In Banner */
    .els-cutin {
      position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 25;
    }
    .els-cutin-streak {
      position: absolute; left: -10%; right: -10%; top: 18%; height: 250px;
      background: linear-gradient(90deg, rgba(10,24,58,0) 0%, rgba(24,78,180,0.78) 25%, rgba(255,190,45,0.65) 65%, rgba(10,24,58,0) 100%);
      transform: skewY(-6deg);
      border-top: 2px solid rgba(255,240,180,0.85);
      border-bottom: 2px solid rgba(255,240,180,0.85);
      animation: cutinFlash 0.85s cubic-bezier(.16,1,.3,1) forwards;
    }
    .els-cutin-img {
      position: absolute; left: 4%; bottom: 0; height: 88%;
      filter: drop-shadow(0 0 24px rgba(255,215,90,0.65));
      animation: cutinSlide 0.85s cubic-bezier(.16,1,.3,1) forwards;
    }
    .els-cutin-title {
      position: absolute; left: 34%; top: 30%;
      font-size: 42px; font-weight: 900; font-style: italic;
      color: #fff8d6; letter-spacing: 3px;
      text-shadow: 0 4px 18px #000, 0 0 22px #ff8800;
      animation: cutinSlide 0.85s cubic-bezier(.16,1,.3,1) forwards;
    }
    @keyframes cutinSlide {
      0% { opacity: 0; transform: translateX(-140px) scale(0.94); }
      18% { opacity: 1; transform: translateX(0px) scale(1.02); }
      78% { opacity: 1; transform: translateX(18px) scale(1.0); }
      100% { opacity: 0; transform: translateX(90px) scale(1.04); }
    }
    @keyframes cutinFlash {
      0% { opacity: 0; transform: skewY(-6deg) scaleY(0.2); }
      18% { opacity: 1; transform: skewY(-6deg) scaleY(1.0); }
      80% { opacity: 0.9; transform: skewY(-6deg) scaleY(1.0); }
      100% { opacity: 0; transform: skewY(-6deg) scaleY(0.1); }
    }

    /* Floating 3D Damage & Nameplates */
    .els-dmg {
      position: absolute; transform: translate(-50%, -50%);
      font-weight: 900; font-style: italic; pointer-events: none;
      text-shadow: -1.5px -1.5px 0 #1a0b00, 1.5px -1.5px 0 #1a0b00, -1.5px 1.5px 0 #1a0b00, 1.5px 1.5px 0 #1a0b00, 0 3px 8px rgba(0,0,0,0.85);
      white-space: nowrap;
    }
    .els-tag3d {
      position: absolute; transform: translate(-50%, -100%);
      text-align: center; pointer-events: none; white-space: nowrap;
    }
  `;
  document.head.appendChild(st);
}
