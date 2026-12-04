// Isolate weapon rendering: dump palette for NaN + strip body parts so only weapons draw.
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
const errors: string[] = [];
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
await page.goto("http://127.0.0.1:3000/#debug", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(1200);
await page.locator("#btn-quick-dungeon").click();
await page.waitForTimeout(3500);

const weaponOnly = (id: string) => page.evaluate((want: string) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  if (!e) return { found: false } as any;
  const a = e.actor;
  const before = a.boundParts.length;
  const wp = a.boundParts.filter((b: any) => b.slot === "weapon");
  const pal = wp[0]?.palette ? Array.from(wp[0].palette.slice(0, 16)).map((v: number) => Math.round(v * 1000) / 1000) : null;
  const hasNaN = pal ? pal.some((v: number) => !Number.isFinite(v)) : null;
  a.boundParts = wp; // strip body → only weapons render
  return { found: true, before, weaponCount: wp.length, pal, hasNaN, verts: wp[0]?.gpuPart?.part?.numVertices };
}, id);
const bring = (id: string, ahead: number) => page.evaluate(([want, d]: any) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  const p = w.player.body.pos;
  if (!e) return false;
  e.body.pos.x = p.x + d; e.body.pos.y = p.y; e.body.pos.z = p.z;
  e.body.velAlong = 0; e.state = "idle"; e.stateTimer = 9; e.attackCooldown = 9;
  return true;
}, [id, ahead]);
const shot = async (n: string) => { await page.screenshot({ path: `shots/verify/${n}.png` }); console.log("shot", n); };

// Stage1 thief — weapon only
console.log("THIEF:", JSON.stringify(await weaponOnly("thief_thin_zero")));
await bring("thief_thin_zero", 130); await page.waitForTimeout(700);
await shot("wonly_thief");

// Stage2 benders_thief — weapon only
const killAll = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) { if (e.state !== "dead") { e.hp = 0; e.state = "dead"; } }
});
const gate = () => page.evaluate(() => {
  const w = (window as any).__world; const g = w.gatePos;
  w.player.body.pos.x = g.x; w.player.body.pos.y = g.y; w.player.body.pos.z = g.z; w.player.body.velAlong = 0;
});
killAll(); await page.waitForTimeout(400); gate(); await page.waitForTimeout(2500);
console.log("BENDERSTHIEF:", JSON.stringify(await weaponOnly("benders_thief")));
await bring("benders_thief", 130); await page.waitForTimeout(700);
await shot("wonly_bendersthief");

console.log("ERRORS:", errors.length, errors.slice(0, 3));
await browser.close();
