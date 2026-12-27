// Starts the real server and the real editor, and runs suite.ts in it.
//   LYNXPROMPT_SERVER          a checkout of LynxPrompt 5 with its dependencies
//   MIGRATE_TEST_DATABASE_URL  a PostgreSQL that may be used for tests
//   PARTS                      main, untrusted or upgrade. All of them by default
//   VSIX                       a packed extension, in place of a new one
import { execFileSync, fork, spawn } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } from "@vscode/test-electron";
import { build } from "esbuild";

const here = resolve(import.meta.dirname);
const checkout = resolve(process.env.LYNXPROMPT_SERVER ?? "");
if (!process.env.LYNXPROMPT_SERVER || !process.env.MIGRATE_TEST_DATABASE_URL) throw new Error("Set LYNXPROMPT_SERVER and MIGRATE_TEST_DATABASE_URL.");
const extension = join(here, "../..");
const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "lx-")));
const folder = (name) => { fs.mkdirSync(join(base, name), { recursive: true }); return join(base, name); };

const serverFile = join(checkout, ".editor-tests.mjs");
await build({ entryPoints: [join(here, "server.mjs")], outfile: serverFile, bundle: true, platform: "node", format: "esm", packages: "external", alias: { "@@": checkout, "@": join(checkout, "src") }, logLevel: "error" });
// VS Code gives a module of the tests the same `vscode` as the extension when it lies below it
const suite = join(extension, ".editor-tests.cjs");
await build({ entryPoints: [join(here, "suite.ts")], outfile: suite, bundle: true, platform: "node", format: "cjs", external: ["vscode"], logLevel: "error" });

const manifest = JSON.parse(fs.readFileSync(join(extension, "package.json"), "utf8"));
const version = /\d+\.\d+\.\d+/.exec(manifest.engines.vscode)[0];
const [program, server] = await Promise.all([downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? version), new Promise((done, fail) => {
  const child = fork(serverFile, { cwd: checkout, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  child.once("message", ({ control }) => done({ child, control }));
  child.once("exit", (code) => fail(new Error(`The server ended with ${code}`)));
})]);
const ask = async (does, more = {}) => (await fetch(server.control, { method: "POST", body: JSON.stringify({ does, ...more }) })).json();
const { url } = await ask("about");

function write(path, value) {
  fs.mkdirSync(join(path, ".."), { recursive: true });
  fs.writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}
/** The profile, the login and the extensions of the part that runs. No part sees what another one left. */
let data;
const settings = {
  // The server of 0.x, which the first sign-in proposes
  "lynxprompt.apiUrl": url,
  "workbench.colorTheme": "Default Dark Modern", "window.dialogStyle": "custom", "security.workspace.trust.startupPrompt": "never", "security.workspace.trust.enabled": true,
  "workbench.startupEditor": "none", "extensions.autoUpdate": false, "update.mode": "none", "telemetry.telemetryLevel": "off",
};
const project = folder("project");
fs.mkdirSync(join(project, ".git"));
// A folder must not be able to choose the server
write(join(project, ".vscode/settings.json"), { "lynxprompt.apiUrl": "http://localhost:9" });

const { ELECTRON_RUN_AS_NODE: _, LYNXPROMPT_API_URL: __, LYNXPROMPT_TOKEN: ___, ...clean } = process.env;
function editor(part, paths, more) {
  const args = [
    project, "--no-sandbox", "--disable-gpu", "--disable-updates", "--skip-welcome", "--skip-release-notes", "--password-store=basic",
    `--user-data-dir=${data}`, `--extensions-dir=${join(data, "extensions")}`, ...paths.map((path) => `--extensionDevelopmentPath=${path}`), ...more,
  ];
  const env = { ...clean, HOME: join(data, "home"), USERPROFILE: join(data, "home"), LYNXPROMPT_CONFIG_DIR: join(data, "config"), PART: part, CONTROL: server.control, LOGS: join(data, "logs"), PROJECT: project, LYNXP: join(extension, "node_modules/lynxprompt/dist/index.js") };
  // One part takes 20 seconds. An editor that waits for a person would wait for ever
  const child = spawn(program, args, { stdio: "inherit", env, timeout: 90_000, killSignal: "SIGKILL" });
  return new Promise((done, fail) => child.once("exit", (code, signal) => (code === 0 ? done() : fail(new Error(`the editor ended with ${signal ?? code}`)))));
}
const inEditor = (part, path, more) => editor(part, [path], [`--extensionTestsPath=${join(path, ".editor-tests.cjs")}`, ...more]);
const TRUST = "--disable-workspace-trust";

function small(id, name, version, main) {
  write(join(base, id, "package.json"), { name, publisher: manifest.publisher, engines: manifest.engines, version, main: "main.js", activationEvents: ["*"], capabilities: { untrustedWorkspaces: { supported: true } } });
  write(join(base, id, "main.js"), `const vscode = require("vscode");\n${main}`);
  return join(base, id);
}
// VS Code saves its state a moment later, and an editor that quits at once can lose it
const thenQuit = (work) => `exports.activate = async ({ secrets, workspaceState }) => {\n${work}\nsetTimeout(() => vscode.commands.executeCommand("workbench.action.quit"), 5000);\n};`;

const parts = {
  main: () => inEditor("main", extension, [TRUST]),
  /** With the packed extension, installed: the editor never disables one that is under development. */
  async untrusted() {
    const vsix = process.env.VSIX ?? join(base, "lynxprompt.vsix");
    if (!process.env.VSIX) execFileSync(process.execPath, [join(extension, "node_modules/@vscode/vsce/vsce"), "package", "--out", vsix], { cwd: extension, stdio: "ignore" });
    const [cli, ...args] = resolveCliArgsFromVSCodeExecutablePath(program);
    execFileSync(cli, [...args.filter((a) => !/^--(extensions|user-data)-dir/.test(a)), "--no-sandbox", `--user-data-dir=${data}`, `--extensions-dir=${join(data, "extensions")}`, "--install-extension", vsix], { stdio: "ignore", env: clean, shell: process.platform === "win32" });
    const tests = small("tests", "tests", "1.0.0", "");
    fs.copyFileSync(suite, join(tests, ".editor-tests.cjs"));
    await inEditor("untrusted", tests, []);
    // The same installed extension does start in a folder that is trusted
    await inEditor("trusted", tests, [TRUST]);
  },
  /** From 0.x to this version. With tests the editor keeps nothing on the disk, so this starts it as a person does. */
  async upgrade() {
    await editor("upgrade", [small("before", manifest.name, "0.1.93", thenQuit(`await secrets.store("lynxprompt.token:${url}", "old-token");
      await workspaceState.update("lynxprompt.linkMappings", { a: { localPath: "OLD.md", blueprintId: "bp_1", server: "${url}" } });`))], [TRUST]);
    const logged = () => fs.readdirSync(join(data, "logs"), { recursive: true }).filter((f) => f.endsWith("-LynxPrompt.log")).map((f) => fs.readFileSync(join(data, "logs", f), "utf8")).join("");
    // Waits for the text in the log. The second start finds it there already, and has 5 seconds to say it again
    const start = () => editor("upgrade", [extension, small("driver", "driver", "1.0.0", thenQuit(`await vscode.extensions.getExtension("lynxprompt.lynxprompt").activate();
      const { readdirSync, readFileSync } = require("fs");
      const said = () => readdirSync(process.env.LOGS, { recursive: true }).some((f) => f.endsWith("-LynxPrompt.log") && readFileSync(process.env.LOGS + "/" + f, "utf8").includes("have no effect"));
      for (let i = 0; i < 100 && !said(); i++) await new Promise((done) => setTimeout(done, 200));`))], [TRUST]);
    await start();
    await start();
    const all = logged();
    for (const text of ["Sign in once again", `${url}/settings`, `OLD.md was linked to the item bp_1 at ${url}`, "choose its item: OLD.md", "The settings of the old version have no effect"]) {
      const times = all.split(text).length - 1;
      if (times !== 1) throw new Error(`Said ${times} times and not once: ${text}\n${all}`);
    }
    if (all.includes("old-token")) throw new Error("The old token is in the log");
  },
};

let failed = 0;
try {
  for (const part of process.env.PARTS?.split(",") ?? Object.keys(parts)) {
    data = folder(part);
    fs.mkdirSync(join(data, "home"));
    write(join(data, "User/settings.json"), settings);
    await parts[part]().then(() => console.log(`${part}: passed`), (error) => { failed++; console.log(`${part}: failed: ${error.message}`); });
  }
} finally {
  server.child.removeAllListeners("exit");
  await new Promise((done) => { server.child.once("exit", done); server.child.send("end"); });
  for (const path of [serverFile, suite]) fs.rmSync(path, { force: true });
  if (!failed) fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
