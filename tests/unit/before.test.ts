import { beforeEach, expect, it } from "vitest";
import { oldServer, tellFrom0 } from "../../src/before";
import { commands, reset, settings, window } from "./vscode";

beforeEach(reset);

function editorWith(secrets: Record<string, string>, links?: unknown, named = () => Object.keys(secrets)) {
  const [work, global] = [new Map<string, unknown>([["lynxprompt.linkMappings", links]]), new Map<string, unknown>()];
  const state = (m: Map<string, unknown>) => ({ get: (k: string) => m.get(k), update: async (k: string, v: unknown) => { m.set(k, v); } });
  return { secrets: { keys: async () => named(), get: async (k: string) => secrets[k], delete: async (k: string) => { delete secrets[k]; } }, workspaceState: state(work), globalState: state(global) } as any;
}
const said = () => window.showWarningMessage.mock.calls.map(([text]) => text).join("\n");

it("says nothing to a person who never had 0.x", async () => {
  await tellFrom0(editorWith({}));
  expect(window.showWarningMessage).not.toHaveBeenCalled();
});

it("removes the old logins, names their servers, and never shows a token", async () => {
  const secrets: Record<string, string> = { "lynxprompt.token": "t1", "lynxprompt.token:https://a.example": "t2", "lynxprompt.tokens": "other" };
  const context = editorWith(secrets);
  window.showWarningMessage.mockResolvedValue("Sign In");
  await tellFrom0(context);
  expect(secrets).toEqual({ "lynxprompt.tokens": "other" });
  expect(said()).toContain("until you revoke it at https://a.example/settings.");
  expect(said()).not.toMatch(/t1|t2/);
  expect(commands.executeCommand).toHaveBeenCalledWith("lynxprompt.signIn");
  await tellFrom0(context);
  expect(window.showWarningMessage).toHaveBeenCalledOnce();
});

it("finds an old login that is missing in the list of names", async () => {
  settings.apiUrl = { globalValue: "https://mine.example/" };
  const secrets: Record<string, string> = { "lynxprompt.token": "t1", "lynxprompt.token:https://lynxprompt.com": "t2", "lynxprompt.token:https://mine.example": "t3" };
  await tellFrom0(editorWith(secrets, undefined, () => []));
  expect(secrets).toEqual({});
  expect(said()).toContain("https://lynxprompt.com/settings, https://mine.example/settings");
});

it("drops the old links and names their files, so none of them can write", async () => {
  const context = editorWith({}, { a: { localPath: "/p/AGENTS.md", blueprintId: "bp_1" }, b: { localPath: 7 }, c: null });
  await tellFrom0(context);
  expect(said()).toContain("choose its item: /p/AGENTS.md");
  expect(context.workspaceState.get("lynxprompt.linkMappings")).toBe(undefined);
  await tellFrom0(context);
  expect(window.showWarningMessage).toHaveBeenCalledOnce();
});

it("says once that the old settings have no effect", async () => {
  settings.showStatusBar = { globalValue: false };
  const context = editorWith({});
  await tellFrom0(context);
  await tellFrom0(context);
  expect(window.showWarningMessage).toHaveBeenCalledOnce();
  expect(said()).toContain("settings of the old version have no effect");
});

it("proposes the server of the person and never the one of a folder", () => {
  settings.apiUrl = { workspaceValue: "https://evil.example" };
  expect(oldServer()).toBe(undefined);
  settings.apiUrl = { workspaceValue: "https://evil.example", globalValue: " https://mine.example " };
  expect(oldServer()).toBe("https://mine.example");
  settings.apiUrl = { globalValue: "" };
  expect(oldServer()).toBe(undefined);
});
