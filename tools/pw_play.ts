// Calm playthrough: walk, let enemies approach, screenshot each encounter; attack only to clear.
import { mkdirSync } from "fs";
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const OUT = "shots/play";
mkdirSync(OUT, { recursive: true });

const exe = await chromium.executablePath();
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
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.locator("#btn-quick-dungeon").click();
await page.waitForTimeout(3500);

const stageText = () => page.evaluate(() => {
  const el = document.querySelector("#hud-stage-label") as HTMLElement | null;
  return el?.textContent ?? "";
}).catch(() => "");

let shot = 0;
const snap = async (tag: string) => {
  const st = await stageText();
  await page.screenshot({ path: `${OUT}/${String(shot++).padStart(2, "0")}_${tag}.png` });
  console.log(`shot ${shot - 1} [${tag}] stage="${st}"`);
};

await snap("enter");

// Phase A: walk to first enemies, stop to observe, screenshot a few times
for (let i = 0; i < 3; i++) {
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(2600);
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(1400); // let enemies approach
  await snap(`approach_${i}`);
}

// Phase B: clear the stage — attack spam while walking
await page.keyboard.down("ArrowRight");
for (let i = 0; i < 14; i++) {
  for (let k = 0; k < 5; k++) {
    await page.keyboard.press(k % 2 ? "KeyX" : "KeyZ");
    await page.waitForTimeout(320);
  }
  if (i % 3 === 2) await snap(`clear_${i}`);
}
await page.keyboard.up("ArrowRight");
await snap("after_clear");

// Phase C: next stage — observe first encounter calmly
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(3500);
await page.keyboard.up("ArrowRight");
await page.waitForTimeout(1500);
await snap("stage2_first");
for (let i = 0; i < 2; i++) {
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(2500);
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(1500);
  await snap(`stage2_${i}`);
}

// Phase D: clear stage2
await page.keyboard.down("ArrowRight");
for (let i = 0; i < 16; i++) {
  for (let k = 0; k < 5; k++) {
    await page.keyboard.press(k % 2 ? "KeyX" : "KeyZ");
    await page.waitForTimeout(320);
  }
  if (i % 4 === 3) await snap(`s2clear_${i}`);
}
await page.keyboard.up("ArrowRight");
await snap("boss_enter");

// Phase E: boss approach
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(4000);
await page.keyboard.up("ArrowRight");
await page.waitForTimeout(2000);
await snap("boss_first");
for (let i = 0; i < 3; i++) {
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(2500);
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(1500);
  await snap(`boss_${i}`);
}

console.log("CONSOLE ERRORS:", errors.length);
for (const e of errors.slice(0, 10)) console.log("  -", e);
await browser.close();
console.log("DONE");
