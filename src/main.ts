// Browser Entrypoint: WebGPU Device Init + Genuine KOM v0.3 Archive Mounting + ElswordApp Launch

import { initWebGPU } from "./engine/gpu/device.ts";
import { AssetManager } from "./engine/assets.ts";
import { ElswordApp } from "./app.ts";

async function boot() {
  const canvas = document.getElementById("gpu") as HTMLCanvasElement;
  const overlay = document.getElementById("overlay") as HTMLElement;
  const bootEl = document.getElementById("boot") as HTMLElement;
  const subEl = document.getElementById("boot-sub") as HTMLElement;
  const barFill = document.getElementById("boot-bar-fill") as HTMLElement;

  try {
    if (subEl) subEl.textContent = "正在初始化 WebGPU 3D 繪圖裝置…";
    const gpu = await initWebGPU(canvas);
    const assets = new AssetManager(gpu);

    const komUrls = ["/koms/els_ui.kom", "/koms/els_ruben.kom", "/koms/els_chars.kom"];
    await assets.loadKomArchives(komUrls, (loaded, total, name) => {
      const pct = Math.round((loaded / total) * 100);
      if (barFill) barFill.style.width = `${Math.max(12, pct)}%`;
      if (subEl) {
        subEl.textContent =
          loaded < total
            ? `正在掛載並解碼 KOG MASSFILE V0.3 資源包：${name} (${loaded + 1}/${total})…`
            : "KOM 虛擬檔案系統掛載完成！正在啟動艾爾世界…";
      }
    });

    const app = new ElswordApp(gpu, assets, overlay);
    app.startLoop();

    if (bootEl) {
      bootEl.style.opacity = "0";
      setTimeout(() => bootEl.remove(), 550);
    }
  } catch (err) {
    console.error(err);
    if (bootEl) {
      bootEl.classList.add("error");
      bootEl.innerHTML = `
        <h1 style="color:#fca5a5;">艾爾之光 · WebGPU 啟動失敗</h1>
        <div class="err">${(err as Error).message || String(err)}</div>
      `;
    }
  }
}

boot();
