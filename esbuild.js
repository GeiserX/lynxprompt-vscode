const { copyFileSync, mkdirSync } = require("node:fs");
const { dirname, join } = require("node:path");
const esbuild = require("esbuild");

const production = process.argv.includes("--production");

async function main() {
  const context = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node22",
    minify: production,
    sourcemap: !production,
    outfile: "dist/extension.js",
    external: ["vscode"],
    logLevel: "info",
  });
  // The shared client bundles yaml, and the licence of yaml asks for its notice
  mkdirSync("dist", { recursive: true });
  copyFileSync(join(dirname(require.resolve("lynxprompt/client")), "yaml.LICENSE"), "dist/yaml.LICENSE");
  if (process.argv.includes("--watch")) return context.watch();
  await context.rebuild();
  await context.dispose();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
