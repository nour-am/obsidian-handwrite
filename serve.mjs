// Serves this folder over HTTPS on the local network so the test page can be
// opened on an iPad:  node serve.mjs
// HTTPS matters: WebKit only exposes the high-rate pencil samples
// (getCoalescedEvents) on secure pages. The certificate is self-signed, so
// Safari shows a warning once; choose "Show Details" then "visit this website".
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, resolve } from "node:path";

const PORT = Number(process.env.PORT ?? 8766);
const ROOT = resolve(".");
const ips = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n.address);

const dir = join(ROOT, ".cert");
const key = join(dir, "key.pem"), cert = join(dir, "cert.pem"), made = join(dir, "ips.txt");
if (!existsSync(cert) || !existsSync(made) || readFileSync(made, "utf8") !== ips.join(",")) {
  mkdirSync(dir, { recursive: true });
  const san = ["DNS:localhost", "IP:127.0.0.1", ...ips.map((ip) => "IP:" + ip)].join(",");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "365",
    "-keyout", key, "-out", cert, "-subj", "/CN=Handwrite test", "-addext", "subjectAltName=" + san], { stdio: "ignore" });
  writeFileSync(made, ips.join(","));
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "https://x").pathname));
  const file = join(ROOT, path);
  // Only the test page and what it loads; nothing else in the folder is exposed.
  const allowed = file.startsWith(join(ROOT, "test") + "/") || file === join(ROOT, "styles.css");
  if (!allowed || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end("Not found"); return; }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
  res.end(readFileSync(file));
}).listen(PORT, "0.0.0.0", () => {
  console.log("Open on the iPad (same Wi-Fi):");
  for (const ip of ips) console.log(`  https://${ip}:${PORT}/test/harness.html`);
});
