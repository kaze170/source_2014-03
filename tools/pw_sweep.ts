// Sweep left/right with attacks until each stage clears; screenshot encounters & transitions.
import { mkdirSync } from "fs";
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const OUT = "shots/sweep";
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

const stageText = async () => {
  try {
    return await page.evaluate(() => (document.querySelector("#hud-stage-label") as HTMLElement | null)?.textContent ?? "");
  } catch { return ""; }
};

let shot = 0;
const snap = async (tag: string) => {
  const st = await stageText();
  await page.screenshot({ path: `${OUT}/${String(shot++).padStart(2, "0")}_${tag}.png` });
  console.log(`shot ${shot - 1} [${tag}] ${st}`);
};

await snap("start");

const attackBurst = async (n: number) => {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press(i % 3 === 2 ? "KeyX" : "KeyZ");
    await page.waitForTimeout(260);
  }
};

let lastStage = await stageText();
for (let cycle = 0; cycle < 46; cycle++) {
  // right sweep
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(2200);
  await page.keyboard.up("ArrowRight");
  await attackBurst(6);
  let st = await stageText();
  if (st !== lastStage) {
    console.log("STAGE CHANGE:", lastStage, "->", st);
    await snap(`stage_${cycle}`);
    lastStage = st;
    if (st.includes("(3/3)")) break;
  }
  // left sweep (catch stragglers)
  await page.keyboard.down("ArrowLeft");
  await page.waitForTimeout(2000);
  await page.keyboard.up("ArrowLeft");
  await attackBurst(6);
  st = await stageText();
  if (st !== lastStage) {
    console.log("STAGE CHANGE:", lastStage, "->", st);
    await snap(`stage_${cycle}`);
    lastStage = st;
    if (st.includes("(3/3)")) break;
  }
  if (cycle % 6 === 5) await snap(`cyc${cycle}`);
}

// Boss fight: sweep + attacks until clear modal
for (let i = 0; i < 24; i++) {
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(1800);
  await page.keyboard.up("ArrowRight");
  await attackBurst(8);
  const cleared = await page.evaluate(() => document.body.innerText.includes("DUNGEON CLEAR") || document.body.innerText.includes("副本完全突破"));
  if (cleared) { await snap("dungeon_clear"); break; }
  await page.keyboard.down("ArrowLeft");
  await page.waitForTimeout(1500);
  await page.keyboard.up("ArrowLeft");
  await attackBurst(6);
  if (i % 5 === 4) await snap(`boss_${i}`);
}
await snap("final");

console.log("CONSOLE ERRORS:", errors.length);
for (const e of errors.slice(0, 10)) console.log("  -", e);
await browser.close();
console.log("DONE");
