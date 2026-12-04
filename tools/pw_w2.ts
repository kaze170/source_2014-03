// Thief weapon: settle on ground, compute weapon world T on CPU, isolate-draw.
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

// Walk off the starting leaf onto solid path
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(2200);
await page.keyboard.up("ArrowRight");
await page.waitForTimeout(400);

const state = () => page.evaluate(() => {
  const w = (window as any).__world;
  const p = w.player.body.pos;
  return { px: Math.round(p.x), py: Math.round(p.y), pz: Math.round(p.z),
    enemies: (w.enemies ?? []).map((e: any) => ({ id: e.arch?.id, x: Math.round(e.body.pos.x), y: Math.round(e.body.pos.y), z: Math.round(e.body.pos.z), st: e.state })) };
});
console.log("after walk:", JSON.stringify(await state()));

const bring = (id: string, ahead: number, side = 0) => page.evaluate(([want, d, s]: any) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  const p = w.player.body.pos;
  if (!e) return false;
  e.body.pos.x = p.x + d; e.body.pos.y = p.y; e.body.pos.z = p.z + s;
  e.body.velAlong = 0; e.state = "idle"; e.stateTimer = 9; e.attackCooldown = 9;
  return true;
}, [id, ahead, side]);
console.log("bring:", await bring("thief_thin_zero", 110, -30));
await page.waitForTimeout(1500); // settle (fall to ground if needed)

const info = await page.evaluate(() => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === "thief_thin_zero");
  const a = e.actor;
  const bp = (a.boundParts ?? []).find((b: any) => b.slot === "weapon");
  const M = a.modelMatrix, P = bp.palette;
  // worldT = model × palette (row-vector DX: v' = v × P × M → translate = P.t × M)
  const pt = [P[12], P[13], P[14], 1];
  const wt = [0,1,2,3].map(k => pt[0]*M[0*4+k] + pt[1]*M[1*4+k] + pt[2]*M[2*4+k] + pt[3]*M[3*4+k]);
  return {
    enemy: { x: Math.round(e.body.pos.x), y: Math.round(e.body.pos.y), z: Math.round(e.body.pos.z) },
    player: { x: Math.round(w.player.body.pos.x), y: Math.round(w.player.body.pos.y), z: Math.round(w.player.body.pos.z) },
    weaponWorldT: wt.slice(0, 3).map((v: number) => Math.round(v)),
    inBounds: Math.abs(wt[0]) < 100000,
  };
});
console.log("info:", JSON.stringify(info));

// Isolate: strip ALL enemies' bodies except keep thief weapon; strip other enemies entirely
await page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) {
    const a = e.actor;
    const isThief = e.arch?.id === "thief_thin_zero";
    a.boundParts = isThief ? a.boundParts.filter((b: any) => b.slot === "weapon") : [];
  }
});
await page.waitForTimeout(500);
await page.screenshot({ path: "shots/verify/w2_thief_iso.png" });
console.log("shot w2_thief_iso");

// Full view (bodies back? reload not needed — second shot with thief body only)
await page.evaluate(() => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === "thief_thin_zero");
  e.actor.boundParts = e.actor.__saved ?? e.actor.boundParts;
});
await browser.close();
