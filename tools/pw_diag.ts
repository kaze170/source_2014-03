// Diagnose enemy spawn/alive state via the #debug hook.
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const exe = await chromium.executablePath();
const baseArgs = chromium.args.filter((a) => a !== "--in-process-gpu");
const browser = await pw.launch({
  executablePath: exe,
  headless: true,
  args: [...baseArgs, "--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan",
    "--use-vulkan=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("console", (m) => { if (m.type() === "error") console.log("[err]", m.text().slice(0, 150)); });

await page.goto("http://127.0.0.1:3000/#debug", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.locator("#btn-quick-dungeon").click();
await page.waitForTimeout(3000);

const dump = () => page.evaluate(() => {
  const w = (window as any).__world;
  if (!w) return { hook: false };
  const p = w.player?.body;
  return {
    hook: true,
    stage: w.stageIndex,
    cleared: w.stageCleared,
    player: p ? { x: Math.round(p.pos.x), y: Math.round(p.pos.y), z: Math.round(p.pos.z) } : null,
    enemies: (w.enemies ?? []).map((e: any) => ({
      id: e.arch?.id,
      hp: e.hp,
      state: e.state,
      x: Math.round(e.body?.pos?.x ?? 0),
      y: Math.round(e.body?.pos?.y ?? 0),
      z: Math.round(e.body?.pos?.z ?? 0),
      onLine: Boolean(e.body?.onLine),
      grounded: e.body?.grounded,
    })),
    pending: (w.spawnQueue ?? w.pendingSpawns ?? []).length,
  };
});

// Walk right to trigger spawns, then dump
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(6000);
await page.keyboard.up("ArrowRight");
console.log("DUMP1", JSON.stringify(await dump(), null, 1));

await page.keyboard.down("ArrowRight");
await page.waitForTimeout(6000);
await page.keyboard.up("ArrowRight");
console.log("DUMP2", JSON.stringify(await dump(), null, 1));

// attack a bit then dump
for (let i = 0; i < 10; i++) { await page.keyboard.press("KeyZ"); await page.waitForTimeout(250); }
console.log("DUMP3", JSON.stringify(await dump(), null, 1));

await browser.close();
