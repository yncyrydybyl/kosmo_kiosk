/**
 * Zero-dependency static server for the widget under test (Node >= 23 runs this .ts directly).
 *
 *   node lib/serve.ts --dir ../apps/widget/dist --port 4476 --csp            # http (local + sizes specs)
 *   node lib/serve.ts --dir ../apps/widget/dist --port 8476 --https --csp    # https://localhost for Element
 *
 * With --csp it sends the same Content-Security-Policy as production nginx
 * (deploy/nginx/default.conf.template), so CSP regressions show up here and not after a deploy.
 * The self-signed cert for --https is generated into e2e/.certs/ (gitignored).
 */
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { readFileSync, existsSync, statSync, mkdirSync } from "node:fs";
import { join, extname, normalize, resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const E2E = resolve(HERE, "..");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** the production CSP from the nginx template; the widget needs no network, so connect-src is 'self' */
export function prodCsp(): string {
  const tpl = readFileSync(resolve(E2E, "../deploy/nginx/default.conf.template"), "utf8");
  const m = tpl.match(/set \$kosmo_csp "([^"]+)"/);
  if (!m) throw new Error("CSP not found in the nginx template");
  return m[1]!.replace("${KOSMO_CONNECT_SRC}", process.env.KOSMO_CONNECT_SRC ?? "'self'").replace("${KOSMO_FRAME_ANCESTORS}", "*");
}

export function ensureCert(): { key: Buffer; cert: Buffer } {
  const dir = join(E2E, ".certs");
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  if (!existsSync(key) || !existsSync(cert)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "825",
      "-keyout", key, "-out", cert, "-subj", "/CN=localhost",
      "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ], { stdio: "ignore" });
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

export function startServer(opts: { dir: string; port: number; https?: boolean; csp?: boolean }) {
  const root = resolve(opts.dir);
  const csp = opts.csp ? prodCsp() : null;
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]!.split("#")[0]!);
    if (urlPath === "/healthz") {
      res.writeHead(200);
      res.end("ok\n");
      return;
    }
    let rel = normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
    if (rel === "/" || rel === "") rel = "/index.html";
    const file = join(root, rel);
    if (!file.startsWith(root)) {
      res.writeHead(403);
      res.end();
      return;
    }
    // no client-side routes: a missing file is a real 404 (GAME.md §11)
    if (!existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("404");
      return;
    }
    const headers: Record<string, string> = {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-cache",
    };
    if (csp) headers["content-security-policy"] = csp;
    res.writeHead(200, headers);
    res.end(readFileSync(file));
  };
  const server = opts.https ? createHttps(ensureCert(), handler) : createHttp(handler);
  server.listen(opts.port, "127.0.0.1");
  const url = `${opts.https ? "https" : "http"}://${opts.https ? "localhost" : "127.0.0.1"}:${opts.port}/`;
  return { server, url, stop: () => new Promise<void>((r) => server.close(() => r())) };
}

// CLI
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const get = (k: string, d?: string) => {
    const i = a.indexOf(k);
    return i >= 0 ? a[i + 1] : d;
  };
  const dir = get("--dir", resolve(E2E, "../apps/widget/dist"))!;
  const s = startServer({ dir, port: Number(get("--port", "4476")), https: a.includes("--https"), csp: a.includes("--csp") });
  console.log(`[serve] ${s.url} <- ${dir}${a.includes("--csp") ? " (prod CSP)" : ""}`);
}
