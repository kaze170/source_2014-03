import { mkdirSync, copyFileSync } from "fs";
import { join } from "path";

const ROOT = process.cwd();
mkdirSync(join(ROOT, "dist/build"), { recursive: true });
copyFileSync(join(ROOT, "index.html"), join(ROOT, "dist/index.html"));

const res = await Bun.build({
  entrypoints: [join(ROOT, "src/main.ts")],
  outdir: join(ROOT, "dist/build"),
  target: "browser",
  format: "esm",
  minify: true,
});

if (!res.success) {
  console.error(res.logs);
  process.exit(1);
}
console.log("Built dist/build/main.js successfully!");
