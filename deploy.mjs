// Copies the built plugin into a vault:
//   node deploy.mjs "/path/to/vault"   or   OBSIDIAN_VAULT="/path/to/vault" npm run deploy
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const vault = process.argv[2] ?? process.env.OBSIDIAN_VAULT;
if (!vault) {
  console.error('Usage: node deploy.mjs "/path/to/vault" (or set OBSIDIAN_VAULT)');
  process.exit(1);
}
if (!existsSync(join(vault, ".obsidian"))) {
  console.error(`Not an Obsidian vault (no .obsidian folder): ${vault}`);
  process.exit(1);
}
const dest = join(vault, ".obsidian", "plugins", "handwrite");
mkdirSync(dest, { recursive: true });
for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(join("dist", "handwrite", f), join(dest, f));
console.log(`Installed to ${dest}`);
