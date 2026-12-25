import { line, Problem, projectFolder, status } from "lynxprompt/client";
import { beforeEach, expect, it, vi } from "vitest";
import { Items, Row } from "../../src/view";
import { commands, reset, Uri, workspace } from "./vscode";

vi.mock("lynxprompt/client", async (real) => ({ ...(await real<object>()), status: vi.fn(), projectFolder: vi.fn((path: string) => path) }));
const item = (more: object = {}) => ({ id: "i1", name: "tidy", kind: "skill", version: 2, currentVersion: 2, targets: [".agents/skills/tidy"], local: "unchanged", server: "same", files: [], notes: [], clean: true, ...more });
const answer = (items: object[], more: object = {}) => vi.mocked(status).mockResolvedValue({ server: "https://lynxprompt.com", signedIn: true, items, old: [], clean: true, ...more } as any);
const folder = (name: string) => ({ name, uri: Uri.file(`/${name}`) });
async function rows(): Promise<any[]> { return items.getChildren(); }
let items: Items;
beforeEach(() => {
  reset();
  items = new Items("test/1");
  items.view = {} as any;
  workspace.workspaceFolders = [folder("p")];
});

it.each([
  [{}, "version 2", "check"],
  [{ local: "changed", clean: false }, "changed here", "edit"],
  [{ local: "missing", clean: false }, "gone here", "edit"],
  [{ local: "copies differ", clean: false }, "the copies differ", "edit"],
  [{ server: "newer", currentVersion: 5, clean: false }, "version 5 on the server", "cloud-download"],
  [{ server: "older", currentVersion: 1, clean: false }, "only version 1 on the server", "cloud-download"],
  [{ server: "gone", name: null, clean: false }, "not shown by the server", "question"],
])("shows how an item stands: %j", async (more, description, icon) => {
  answer([item(more)]);
  const [row] = await rows();
  expect(row).toMatchObject({ description, iconPath: { id: icon }, contextValue: icon === "question" ? "gone" : "linked", label: icon === "question" ? ".agents/skills/tidy" : "tidy" });
});

it("asks nothing and shows names as text", async () => {
  answer([item({ name: "[a](command:b)", files: [{ path: "x\u202ey", state: "new" }], notes: [line`Moved.`] })], { signedIn: false, old: [{ file: "CLAUDE.md", outcome: "pull", note: line`Newer.` }] });
  const [one, old] = await rows();
  expect(one.label).toBe("[a] (command:b)");
  expect(one.tooltip).toBe("skill\n.agents/skills/tidy\nx\\u{202e}y (new)\nMoved.");
  expect(old).toMatchObject({ label: "CLAUDE.md", item: null, place: "CLAUDE.md", tooltip: "Newer." });
  expect(old).toBeInstanceOf(Row);
  expect(items.view!.title).toBe("lynxprompt.com, not signed in");
  expect(commands.executeCommand).toHaveBeenCalledWith("setContext", "lynxprompt.signedIn", false);
  expect(await vi.mocked(status).mock.lastCall![0].ui.ask(line`Go?`, [])).toBe(null);
});

it("says why it shows nothing, and forgets that at the next look", async () => {
  vi.mocked(status).mockRejectedValue(new Problem("network", line`Not reached.`));
  expect(await rows()).toEqual([]);
  expect(items.view!.message).toBe("Not reached.");
  answer([]);
  await rows();
  expect(items.view!.message).toBe(undefined);
});

it("has a line per folder when there are more, and leaves out what is not on a disk", async () => {
  workspace.workspaceFolders = [folder("a"), folder("b"), { name: "web", uri: new Uri("vscode-vfs", "/web") }];
  answer([item()]);
  const parents = await rows();
  expect(parents.map((p) => p.label)).toEqual(["a", "b"]);
  expect(await items.getChildren(parents[1])).toMatchObject([{ folder: "/b" }]);
  expect(vi.mocked(projectFolder)).toHaveBeenLastCalledWith("/b");
  workspace.workspaceFolders = undefined;
  expect(await rows()).toEqual([]);
  expect(items.getTreeItem(parents[0])).toBe(parents[0]);
});
