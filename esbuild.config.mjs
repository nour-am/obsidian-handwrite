import esbuild from "esbuild";
import { copyFileSync } from "node:fs";

// Everything Obsidian needs, in one folder that can be copied as-is into
// <vault>/.obsidian/plugins/.
const OUT = "dist/handwrite";

const watch = process.argv.includes("--watch");
const common = { bundle: true, target: "es2020", logLevel: "info" };

// The render worker, as its own script for the test page.
const worker = {
  ...common,
  entryPoints: ["src/worker.ts"],
  outfile: "test/worker.js",
  format: "iife",
};

// Obsidian loads a plugin as one file, so the worker's code is compiled first
// and embedded in main.js as a string (started from a Blob at run time).
async function workerSource() {
  const out = await esbuild.build({ ...worker, outfile: undefined, write: false, minify: true, logLevel: "silent" });
  return out.outputFiles[0].text;
}

// The plugin itself (loaded by Obsidian).
const plugin = {
  ...common,
  entryPoints: ["src/main.ts"],
  outfile: `${OUT}/main.js`,
  format: "cjs",
  external: ["obsidian"],
  minify: !watch,
  define: { __WORKER_SOURCE__: JSON.stringify(await workerSource()) },
  plugins: [{
    name: "copy-plugin-files",
    setup(build) {
      build.onEnd(() => { for (const f of ["manifest.json", "styles.css"]) copyFileSync(f, `${OUT}/${f}`); });
    },
  }],
};

// The drawing engine alone, for the browser test page (no Obsidian needed).
const harness = {
  ...common,
  entryPoints: ["src/pad.ts"],
  outfile: "test/engine.js",
  format: "iife",
  globalName: "Handwrite",
};

const all = [plugin, harness, worker];
if (watch) {
  for (const cfg of all) (await esbuild.context(cfg)).watch();
} else {
  await Promise.all(all.map((cfg) => esbuild.build(cfg)));
}
