import { line, Problem, visible } from "lynxprompt/client";
import { beforeEach, expect, it } from "vitest";
import { agrees, documentOf, documentProvider, nobody, notify, plain, problemOf, reasons, say, Talk } from "../../src/ui";
import { channel, lines, reset, TabInputText, window, workspace } from "./vscode";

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
  const other = { input: new TabInputText(documentOf("other", "1", "") as any) };
  let mine: any;
  window.showTextDocument.mockImplementation(async (uri: any) => { mine = { input: new TabInputText(uri) }; window.tabGroups.all = [{ tabs: [other, mine] }]; });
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

it("agrees to nothing when nobody asked for the work", async () => {
  expect(await nobody.ask(line`Go?`, [])).toBe(null);
  expect(workspace.textDocuments).toEqual([]);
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
