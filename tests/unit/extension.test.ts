import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import * as commands from "../../src/commands";
import { activate } from "../../src/extension";
import { Talk } from "../../src/ui";
import { registered, reset, saves, window } from "./vscode";

vi.mock("../../src/commands", () => ({ signIn: vi.fn(), signOut: vi.fn(), pullSome: vi.fn(), pushSome: vi.fn(), compare: vi.fn(), report: vi.fn() }));
const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const context = () => ({ subscriptions: [], extension: { packageJSON: { version: "5.0.0" } }, secrets: { keys: async () => [], get: async () => undefined }, workspaceState: { get: () => undefined, update: async () => {} }, globalState: { get: () => undefined } }) as any;
beforeEach(() => {
  reset();
  registered.clear();
  activate(context());
});

it("does not start in a folder that is not trusted, or not on a disk", () => {
  expect(manifest.capabilities.untrustedWorkspaces.supported).toBe(false);
  expect(manifest.capabilities.virtualWorkspaces.supported).toBe(false);
  expect(manifest.activationEvents).toEqual([]);
});

it("has no setting that a folder could change", () => {
  expect(manifest.contributes.configuration).toBe(undefined);
});

it("registers every command of the manifest and no other one", () => {
  expect([...registered.keys()].sort()).toEqual(manifest.contributes.commands.map((c: { command: string }) => c.command).sort());
});

it("runs one command at a time, with a talk of its own, and looks again afterwards", async () => {
  const { treeDataProvider } = (window.createTreeView.mock.lastCall as any)[1];
  const looked = vi.fn();
  treeDataProvider.onDidChangeTreeData(looked);
  let end = () => {};
  vi.mocked(commands.pullSome).mockImplementation(() => new Promise((done) => { end = done; }));
  const first = registered.get("lynxprompt.pull")!("about");
  await registered.get("lynxprompt.push")!();
  expect(commands.pushSome).not.toHaveBeenCalled();
  expect(window.showInformationMessage).toHaveBeenCalledWith("LynxPrompt: Pull is still running.");
  expect(looked).not.toHaveBeenCalled();
  end();
  await first;
  expect(vi.mocked(commands.pullSome).mock.lastCall).toMatchObject([{ userAgent: "lynxprompt-vscode/5.0.0" }, "about"]);
  expect(vi.mocked(commands.pullSome).mock.lastCall![0].ui).toBeInstanceOf(Talk);
  expect(looked).toHaveBeenCalledOnce();
  saves.at(-1)!();
  registered.get("lynxprompt.refresh")!();
  expect(looked).toHaveBeenCalledTimes(3);
});

it("reports a failure and is ready for the next command", async () => {
  const error = new Error("x");
  vi.mocked(commands.pushSome).mockRejectedValueOnce(error).mockResolvedValueOnce();
  await registered.get("lynxprompt.push")!();
  expect(commands.report).toHaveBeenCalledWith(error);
  await registered.get("lynxprompt.push")!();
  expect(commands.pushSome).toHaveBeenCalledTimes(2);
});
