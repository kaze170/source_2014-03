// Verify original El Tree clear flow: START_POS spawns, gate invincible→open, kill clearTarget → CT_STAGE/CT_GAME.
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
page.on("console", (m) => { if (m.type() === "error") { errors.push(m.text()); console.log("CONSOLE:", m.text()); } });
page.on("pageerror", (e) => { const m = "PAGEERROR: " + e.message; errors.push(m); console.log(m); });

await page.goto("http://127.0.0.1:3000/#debug", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1500);

// Title → char select → village (original entry), then start dungeon via map
await page.locator("#btn-enter-lobby").click();
await page.waitForTimeout(800);
await page.locator("#btn-start-village").click();
await page.waitForTimeout(2500);

const dump = () => page.evaluate(() => {
  const w = (window as any).__world;
  if (!w) return { hook: false } as any;
  const p = w.player;
  return {
    mode: w.mode,
    stage: w.stageIndex,
    cleared: w.stageCleared,
    clearTimer: w.stageClearTimer,
    hadClear: w.stageHadClearTarget,
    spawned: w.stageClearSpawned,
    dungeonCleared: w.dungeonCleared,
    elapsed: w.elapsed,
    px: Math.round(p?.body?.pos?.x ?? 0),
    enemies: (w.enemies ?? []).map((e: any) => ({
      npc: e.npcId, id: e.arch?.id, hp: e.hp, st: e.state, inv: !!e.invincible,
      fade: e.deathFade, x: Math.round(e.body?.pos?.x ?? 0),
    })),
  };
});

async function waitStage(from: number, to: number, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const d = await dump();
    if (d.stage === to) return d;
    // also fail if timer stuck at -1 while still on from-stage and cleared
    await page.waitForTimeout(200);
  }
  const d = await dump();
  console.log("waitStage timeout:", JSON.stringify({ from, to, d: { stage: d.stage, cleared: d.cleared, clearTimer: d.clearTimer, elapsed: d.elapsed, enemies: d.enemies?.length } }));
  return d;
}

console.log("village:", JSON.stringify(await dump()));

// Open dungeon map and launch (M → launch)
await page.keyboard.press("KeyM");
await page.waitForTimeout(500);
await page.locator("#btn-launch-dg").click();
await page.waitForTimeout(3500);

let d = await dump();
console.log("stage0:", JSON.stringify(d));

// Assert stage0 roster: gate 625 invincible, mobs present
const gate0 = d.enemies?.find((e: any) => e.npc === 625);
const mobs0 = d.enemies?.filter((e: any) => e.npc !== 625 && e.npc !== 626) ?? [];
if (!gate0) throw new Error("stage0 missing gate 625");
if (!gate0.inv) throw new Error("stage0 gate should start invincible");
if (mobs0.length < 5) throw new Error(`stage0 expected mobs, got ${mobs0.length}`);
console.log("OK stage0 gate invincible +", mobs0.length, "mobs");

// Kill all non-gate mobs → gate should open (LiveActiveNPCNum==0)
await page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    if (e.npcId !== 625 && e.npcId !== 626 && e.state !== "dead") { e.hp = 0; e.state = "dead"; }
  }
});
await page.waitForTimeout(600);
d = await dump();
const gate0b = d.enemies?.find((e: any) => e.npc === 625);
console.log("after mob clear, gate:", JSON.stringify(gate0b));
if (gate0b?.inv) throw new Error("gate should open after LiveActiveNPCNum==0");
console.log("OK gate opened");

// Kill gate → clearTarget → CT_STAGE after 0.85s
await page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    if (e.npcId === 625) { e.hp = 0; e.state = "dead"; }
  }
});
d = await waitStage(0, 1, 6000);
console.log("after gate kill:", JSON.stringify({ stage: d.stage, cleared: d.cleared, clearTimer: d.clearTimer, enemies: d.enemies?.length }));
if (d.stage !== 1) throw new Error(`expected stage 1 after CT_STAGE, got ${d.stage} cleared=${d.cleared} timer=${d.clearTimer}`);
console.log("OK CT_STAGE → stage1");

// Stage1: kill mobs then gate
const gate1 = d.enemies?.find((e: any) => e.npc === 625);
if (!gate1) throw new Error("stage1 missing gate");
if (!gate1.inv) throw new Error("stage1 gate should start invincible");
await page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    if (e.npcId !== 625 && e.npcId !== 626 && e.state !== "dead") { e.hp = 0; e.state = "dead"; }
  }
});
await page.waitForTimeout(500);
await page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    if (e.npcId === 625) { e.hp = 0; e.state = "dead"; }
  }
});
d = await waitStage(1, 2, 6000);
console.log("after stage1 clear:", JSON.stringify({ stage: d.stage, clearTimer: d.clearTimer, enemies: d.enemies?.map((e: any) => e.npc) }));
if (d.stage !== 2) throw new Error(`expected stage 2 boss, got ${d.stage}`);
const has134 = d.enemies?.some((e: any) => e.npc === 134);
const has5 = d.enemies?.some((e: any) => e.npc === 5);
if (!has134) throw new Error("boss stage missing clearTarget 134");
if (!has5) throw new Error("boss stage missing benders 5");
console.log("OK boss stage with 134 clearTarget + benders");

// Kill 134 → CT_GAME
await page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    if (e.npcId === 134) { e.hp = 0; e.state = "dead"; }
  }
});
const t0 = Date.now();
while (Date.now() - t0 < 6000) {
  d = await dump();
  if (d.dungeonCleared) break;
  await page.waitForTimeout(200);
}
console.log("after 134 kill:", JSON.stringify({ dungeonCleared: d.dungeonCleared, cleared: d.cleared, clearTimer: d.clearTimer, stage: d.stage }));
if (!d.dungeonCleared) throw new Error(`expected dungeonCleared after CT_GAME, got stage=${d.stage} cleared=${d.cleared} timer=${d.clearTimer}`);
console.log("OK CT_GAME dungeon clear");

await page.screenshot({ path: `${OUT}/clearflow_done.png` });
if (errors.length) {
  console.log("console errors:", errors.slice(0, 20));
}
console.log("ALL PASS");
await browser.close();
