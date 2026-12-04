// Runtime dump of enemy weapon binding internals + very close weapon shots.
// (TS private fields are compile-time only — reachable from page.evaluate.)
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

const dumpWeapon = (id: string) => page.evaluate((want: string) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  if (!e) return { found: false } as any;
  const a = e.actor;
  const boneNames = a.pose?.ksm?.bones?.map((b: any) => b.name) ?? [];
  const weaponParts = (a.boundParts ?? []).filter((b: any) => b.slot === "weapon" || b.slot === "weaponB");
  return {
    found: true,
    specs: (a.equipSpecs ?? []).map((s: any) => ({ file: s.file, bone: s.bone, rot: s.rotDeg, scale: s.scale })),
    bindingCount: (a.equipBindings ?? []).length,
    boneIdx: (a.equipBones ?? []).map((i: number) => ({ idx: i, name: boneNames[i] })),
    weaponPartCount: weaponParts.length,
    weaponParts: weaponParts.map((b: any) => ({
      verts: b.gpuPart?.part?.numVertices ?? b.gpuPart?.numVertices ?? "?",
      hasBinding: !!b.equipBinding,
      preTx: b.pre ? [Math.round(b.pre[12]), Math.round(b.pre[13]), Math.round(b.pre[14])] : null,
    })),
    attachTx: (a.equipAttaches ?? []).map((m: any) => m ? [Math.round(m[12]), Math.round(m[13]), Math.round(m[14])] : null),
    bodyPos: [Math.round(e.body.pos.x), Math.round(e.body.pos.y), Math.round(e.body.pos.z)],
    meshCloned: (() => { try { return !!(a as any).assets; } catch { return "?"; } })(),
  };
}, id);

const bringEnemy = (idx: number, ahead = 330, side = 0) => page.evaluate(([i, d, s]: any) => {
  const w = (window as any).__world;
  const e = w.enemies[i];
  const p = w.player.body.pos;
  if (!e) return false;
  e.body.pos.x = p.x + d; e.body.pos.y = p.y; e.body.pos.z = p.z + s;
  e.body.velAlong = 0; e.state = "idle"; e.stateTimer = 0.5; e.attackCooldown = 1.5;
  return true;
}, [idx, ahead, side]);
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
const shot = async (name: string) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name); };

await page.keyboard.down("ArrowRight");
await page.waitForTimeout(1000);
await page.keyboard.up("ArrowRight");

// Stage 1: thief
let d = await page.evaluate(() => ((window as any).__world?.enemies ?? []).map((e: any) => e.arch?.id));
console.log("stage1 ids:", JSON.stringify(d));
const ti = d.indexOf("thief_thin_zero");
console.log("THIEF:", JSON.stringify(await dumpWeapon("thief_thin_zero"), null, 1));
if (ti >= 0) {
  await bringEnemy(ti, 95, 0); await page.waitForTimeout(800); await shot("zz_thief_close");
  await bringEnemy(ti, 60, -140); await page.waitForTimeout(800); await shot("zz_thief_close_side");
}

// Stage 2: benders_thief
killAll(); await page.waitForTimeout(400);
teleportToGate(); await page.waitForTimeout(2500);
d = await page.evaluate(() => ((window as any).__world?.enemies ?? []).map((e: any) => e.arch?.id));
console.log("stage2 ids:", JSON.stringify(d));
console.log("BENDERSTHIEF:", JSON.stringify(await dumpWeapon("benders_thief"), null, 1));
const bi = d.indexOf("benders_thief");
if (bi >= 0) {
  await bringEnemy(bi, 95, 0); await page.waitForTimeout(800); await shot("zz_bendersthief_close");
  await bringEnemy(bi, 60, -140); await page.waitForTimeout(800); await shot("zz_bendersthief_close_side");
}
console.log("BENDERS(boss-skip) FEMALE:", JSON.stringify(await dumpWeapon("chicken_female"), null, 1));

console.log("CONSOLE ERRORS:", errors.length, errors.slice(0, 5));
await browser.close();
console.log("DONE");
