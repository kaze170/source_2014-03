// Micro-probe: where does the weapon matrix actually sit vs the bone?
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

const probe = (id: string) => page.evaluate((want: string) => {
  const w = (window as any).__world;
  const e = (w.enemies ?? []).find((x: any) => x.arch?.id === want);
  if (!e) return { found: false } as any;
  const a = e.actor;
  const k = a.pose.ksm;
  const r = (m: any) => m ? [m[12], m[13], m[14]].map((v: number) => Math.round(v * 100) / 100) : null;
  const out: any = {
    specs: (a.equipSpecs ?? []).map((s: any) => ({ file: s.file, bone: s.bone, rot: s.rotDeg, scale: s.scale })),
    weaponParts: (a.boundParts ?? []).filter((b: any) => b.slot === "weapon").map((b: any) => ({
      verts: b.gpuPart?.part?.numVertices ?? "?",
      preT: r(b.pre),
      boneName: (() => { const i = a.equipBones?.[0]; return i >= 0 ? k.bones[i]?.name : "?"; })(),
      boneWorldT: r(a.pose.worldMats?.[a.equipBones?.[0]]),
      worldMatT: r(a.equipBindings?.[0]?.worldMat),
      attachT: r(a.equipAttaches?.[0]),
    })),
    bodyPos: [Math.round(e.body.pos.x), Math.round(e.body.pos.y), Math.round(e.body.pos.z)],
    // weapon trace (attack hit line) — proves trace bones resolved
    trace: a.weaponTrace ? { parent: a.weaponTrace.parentBoneName, s: a.weaponTrace.startLocal, e: a.weaponTrace.endLocal } : null,
  };
  return out;
}, id);

console.log("THIEF:", JSON.stringify(await probe("thief_thin_zero"), null, 1));
console.log("BENDERSTHIEF:", JSON.stringify(await probe("benders_thief"), null, 1));

// advance to boss for benders club reference
const killAll = () => page.evaluate(() => {
  const w = (window as any).__world;
  for (const e of w.enemies ?? []) { if (e.state !== "dead") { e.hp = 0; e.state = "dead"; } }
});
const gate = () => page.evaluate(() => {
  const w = (window as any).__world; const g = w.gatePos;
  w.player.body.pos.x = g.x; w.player.body.pos.y = g.y; w.player.body.pos.z = g.z; w.player.body.velAlong = 0;
});
killAll(); await page.waitForTimeout(400); gate(); await page.waitForTimeout(2500);
killAll(); await page.waitForTimeout(400); gate(); await page.waitForTimeout(2500);
console.log("BENDERS:", JSON.stringify(await probe("benders"), null, 1));
console.log("ERRORS:", errors.length, errors.slice(0, 3));
await browser.close();
