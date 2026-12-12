import { cpSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Exercise the same standalone entry point and asset layout as the production image.
const web = path.resolve(import.meta.dirname, "..");
const dist = path.resolve(web, process.env.NEXT_DIST_DIR?.trim() || ".next-e2e");
const standalone = path.join(dist, "standalone", "apps", "web");
const { config } = JSON.parse(readFileSync(path.join(dist, "required-server-files.json"), "utf8"));
if (existsSync(path.join(web, "public"))) {
  cpSync(path.join(web, "public"), path.join(standalone, "public"), { recursive: true });
}
cpSync(path.join(dist, "static"), path.join(standalone, config.distDir, "static"), { recursive: true });
process.env.HOSTNAME = "127.0.0.1";
await import(pathToFileURL(path.join(standalone, "server.js")).href);
