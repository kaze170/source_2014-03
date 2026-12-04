// Equipment verification: movement probe + force-clear stages to shoot benders/boss weapon close-ups.
import { mkdirSync } from "fs";
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const OUT = "shots/verify";
mkdirSync(OUT, { recursive: true });

const exe = await chromium.executablePath();
const baseArgs = chromium.args.filter((a) => a !== "--in-process-gpu");
const browser = await pw.launch({
  executablePath: exe,
  headless: true,
  args: [...baseArgs, "--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan",
    "--use-vulkan=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));

await page.goto("http://127.0.0.1:3000/#debug", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.locator("#btn-quick-dungeon").click();
await page.waitForTimeout(3000);

const dump = () => page.evaluate(() => {
  const w = (window as any).__world;
  if (!w) return { hook: false } as any;
  const p = w.player;
  return {
    stage: w.stageIndex,
    cleared: w.stageCleared,
    pstate: p?.state,
    php: p?.hp,
    px: Math.round(p?.body?.pos?.x ?? 0),
    enemies: (w.enemies ?? []).map((e: any) => ({
      id: e.arch?.id, hp: e.hp, st: e.state,
      x: Math.round(e.body?.pos?.x ?? 0), y: Math.round(e.body?.pos?.y ?? 0), z: Math.round(e.body?.pos?.z ?? 0),
    })),
  };
});

// --- Movement probe: hold right, sample x/state
console.log("== movement probe ==");
await page.keyboard.down("ArrowRight");
for (let i = 0; i < 4; i++) {
  await page.waitForTimeout(2000);
  const d = await dump();
  console.log(` t+${(i + 1) * 2}s x=${d.px} state=${d.pstate} hp=${d.php}`);
}
await page.keyboard.up("ArrowRight");

const killAll = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) { if (e.state !== "dead") { e.hp = 0; e.state = "dead"; } }
});
const teleportToGate = () => page.evaluate(() => {
  const w = (window as any).__world;
  const g = w.gatePos;
  w.player.body.pos.x = g.x;
  w.player.body.pos.y = g.y;
  w.player.body.pos.z = g.z;
  w.player.body.velAlong = 0;
});
const teleportNear = (idx: number, dx = -350) => page.evaluate(([i, off]: any) => {
  const w = (window as any).__world;
  const e = w.enemies[i];
  if (!e) return false;
  w.player.body.pos.x = e.body.pos.x + off;
  w.player.body.pos.y = e.body.pos.y;
  w.player.body.pos.z = e.body.pos.z;
  w.player.body.velAlong = 0;
  return true;
}, [idx, dx]);

// --- Stage 1: close-up of thief_thin_zero (weapon @ Dummy01)
let d = await dump();
console.log("stage1 enemies:", JSON.stringify(d.enemies));
const t1 = d.enemies.findIndex((e: any) => e.id === "thief_thin_zero");
if (t1 >= 0) {
  await teleportNear(t1, -360);
  await page.waitForTimeout(1600);
  await page.screenshot({ path: `${OUT}/stage1_thief_thin_zero.png` });
  console.log("shot stage1 thief");
}

// --- Force-clear stage 1 -> walk into gate
await killAll();
await page.waitForTimeout(400);
await teleportToGate();
await page.waitForTimeout(2200);
d = await dump();
console.log("stage2:", JSON.stringify({ stage: d.stage, enemies: d.enemies }));

// --- Stage 2 close-ups: benders_thief (weapon rot) + chicken_female
if ((d.enemies ?? []).length > 0) {
  const bi = d.enemies.findIndex((e: any) => e.id === "benders_thief");
  if (bi >= 0) {
    await teleportNear(bi, -380);
    await page.waitForTimeout(1600);
    await page.screenshot({ path: `${OUT}/stage2_benders_thief.png` });
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/stage2_benders_thief2.png` });
    console.log("shot stage2 benders_thief");
  }
  const ci = d.enemies.findIndex((e: any) => e.id === "chicken_female");
  if (ci >= 0) {
    await teleportNear(ci, -360);
    await page.waitForTimeout(1400);
    await page.screenshot({ path: `${OUT}/stage2_chicken_female.png` });
    console.log("shot stage2 chicken_female");
  }
}

// --- Force-clear stage 2 -> gate -> boss
await killAll();
await page.waitForTimeout(400);
await teleportToGate();
await page.waitForTimeout(2200);
d = await dump();
console.log("boss stage:", JSON.stringify({ stage: d.stage, enemies: d.enemies }));

// --- Boss close-ups: benders (weapon @ Dummy01 rot) + giant_pporu
if ((d.enemies ?? []).length > 0) {
  const bi = d.enemies.findIndex((e: any) => e.id === "benders");
  if (bi >= 0) {
    await teleportNear(bi, -430);
    await page.waitForTimeout(1700);
    await page.screenshot({ path: `${OUT}/boss_benders.png` });
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/boss_benders2.png` });
    console.log("shot boss benders");
  }
  const gi = d.enemies.findIndex((e: any) => e.id === "giant_pporu");
  if (gi >= 0) {
    await teleportNear(gi, -430);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}/boss_giant_pporu.png` });
    console.log("shot boss giant_pporu");
  }
}

// --- Back to stage1-style close-up of thief_thin_zero: restart dungeon for a clean stage1? skip; instead dump stage1 shots earlier weren't close. Re-clear boss? no.
console.log("CONSOLE ERRORS:", errors.length);
for (const e of errors.slice(0, 8)) console.log("  -", e);
await browser.close();
console.log("DONE");
