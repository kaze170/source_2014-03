// Minimal WebGPU canvas-present test: flags via argv (comma list), reports pixel + device loss.
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const exe = await chromium.executablePath();
const extra = (process.argv[2] ?? "").split(",").filter(Boolean);

const browser = await pw.launch({
  executablePath: exe,
  headless: true,
  args: [...chromium.args, "--no-sandbox", "--enable-unsafe-webgpu", ...extra],
});
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
const logs: string[] = [];
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text().slice(0, 160)}`));

await page.goto("http://127.0.0.1:3000/wgpu_test.html", { waitUntil: "load", timeout: 30000 });

const res = await page.evaluate(() => (window as any).__result);
await page.screenshot({ path: "/tmp/wgpu_test_shot.png" });
console.log("RESULT", JSON.stringify(res));
for (const l of logs) console.log("LOG", l);
await browser.close();
