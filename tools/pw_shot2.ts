// Focused verification shots: female chicken (binary .X motion), benders weapon, boss framing.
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
  return {
    stage: w.stageIndex,
    enemies: (w.enemies ?? []).map((e: any) => ({ id: e.arch?.id, hp: e.hp, st: e.state })),
  };
});
const killAll = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) { if (e.state !== "dead") { e.hp = 0; e.state = "dead"; } }
});
const teleportToGate = () => page.evaluate(() => {
  const w = (window as any).__world;
  const g = w.gatePos;
  w.player.body.pos.x = g.x; w.player.body.pos.y = g.y; w.player.body.pos.z = g.z;
  w.player.body.velAlong = 0;
});
const teleportNear = (idx: number, dx = -350, dz = 0, dy = 0) => page.evaluate(([i, off, oz, oy]: any) => {
  const w = (window as any).__world;
  const e = w.enemies[i];
  if (!e) return false;
  w.player.body.pos.x = e.body.pos.x + off;
  w.player.body.pos.y = e.body.pos.y + oy;
  w.player.body.pos.z = e.body.pos.z + oz;
  w.player.body.velAlong = 0;
  w.player.body.velZ = 0;
  w.player.state = "float";
  return true;
}, [idx, dx, dz, dy]);
const shot = async (name: string) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name); };
// Move the ENEMY in front of the (stationary) player so the follow-camera frames it on the path.
const bringEnemy = (idx: number, ahead = 330, side = 0) => page.evaluate(([i, d, s]: any) => {
  const w = (window as any).__world;
  const e = w.enemies[i];
  const p = w.player.body.pos;
  if (!e) return false;
  e.body.pos.x = p.x + d;
  e.body.pos.y = p.y;
  e.body.pos.z = p.z + s;
  e.body.velAlong = 0;
  e.state = "idle";
  return true;
}, [idx, ahead, side]);

// Walk right so the player faces +x (camera behind → subject ahead in frame)
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(1200);
await page.keyboard.up("ArrowRight");

// --- Stage 1 clear → stage 2
killAll();
await page.waitForTimeout(400);
teleportToGate();
await page.waitForTimeout(2500);
let d = await dump();
console.log("after gate:", JSON.stringify(d));

// --- Stage 2: female chicken close-ups (binary .X motion path)
const fi = d.enemies.findIndex((e: any) => e.id === "chicken_female");
const bi = d.enemies.findIndex((e: any) => e.id === "benders_thief");
console.log("chicken_female idx:", fi, "benders_thief idx:", bi);
if (fi >= 0) {
  await bringEnemy(fi, 340, 0); await page.waitForTimeout(900); await shot("stage2_female_close");
  await bringEnemy(fi, 300, -80); await page.waitForTimeout(900); await shot("stage2_female_close2");
}
if (bi >= 0) {
  await bringEnemy(bi, 320, 0); await page.waitForTimeout(900); await shot("stage2_thief_weapon");
}

// --- Boss: clear stage2 → gate → wait out WARNING banner → close-ups
killAll();
await page.waitForTimeout(400);
teleportToGate();
await page.waitForTimeout(2500);
d = await dump();
console.log("boss stage:", JSON.stringify(d));
await page.waitForTimeout(3200); // WARNING banner fade
const bsi = d.enemies.findIndex((e: any) => e.id === "benders");
const gi = d.enemies.findIndex((e: any) => e.id === "giant_pporu");
if (bsi >= 0) {
  await bringEnemy(bsi, 360, 0); await page.waitForTimeout(900); await shot("boss_benders_close");
}
if (gi >= 0) {
  await bringEnemy(gi, 430, 0); await page.waitForTimeout(900); await shot("boss_pporu_close");
}

console.log("CONSOLE ERRORS:", errors.length, errors.slice(0, 5));
await browser.close();
console.log("DONE");
