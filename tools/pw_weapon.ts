// Weapon-attachment close-ups: front/side/mid-swing shots + lua-faithful spec dumps.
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
    enemies: (w.enemies ?? []).map((e: any) => ({
      id: e.arch?.id, hp: e.hp, st: e.state,
      x: Math.round(e.body?.pos?.x ?? 0), z: Math.round(e.body?.pos?.z ?? 0),
      weapon: e.arch?.weapon ?? null,
      bone: e.arch?.weaponBone ?? null,
      rot: e.arch?.weaponRotDeg ?? null,
      scale: e.arch?.weaponScale ?? null,
    })),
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
  e.stateTimer = 0.5;
  e.attackCooldown = 1.5;
  return true;
}, [idx, ahead, side]);
const shot = async (name: string) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name); };

// Face +x
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(1000);
await page.keyboard.up("ArrowRight");

// ================= Stage 1: thief_thin_zero (weapon: Mesh_Thief_Thin_Zero_Weapon_Sorted.X @ Dummy01, scale 1.2)
let d = await dump();
console.log("stage1:", JSON.stringify(d.enemies.filter((e: any) => e.weapon)));
const ti = d.enemies.findIndex((e: any) => e.id === "thief_thin_zero");
if (ti >= 0) {
  await bringEnemy(ti, 190, 0); await page.waitForTimeout(600); await shot("w_thief_front");
  await bringEnemy(ti, 40, 210); await page.waitForTimeout(600); await shot("w_thief_side");
  // Within attack range (145*0.88≈128) → AI winds up and swings
  await bringEnemy(ti, 120, 0); await page.waitForTimeout(900);
  await shot("w_thief_swing1"); await page.waitForTimeout(350);
  await shot("w_thief_swing2"); await page.waitForTimeout(350);
  await shot("w_thief_swing3");
}

// ================= Stage 2
killAll(); await page.waitForTimeout(400);
teleportToGate(); await page.waitForTimeout(2500);
d = await dump();
console.log("stage2:", JSON.stringify(d.enemies.filter((e: any) => e.weapon || e.id === "chicken_female")));
const bi = d.enemies.findIndex((e: any) => e.id === "benders_thief");
const fi = d.enemies.findIndex((e: any) => e.id === "chicken_female");
if (bi >= 0) {
  await bringEnemy(bi, 190, 0); await page.waitForTimeout(600); await shot("w_bendersthief_front");
  await bringEnemy(bi, 40, 210); await page.waitForTimeout(600); await shot("w_bendersthief_side");
  await bringEnemy(bi, 130, 0); await page.waitForTimeout(900);
  await shot("w_bendersthief_swing1"); await page.waitForTimeout(350);
  await shot("w_bendersthief_swing2"); await page.waitForTimeout(350);
  await shot("w_bendersthief_swing3");
}
if (fi >= 0) {
  await bringEnemy(fi, 200, 0); await page.waitForTimeout(700); await shot("w_female_a");
  await page.waitForTimeout(1600); await shot("w_female_b"); // animation compare frames
}

// ================= Boss: clean club shot after banner
killAll(); await page.waitForTimeout(400);
teleportToGate(); await page.waitForTimeout(5500); // WARNING banner (2.4s) + fade
d = await dump();
console.log("boss:", JSON.stringify(d.enemies.filter((e: any) => e.weapon)));
const bsi = d.enemies.findIndex((e: any) => e.id === "benders");
if (bsi >= 0) {
  await bringEnemy(bsi, 230, 0); await page.waitForTimeout(700); await shot("w_benders_club");
}

console.log("CONSOLE ERRORS:", errors.length, errors.slice(0, 5));
await browser.close();
console.log("DONE");
