// Probe: console timeline + canvas pixel sampling to locate WebGPU device loss.
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const exe = await chromium.executablePath();
const browser = await pw.launch({
  executablePath: exe,
  headless: true,
  args: [
    ...chromium.args,
    "--enable-unsafe-webgpu",
    "--enable-features=Vulkan",
    "--use-webgpu-adapter=swiftshader",
    "--disable-gpu-sandbox",
    "--no-sandbox",
  ],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const t0 = Date.now();
page.on("console", (msg) => console.log(`[${((Date.now()-t0)/1000).toFixed(1)}s][${msg.type()}]`, msg.text().slice(0, 300)));
page.on("pageerror", (e) => console.log(`[${((Date.now()-t0)/1000).toFixed(1)}s][pageerror]`, e.message.slice(0, 300)));

const probe = () => page.evaluate(() => {
  const c = document.getElementById("gpu") as HTMLCanvasElement | null;
  if (!c) return { canvas: false } as any;
  const out: any = { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, display: getComputedStyle(c).display };
  try {
    const off = document.createElement("canvas");
    off.width = 8; off.height = 8;
    const ctx = off.getContext("2d")!;
    ctx.drawImage(c, 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i+1]; b += d[i+2]; }
    out.avg = [Math.round(r/64), Math.round(g/64), Math.round(b/64)];
  } catch (e: any) { out.err = String(e); }
  return out;
});

await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(3000);
console.log("PROBE title:", JSON.stringify(await probe()));

await page.locator("#btn-quick-dungeon").click();
await page.waitForTimeout(1500);
console.log("PROBE dungeon+1.5s:", JSON.stringify(await probe()));
await page.waitForTimeout(3000);
console.log("PROBE dungeon+4.5s:", JSON.stringify(await probe()));

// hold right a bit
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(4000);
await page.keyboard.up("ArrowRight");
console.log("PROBE after walk:", JSON.stringify(await probe()));

await browser.close();
console.log("DONE");
