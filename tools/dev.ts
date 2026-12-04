// Bun Live Bundler & Preview Server for Elsword HK 2014-03 WebGPU Reborn
// Bound to 0.0.0.0, accepts all preview hosts/origins, supports HTTP 206 Range for OGG audio & KOM archives.

import { existsSync, watch } from "fs";
import { join, normalize } from "path";

const ROOT = process.cwd();
const PORT = Number(process.env.PORT) || 3000;

let cachedBundle = "";
let bundleDirty = true;

async function buildBundle(): Promise<string> {
  if (!bundleDirty && cachedBundle) return cachedBundle;
  const res = await Bun.build({
    entrypoints: [join(ROOT, "src/main.ts")],
    target: "browser",
    format: "esm",
    sourcemap: "inline",
    minify: false,
  });
  if (!res.success) {
    const logs = res.logs.map((l) => l.message).join("\n");
    throw new Error(`Bun.build failed:\n${logs}`);
  }
  cachedBundle = await res.outputs[0].text();
  bundleDirty = false;
  return cachedBundle;
}

// Initial build verification at startup
await buildBundle();

try {
  watch(join(ROOT, "src"), { recursive: true }, () => {
    bundleDirty = true;
  });
} catch {
  // Ignore fs.watch limits if any
}

function mimeFor(path: string): string {
  const low = path.toLowerCase();
  if (low.endsWith(".html")) return "text/html; charset=utf-8";
  if (low.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (low.endsWith(".css")) return "text/css; charset=utf-8";
  if (low.endsWith(".json")) return "application/json; charset=utf-8";
  if (low.endsWith(".ogg")) return "audio/ogg";
  if (low.endsWith(".kom")) return "application/octet-stream";
  if (low.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

const server = Bun.serve({
  hostname: "0.0.0.0",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const pathname = decodeURIComponent(url.pathname);

    const baseHeaders: Record<string, string> = {
      "Access-Control-Allow-Origin": "*",
      "Accept-Ranges": "bytes",
    };

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: baseHeaders });
    }

    if (pathname === "/" || pathname === "/index.html") {
      return new Response(Bun.file(join(ROOT, "index.html")), {
        headers: { ...baseHeaders, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" },
      });
    }

    if (pathname === "/build/main.js") {
      try {
        const js = await buildBundle();
        return new Response(js, {
          headers: { ...baseHeaders, "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
        });
      } catch (e) {
        return new Response(String(e), { status: 500, headers: baseHeaders });
      }
    }

    // Serve static files from public/ (/koms/*, /music/*)
    const rel = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "").replace(/^[/\\]+/, "");
    const pubFile = join(ROOT, "public", rel);
    if (existsSync(pubFile)) {
      const f = Bun.file(pubFile);
      const total = f.size;
      const mime = mimeFor(pubFile);
      const range = req.headers.get("range");
      if (range && range.startsWith("bytes=")) {
        const [sStr, eStr] = range.slice(6).split("-");
        const start = Number(sStr) || 0;
        const end = eStr ? Math.min(total - 1, Number(eStr)) : total - 1;
        if (start >= 0 && start <= end && end < total) {
          return new Response(f.slice(start, end + 1), {
            status: 206,
            headers: {
              ...baseHeaders,
              "Content-Type": mime,
              "Content-Range": `bytes ${start}-${end}/${total}`,
              "Content-Length": String(end - start + 1),
            },
          });
        }
      }
      return new Response(f, {
        headers: {
          ...baseHeaders,
          "Content-Type": mime,
          "Content-Length": String(total),
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    return new Response("Not Found", { status: 404, headers: baseHeaders });
  },
});

console.log(`Elsword HK 2014-03 WebGPU Server listening on http://0.0.0.0:${server.port}`);
