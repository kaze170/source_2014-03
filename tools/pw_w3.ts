// Anchored teleport: re-anchor enemy LineMap body at target, then isolated+full weapon shots.
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";
const exe = await chromium.executablePath();
const baseArgs = chromium.args.filter((a) => a !== "--in-process-gpu");
const browser = await pw.launch({
  executablePath: exe, headless: true,
  args: [...baseArgs, "--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan",
    "--use-vulkan=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto("http://127.0.0.1:3000/#debug", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.locator("#btn-quick-dungeon").click();
await page.waitForTimeout(3000);
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(2500);
await page.keyboard.up("ArrowRight");
await page.waitForTimeout(300);

const bringA = (id: string, ahead: number, side = 0) => page.evaluate(([want, d, s]: any) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  const p = w.player.body.pos;
  if (!e) return false;
  const lm = w.stageWorld.lineMap;
  const snap = lm.findNearestGround({ x: p.x + d, y: p.y, z: p.z + s });
  e.body.lineIndex = snap.lineIndex;
  e.body.t = snap.t;
  e.body.pos = { ...snap.pos };
  e.body.grounded = true;
  e.body.velAlong = 0;
  e.body.velY = 0;
  e.state = "idle";
  e.stateTimer = 9;
  e.attackCooldown = 9;
  return { snap: { li: snap.lineIndex, t: Math.round(snap.t * 100) / 100, dist: Math.round(snap.dist) } };
}, [id, ahead, side]);
const info = (id: string) => page.evaluate((want: string) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  if (!e) return null;
  const a = e.actor;
  const bp = (a.boundParts ?? []).find((b: any) => b.slot === "weapon");
  const M = a.modelMatrix, P = bp.palette;
  const pt = [P[12], P[13], P[14], 1];
  const wt = [0, 1, 2, 3].map(k => pt[0]*M[k] + pt[1]*M[4+k] + pt[2]*M[8+k] + pt[3]*M[12+k]);
  return {
    enemy: [Math.round(e.body.pos.x), Math.round(e.body.pos.y), Math.round(e.body.pos.z)],
    player: [Math.round(w.player.body.pos.x), Math.round(w.player.body.pos.y), Math.round(w.player.body.pos.z)],
    weaponWorldT: wt.slice(0, 3).map((v: number) => Math.round(v)),
  };
}, id);
const iso = (id: string) => page.evaluate((want: string) => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    const a = e.actor;
    if (!a.__full) a.__full = a.boundParts;
    if (e.arch?.id === want) a.boundParts = a.boundParts.filter((b: any) => b.slot === "weapon");
    else a.boundParts = [];
  }
}, id);
const restore = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    const a = e.actor;
    if (a.__full) a.boundParts = a.__full;
  }
});
const shot = async (n: string) => { await page.screenshot({ path: `shots/verify/${n}.png` }); console.log("shot", n); };

console.log("bring:", JSON.stringify(await bringA("thief_thin_zero", 120, -40)));
await page.waitForTimeout(900);
console.log("info:", JSON.stringify(await info("thief_thin_zero")));
await iso("thief_thin_zero");
await page.waitForTimeout(400);
await shot("w3_thief_iso");
await restore();
await page.waitForTimeout(400);
await shot("w3_thief_full");

// Stage 2
const killAll = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) { if (e.state !== "dead") { e.hp = 0; e.state = "dead"; } }
});
const gate = () => page.evaluate(() => {
  const w = (window as any).__world; const g = w.gatePos;
  w.player.body.pos.x = g.x; w.player.body.pos.y = g.y; w.player.body.pos.z = g.z;
  w.player.body.velAlong = 0;
});
killAll(); await page.waitForTimeout(400); gate(); await page.waitForTimeout(2500);
console.log("bring2:", JSON.stringify(await bringA("benders_thief", 130, -30)));
await page.waitForTimeout(900);
console.log("info2:", JSON.stringify(await info("benders_thief")));
await iso("benders_thief");
await page.waitForTimeout(400);
await shot("w3_bthief_iso");
await restore();
await page.waitForTimeout(400);
await shot("w3_bthief_full");
await browser.close();
