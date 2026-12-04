// Headless Chromium check: boot → quick dungeon → walk → screenshots.
import { mkdirSync } from "fs";
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const OUT = "shots";
mkdirSync(OUT, { recursive: true });

const exe = await chromium.executablePath();
console.log("chromium:", exe);

// Working headless WebGPU combo: drop --in-process-gpu (disables Vulkan) and
// route ANGLE + Dawn through SwiftShader Vulkan (GL-SwiftShader can't back the swapchain).
const baseArgs = chromium.args.filter((a) => a !== "--in-process-gpu");
const browser = await pw.launch({
  executablePath: exe,
  headless: true,
  args: [
    ...baseArgs,
    "--no-sandbox",
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan",
    "--use-vulkan=swiftshader",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors: string[] = [];
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 60000 });

// WebGPU probe
const gpuInfo = await page.evaluate(async () => {
  const nav = navigator as any;
  if (!nav.gpu) return { gpu: false } as any;
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return { gpu: true, adapter: false } as any;
    const info = adapter.info || {};
    return { gpu: true, adapter: true, vendor: info.vendor, arch: info.architecture } as any;
  } catch (e: any) {
    return { gpu: true, adapter: false, err: String(e) } as any;
  }
});
console.log("WebGPU:", JSON.stringify(gpuInfo));

// Wait for boot (KOM mounting)
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/01_title.png` });

// Quick dungeon entry
const quick = page.locator("#btn-quick-dungeon");
if (await quick.count()) {
  await quick.click();
} else {
  // maybe title hidden already: try lobby start
  await page.locator("#btn-enter-lobby").click().catch(() => {});
  await page.waitForTimeout(800);
  await page.locator("#btn-start-dungeon").click().catch(() => {});
}
await page.waitForTimeout(4000);
await page.screenshot({ path: `${OUT}/02_dungeon_enter.png` });

// Walk right + attack through the stage (hold right, spam attacks to clear).
await page.keyboard.down("ArrowRight");
for (let i = 0; i < 10; i++) {
  for (let k = 0; k < 6; k++) {
    await page.keyboard.press(k % 2 ? "KeyX" : "KeyZ");
    await page.waitForTimeout(350);
  }
  await page.screenshot({ path: `${OUT}/03_walk_${i}.png` });
}
await page.keyboard.up("ArrowRight");
await page.screenshot({ path: `${OUT}/04_combat.png` });

console.log("CONSOLE ERRORS:", errors.length);
for (const e of errors.slice(0, 20)) console.log("  -", e);

await browser.close();
console.log("DONE");
