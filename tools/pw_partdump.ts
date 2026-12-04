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
const d = await page.evaluate(() => {
  const w = (window as any).__world;
  const out: any = {};
  for (const e of w.enemies ?? []) {
    const id = e.arch?.id;
    if (out[id]) continue;
    const a = e.actor;
    out[id] = (a.boundParts ?? []).filter((b: any) => b.slot === "weapon").map((b: any) => {
      const p = b.gpuPart?.part;
      const idxCount = (p?.subsets ?? []).reduce((s: number, x: any) => s + (x.indexCount ?? 0), 0);
      const gpuSub = (b.gpuPart?.subsets ?? []).map((x: any) => x.subset?.indexCount ?? x.indexCount ?? "?");
      return {
        verts: p?.numVertices,
        indices: p?.indices?.length,
        subsets: (p?.subsets ?? []).length,
        idxCount,
        gpuSub,
        bones: p?.bones?.length,
        hasJoints: !!p?.joints,
        preLen: b.pre?.length,
        paletteLen: b.palette?.length,
        tex: (p?.subsets ?? []).map((x: any) => x.textureName),
        frame: p?.frameName,
      };
    });
    if (!out[id].length) delete out[id];
  }
  return out;
});
console.log(JSON.stringify(d, null, 1));
await browser.close();
