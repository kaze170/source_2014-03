// Flag-variant probe: does the WebGPU device survive boot?
import chromium from "@sparticuz/chromium";
import { chromium as pw } from "playwright-core";

const exe = await chromium.executablePath();
const variant = process.argv[2] ?? "drop-inproc";

const base = chromium.args.filter((a) => {
  if (variant === "drop-inproc") return a !== "--in-process-gpu";
  if (variant === "minimal") return false;
  return true;
});
const extra = variant === "minimal"
  ? ["--no-sandbox", "--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"]
  : ["--no-sandbox", "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-webgpu-adapter=swiftshader"];

const browser = await pw.launch({
  executablePath: exe,
  headless: true,
  args: [...base, ...extra],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
let lost = false;
page.on("console", (msg) => {
  const t = msg.text();
  if (t.includes("device lost") || t.includes("Instance reference")) {
    lost = true;
    console.log(`[${variant}][console:${msg.type()}]`, t.slice(0, 200));
  }
});
page.on("pageerror", (e) => console.log(`[${variant}][pageerror]`, e.message.slice(0, 200)));

await page.goto("http://127.0.0.1:3000/", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForFunction(() => !document.getElementById("boot"), null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(6000);
console.log(`[${variant}] deviceLost=${lost}`);
await browser.close();
