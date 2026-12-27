import { line, Problem, visible } from "lynxprompt/client";
import { beforeEach, expect, it } from "vitest";
import { agrees, documentOf, documentProvider, nobody, notify, onClosed, plain, problemOf, reasons, say, Talk } from "../../src/ui";
import { channel, lines, reset, TabInputText, TabInputTextDiff, Uri, window } from "./vscode";

beforeEach(reset);

it("shows names as text: no link, no icon and no hidden character", () => {
  // The pattern with which VS Code makes a link of a notification
  const link = /\[([^\]]+)\]\(((?:https?:\/\/|command:|file:)[^)\s]+)(?: (["'])(.+?)(\3))?\)/i;
  for (const name of ["[a](command:b)", "[a](https://x.example)", "[a]\u200b(command:b)", "[[a]](command:b)", "[a](file:///x \"t\")"]) expect(plain(visible(name))).not.toMatch(link);
  expect(plain(line`${"$(trash) $$(x)"}`)).toBe("$ (trash) $$ (x)");
  expect(plain(line`${"a\u202eb"}`)).toBe("a\\u{202e}b");
});

it("takes only a click on yes for a yes", async () => {
  expect(await agrees(line`Go?`, [line`one`, line`two`])).toBe(false);
  expect(window.showWarningMessage).toHaveBeenLastCalledWith("Go?", { modal: true, detail: "one\ntwo" }, "Yes");
  window.showWarningMessage.mockResolvedValue("Yes");
  expect(await agrees(line`Go?`, [])).toBe(true);
  expect(window.showQuickPick).not.toHaveBeenCalled();
});

it.each([["many lines", Array.from({ length: 16 }, (_, i) => line`file-${i}`)], ["long lines", [line`${"x".repeat(1600)}`]]])("shows %s in an editor that scrolls", async (_, about) => {
  const other = { label: "", input: new TabInputText(documentOf("other", "1", "") as any) };
  let mine: any;
  window.showTextDocument.mockImplementation(async (uri: any) => { mine = { label: "", input: new TabInputText(uri) }; window.tabGroups.all = [{ tabs: [other, mine] }]; });
  expect(await agrees(line`Go?`, about)).toBe(false);
  expect(documentProvider.provideTextDocumentContent(mine.input.uri, null as any)).toContain(about.at(-1));
  expect(window.showWarningMessage).not.toHaveBeenCalled();
  expect(window.tabGroups.close).toHaveBeenCalledWith([mine]);
  window.showQuickPick.mockResolvedValue("Yes");
  expect(await agrees(line`Go?`, about)).toBe(true);
});

it("never shows an empty text for one that it no longer has", () => {
  expect(() => documentProvider.provideTextDocumentContent(documentOf("a", "k", "x").toString().replace("k", "z") as any, null as any)).toThrow("Run the command again");
});

it("forgets a document that is closed, but not one that an open tab can load again", () => {
  const has = (uri: any) => { try { return documentProvider.provideTextDocumentContent(uri, null as any) === "text"; } catch { return false; } };
  const [one, left, right, many] = ["one", "left", "right", "many"].map((key) => documentOf("a.md", key, "text") as any);
  const tab = (input: unknown, label = "a.md") => ({ label, input });
  window.tabGroups.all = [{ tabs: [tab(new TabInputText(Uri.file("/p/a.md"))), tab(new TabInputTextDiff(left, right)), tab(undefined, "Settings")] }];
  for (const uri of [one, left, right]) onClosed(uri);
  expect([one, left, right, many].map(has)).toEqual([false, true, true, true]);
  // Nobody can say what a window of many diffs shows
  window.tabGroups.all = [{ tabs: [tab(undefined, "LynxPrompt: server ↔ here (2 files)")] }];
  onClosed(many);
  expect(has(many)).toBe(true);
  // What was kept goes with a later close, but not when it is in use again
  documentOf("a.md", "right", "text");
  window.tabGroups.all = [];
  onClosed(Uri.file("/p/a.md") as any);
  expect(has(many)).toBe(true);
  onClosed(one);
  expect([one, left, right, many].map(has)).toEqual([false, false, true, false]);
});

it("puts what was told above the next question, once", async () => {
  const talk = new Talk();
  talk.tell(line`left out`);
  await talk.ask(line`Go?`, [line`file`]);
  expect(window.showWarningMessage.mock.lastCall![1].detail).toBe("left out\nfile");
  await talk.ask(line`Go?`, [line`file`]);
  expect(window.showWarningMessage.mock.lastCall![1].detail).toBe("file");
  talk.tell(line`later`);
  say({ ui: talk } as any, line`Done.`);
  expect(window.showInformationMessage).toHaveBeenLastCalledWith("Done.\nlater", "Details");
  expect(lines).toEqual(["left out", "later", "Done.\nlater"]);
});

it("keeps a list of files out of a notification, which has one line for everything", () => {
  const talk = new Talk();
  [line`tidy, to Personal:`, line`  SKILL.md  8 bytes`].forEach((one) => talk.tell(one));
  say({ ui: talk } as any, line`Saved.`);
  expect(window.showInformationMessage).toHaveBeenLastCalledWith("Saved.\ntidy, to Personal.", "Details");
  expect(lines).toContain("  SKILL.md  8 bytes");
});

it("leaves the commands of lynxp to the log", async () => {
  const why = "tidy: changed here and on the server. Here: a b.md. Compare with `lynxp diff t`. Then `lynxp pull t --keep` keeps yours.\nNothing was changed." as any;
  expect(reasons(why)).toBe("tidy: changed here and on the server. Here: a b.md.\nNothing was changed.");
  await notify("Error", why);
  expect(window.showErrorMessage.mock.lastCall![0]).not.toContain("lynxp ");
  expect(lines).toEqual([why]);
  // Something is better than nothing
  expect(reasons(line`Run ${"`lynxp login`"}.`)).toBe("Run `lynxp login`.");
});

/** Texts of the client, with commands as it writes them. */
const RESET = "To go on without the values, run `lynxp pull i1 --to t --replace`. It writes the files of the server over every copy. When the server no longer has a file that is here, it asks before it deletes that file, and `--yes` agrees to it.";
const SEND = "To send such a file on purpose, copy it to another place and push it from there.";
it.each([
  ["values, at a pull", `tidy was written at t with values of your own. The skill is called neat now, so it needs another folder. To fill them in again, run \`lynxp pull i1 --to t --vars 'NAME=<value>'\`. ${RESET}`,
    "tidy was written at t with values of your own. The skill is called neat now, so it needs another folder."],
  ["values, at a push", `t may hold values that were filled in, so nothing from there is sent. ${RESET} ${SEND}`, `t may hold values that were filled in, so nothing from there is sent. ${SEND}`],
  ["values of another project", `t may hold values that were filled in, so nothing from there is sent. /q/.lynxprompt/items.json names them. In /q: ${RESET} ${SEND}`,
    `t may hold values that were filled in, so nothing from there is sent. /q/.lynxprompt/items.json names them. ${SEND}`],
  ["values of version 4", `t may hold values that were filled in, so nothing from there is sent. Version 4 filled some into t. Take them out there, and remove its entry from .lynxprompt/blueprints.yml. ${SEND}`, null],
  ["a changed file that the new version no longer has", "tidy: changed here and on the server. Here: a.md. Compare with `lynxp diff t`. The new version no longer has a.md, and a changed file is never deleted. Delete it yourself, or keep your files for the next push with `lynxp pull t --keep`.",
    "tidy: changed here and on the server. Here: a.md. The new version no longer has a.md, and a changed file is never deleted. Delete it yourself, or keep your files for the next push."],
  ["files that are all gone", "t: every file is gone. That is not taken as a deletion. Get them back with `lynxp pull i1 --to t`, or remove the entry i1 from .lynxprompt/items.json.",
    "t: every file is gone. That is not taken as a deletion. Get them back, or remove the entry i1 from .lynxprompt/items.json."],
  ["a link of version 4", "a.md: linked in version 4, and it differs from the server. Compare with `lynxp diff a.md`. Then take the server's files with `lynxp pull a.md --replace`, or keep yours with `lynxp pull a.md --keep`.", "a.md: linked in version 4, and it differs from the server."],
  ["an older version", "tidy: the server has version 1, and this folder has version 2. The server went back, or somebody changed the tracking file. Compare with `lynxp diff t`. Then `lynxp pull t --keep` links your files to version 1 for the next push, and `lynxp pull i1 --to t --replace` takes the server's files.",
    "tidy: the server has version 1, and this folder has version 2. The server went back, or somebody changed the tracking file."],
  ["a new name", "The skill tidy is called neat now, so t is no place for it any more. Nothing was changed. To link it at its new place, run `lynxp pull i1 --to neat --yes`. The files that are here stay.",
    "The skill tidy is called neat now, so t is no place for it any more. Nothing was changed. The files that are here stay."],
  ["a name with a point", "x: changed here and on the server. Compare with `lynxp diff 'Dr. No: Notes.md'`. Nothing was changed.", "x: changed here and on the server. Nothing was changed."],
])("leaves whole sentences about %s", (_, why, left) => {
  expect(reasons(why as any)).toBe(left ?? why);
});

it("agrees to nothing when nobody asked for the work", async () => {
  expect(await nobody.ask(line`Go?`, [])).toBe(null);
});

it("opens the log for Details, and tells a click on the other button", async () => {
  window.showErrorMessage.mockResolvedValue("Details");
  expect(await notify("Error", line`Bad.`, "Sign In")).toBe(false);
  expect(channel.show).toHaveBeenCalledOnce();
  window.showErrorMessage.mockResolvedValue("Sign In");
  expect(await notify("Error", line`Bad.`, "Sign In")).toBe(true);
});

it("makes a problem of every error", () => {
  const problem = new Problem("x", line`y`);
  expect(problemOf(problem)).toBe(problem);
  expect(problemOf(new Error("[a](command:b)\u0007")).line).toContain("\\u{7}");
  expect(problemOf("text").code).toBe("internal");
});
