import { beforeEach, expect, it, vi } from "vitest";
import { oldServer, tellFrom0 } from "../../src/before";
import { commands, lines, reset, settings, window } from "./vscode";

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

it("gives the notice before it removes anything, so a step that fails repeats it and loses nothing", async () => {
  const secrets: Record<string, string> = { "lynxprompt.token:https://a.example": "t1", "lynxprompt.token:https://b.example": "t2", "lynxprompt.token:https://c.example": "t3" };
  settings.showStatusBar = { globalValue: false };
  const context = editorWith(secrets, { a: { localPath: "/p/AGENTS.md" } });
  const remove = context.secrets.delete;
  context.secrets.delete = async (key: string) => {
    expect(window.showWarningMessage).toHaveBeenCalled();
    if (key.includes("b.example")) throw new Error("locked");
    return remove(key);
  };
  await expect(tellFrom0(context)).rejects.toThrow("locked");
  for (const server of ["a", "b", "c"]) expect(said()).toContain(`https://${server}.example/settings`);
  // The one that failed did not stop the others
  expect(Object.keys(secrets)).toEqual(["lynxprompt.token:https://b.example"]);
  expect(context.workspaceState.get("lynxprompt.linkMappings")).toBe(undefined);
  window.showWarningMessage.mockClear();
  context.secrets.delete = remove;
  await tellFrom0(context);
  expect(said()).toContain("until you revoke it at https://b.example/settings.");
  expect(said()).not.toContain("have no effect");
  expect(secrets).toEqual({});
});

it.each(["workspaceState", "globalState"])("says it again when %s could not be changed", async (state) => {
  settings.showStatusBar = { globalValue: false };
  const context = editorWith({}, { a: { localPath: "/p/AGENTS.md" } });
  const { update } = context[state];
  context[state].update = async () => { throw new Error("full"); };
  await expect(tellFrom0(context)).rejects.toThrow("full");
  const text = state === "workspaceState" ? "/p/AGENTS.md" : "have no effect";
  expect(said()).toContain(text);
  window.showWarningMessage.mockClear();
  context[state].update = update;
  await tellFrom0(context);
  expect(said()).toContain(text);
});

it("removes the old logins also when nobody closes the notice, and signs in when a step failed", async () => {
  const secrets: Record<string, string> = { "lynxprompt.token": "t1" };
  let click = (_: string) => {};
  window.showWarningMessage.mockImplementation(() => new Promise((done) => { click = done; }));
  const context = editorWith(secrets, {});
  context.workspaceState.update = async () => { throw new Error("full"); };
  const told = tellFrom0(context);
  told.catch(() => {});
  await vi.waitFor(() => expect(secrets).toEqual({}));
  click("Sign In");
  await expect(told).rejects.toThrow("full");
  await vi.waitFor(() => expect(commands.executeCommand).toHaveBeenCalledWith("lynxprompt.signIn"));
});

it("drops the old links and names their files, so none of them can write", async () => {
  const context = editorWith({}, { a: { localPath: "/p/AGENTS.md", blueprintId: "bp_1", server: "https://a.example" }, b: { localPath: 7 }, c: null, d: { localPath: "/p/CLAUDE.md", blueprintId: "bp_2" }, e: { localPath: "/p/x.md" } });
  await tellFrom0(context);
  // Before the notice, so its Details show them
  expect(lines.slice(0, 2)).toEqual(["/p/AGENTS.md was linked to the item bp_1 at https://a.example.", "/p/CLAUDE.md was linked to the item bp_2."]);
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
