// Serves the built bench (web/dist-bench) on http://localhost with the app's exact CSP, proxies
// /api GETs to the local debug build, and writes posted results to a folder outside the repo.
// Usage: node bench/server.ts <output folder> [port]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = process.argv[2];
const port = Number(process.argv[3] ?? 18790);
if (outDir === undefined) throw new Error("usage: node bench/server.ts <output folder> [port]");

const DIST = fileURLToPath(new URL("../dist-bench", import.meta.url));
const API = "http://127.0.0.1:18789";
const MAX_BODY = 64 * 1024 * 1024;
// Same value as src/lib.rs sends.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
};

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array): void {
  res.writeHead(status, {
    "content-type": type,
    "content-security-policy": CSP,
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  if (req.method === "POST" && url.pathname === "/bench/save") {
    const name = url.searchParams.get("name") ?? "";
    const local = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
    if (!local.includes(req.headers.origin ?? "") || !/^[\w-]+\.(json|jpg|png)$/.test(name)) {
      send(res, 400, "text/plain", "bad save request");
      return;
    }
    await writeFile(join(outDir ?? ".", name), await readBody(req));
    send(res, 200, "text/plain", "saved");
    return;
  }
  if (req.method !== "GET") {
    send(res, 405, "text/plain", "GET only");
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    const upstream = await fetch(API + url.pathname + url.search);
    send(res, upstream.status, "application/json", new Uint8Array(await upstream.arrayBuffer()));
    return;
  }
  const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
  try {
    const body = await readFile(join(DIST, path));
    send(res, 200, TYPES[extname(path)] ?? "application/octet-stream", body);
  } catch {
    send(res, 404, "text/plain", "not found");
  }
}

await mkdir(outDir, { recursive: true });
createServer((req, res) => {
  handle(req, res).catch((e: unknown) => {
    console.error(e);
    if (!res.headersSent) send(res, 502, "text/plain", "failed");
  });
}).listen(port, "127.0.0.1", () => {
  console.log(`bench on http://localhost:${port}, results in ${outDir}`);
});
