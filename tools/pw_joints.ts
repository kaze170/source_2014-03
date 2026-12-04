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
await page.waitForTimeout(3500);
const dump = (id: string) => page.evaluate((want: string) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  if (!e) return null;
  const a = e.actor;
  const bp = (a.boundParts ?? []).find((b: any) => b.slot === "weapon");
  if (!bp) return { noWeapon: true };
  const p = bp.gpuPart.part;
  const j = p.joints;
  const vals = new Set<number>();
  for (let i = 0; i < (j?.length ?? 0); i++) vals.add(j[i]);
  // weapon skeleton frame names + where the attach bone sits
  const model = (a as any).assets?.getMesh?.(a.equipSpecs[0].file);
  return {
    jointVals: [...vals].sort((x, y) => x - y),
    bonesLen: p.bones.length,
    boneNames: p.bones.map((b: any) => b.boneName),
    paletteSlots: bp.palette.length / 16,
    frames: model?.frames?.map((f: any) => f.name) ?? "?",
    bindT: p.bones.map((b: any) => [b.boneFrameIndex, Array.from(b.offsetMatrix.slice(12, 15)).map((v: number) => Math.round(v))]),
  };
}, id);
console.log("THIEF:", JSON.stringify(await dump("thief_thin_zero"), null, 1));
const killAll = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) { if (e.state !== "dead") { e.hp = 0; e.state = "dead"; } }
});
const gate = () => page.evaluate(() => {
  const w = (window as any).__world; const g = w.gatePos;
  w.player.body.pos.x = g.x; w.player.body.pos.y = g.y; w.player.body.pos.z = g.z; w.player.body.velAlong = 0;
});
killAll(); await page.waitForTimeout(400); gate(); await page.waitForTimeout(2500);
console.log("BENDERSTHIEF:", JSON.stringify(await dump("benders_thief"), null, 1));
await browser.close();
