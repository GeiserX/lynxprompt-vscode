import { check, diff, line, login, logout, openSession, Problem, projectFolder, pull, push, PushStopped, status } from "lynxprompt/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { compare, pullSome, pushSome, report, signIn, signOut } from "../../src/commands";
import { Row } from "../../src/view";
import { cancel, commands, env, reset, settings, Uri, window, workspace } from "./vscode";

// What the extension makes of a click: which call of the client, with which
// options. The client itself is tested where it lives, and in tests/editor.

vi.mock("lynxprompt/client", async (real) => ({
  ...(await real<object>()), projectFolder: vi.fn(), check: vi.fn(), diff: vi.fn(), login: vi.fn(), logout: vi.fn(), openSession: vi.fn(), pull: vi.fn(), push: vi.fn(), status: vi.fn(),
}));
const at = "https://a.example";
const api = { items: vi.fn(), collections: vi.fn(), version: vi.fn(), connection: { close: vi.fn() } };
const saved = { server: at as string | null };
const context = { ui: { ask: vi.fn(), tell: vi.fn() }, settings: { logins: () => saved }, userAgent: "test/1" } as any;
const pulled = (more: object = {}) => [{ id: "i1", name: "tidy", kind: "skill", version: 2, targets: ["t"], result: "updated", written: [], removed: [], ...more }] as any;
/** The commands that the client names for a link, when both sides changed. */
const BOTH = " Then `lynxp pull i1 --replace` takes the server's files, and `lynxp pull t --keep` keeps yours.";
const problem = (code: string, more = ["conflict", "old_link", "filled", "copies_differ"].includes(code) ? BOTH : "") => new Problem(code, line`Why ${code}.${more}`);
const BUTTONS = "Use the buttons of the item in the LynxPrompt view.";
const WITHOUT_VALUES = "Take the Server's Files goes on without your values. It writes the files of the server over every copy, and asks first with the name of each file that it replaces or deletes.";
/** What a person picks, by the start of its label, in this order. */
const picks = (...labels: string[]) => { for (const label of labels) window.showQuickPick.mockImplementationOnce(async (given: any) => (await given).find((p: any) => (p.label ?? p).startsWith(label))); };
const types = (...texts: (string | undefined)[]) => { for (const text of texts) window.showInputBox.mockResolvedValueOnce(text); };
const clicks = (...buttons: (string | undefined)[]) => { for (const button of buttons) window.showWarningMessage.mockResolvedValueOnce(button); };
const text = () => [window.showInformationMessage, window.showWarningMessage, window.showErrorMessage].flatMap((w) => w.mock.calls.map(([t, o]) => `${t} ${o?.detail ?? ""}`)).join("\n");
const row = (more: object | null = {}) => new Row("/p", line`tidy`, more && ({ id: "i1", targets: ["t"], local: "unchanged", ...more } as any), "t");
/** What is linked by now, for a row that is about these places. */
const links = (...targets: string[]) => vi.mocked(status).mockResolvedValue({ items: targets.length ? [{ id: "i1", targets }] : [], old: [] } as any);
const file = (path = "/p/AGENTS.md") => Uri.file(path) as any;

beforeEach(() => {
  reset();
  for (const one of [check, diff, login, logout, openSession, pull, push, status, api.items, api.collections, api.version]) vi.mocked(one as any).mockReset();
  vi.mocked(projectFolder).mockReset().mockImplementation((path) => path);
  vi.mocked(openSession).mockResolvedValue({ origin: at, token: "x", from: "settings", api } as any);
  vi.mocked(status).mockResolvedValue({ items: [{ id: "i1", targets: ["t", "t2"] }], old: [{ file: "old.md" }] } as any);
  api.items.mockResolvedValue([]);
  api.collections.mockResolvedValue([]);
  saved.server = at;
  workspace.workspaceFolders = [{ name: "p", uri: Uri.file("/p") }];
});

describe("sign in", () => {
  const done = { server: at, role: "write", collectionId: null, expiresAt: "2027-01-05T00:00:00Z" };

  it("proposes the last server, then the one of 0.x, then the usual one", async () => {
    settings.apiUrl = { globalValue: "https://old.example" };
    for (const [last, box] of [[at, at], [null, "https://old.example"]] as const) {
      saved.server = last;
      await signIn(context);
      expect(window.showInputBox.mock.lastCall![0].value).toBe(box);
    }
    delete settings.apiUrl;
    await signIn(context);
    expect(window.showInputBox.mock.lastCall![0].value).toBe(at);
    expect(login).not.toHaveBeenCalled();
  });

  it("shows the code, copies it only when asked, and opens the page", async () => {
    vi.mocked(login).mockImplementation(async (_, options) => {
      options!.show!(`${at}/signin?cli=1`, "ABCD-EFGH");
      await vi.waitFor(() => expect(env.openExternal).toHaveBeenCalled());
      return done;
    });
    types(` ${at} `, at);
    window.showInformationMessage.mockResolvedValueOnce("Open Page");
    await signIn(context);
    expect(vi.mocked(login).mock.lastCall![1]).toMatchObject({ server: at });
    expect(env.clipboard.writeText).not.toHaveBeenCalled();
    expect(text()).toContain("Your code is ABCD-EFGH");
    expect(text()).toContain(`Signed in at ${at}. This machine may read and write all collections until 2027-01-05.`);
    env.openExternal.mockClear();
    window.showInformationMessage.mockResolvedValueOnce("Copy Code and Open Page");
    await signIn(context);
    expect(env.clipboard.writeText).toHaveBeenCalledWith("ABCD-EFGH");
  });

  it("goes on when VS Code did not open the page, because the person may have copied its address there", async () => {
    vi.mocked(login).mockImplementation(async (_, options) => {
      options!.show!("page", "code");
      await vi.waitFor(() => expect(env.openExternal).toHaveBeenCalled());
      await new Promise((done) => setTimeout(done));
      expect(options!.signal!.aborted).toBe(false);
      return done;
    });
    env.openExternal.mockResolvedValueOnce(false);
    types(at);
    window.showInformationMessage.mockResolvedValueOnce("Open Page");
    await signIn(context);
    expect(text()).toContain("Signed in");
  });

  it("says what a login may do that the person made smaller in the browser", async () => {
    vi.mocked(login).mockResolvedValue({ ...done, role: "read", collectionId: "c1" });
    types(at);
    await signIn(context);
    expect(text()).toContain("This machine may read one collection until 2027-01-05.");
  });

  it.each(["the dialog", "the progress"])("stops when the person cancels %s, and says what the client says about it", async (where) => {
    vi.mocked(login).mockImplementation((_, options) => new Promise((_done, fail) => {
      options!.signal!.addEventListener("abort", () => fail(problem("stopped")));
      if (where === "the dialog") options!.show!("page", "code");
      else cancel.now!();
    }));
    types(at);
    await signIn(context);
    expect(env.openExternal).not.toHaveBeenCalled();
    expect(text()).not.toContain("Signed in");
    expect(window.showWarningMessage.mock.lastCall![0]).toBe("Why stopped.");
  });

  it("does not hide another failure", async () => {
    vi.mocked(login).mockRejectedValue(problem("network"));
    types(at);
    await expect(signIn(context)).rejects.toThrow("Why network.");
  });
});

describe("sign out", () => {
  it("names the server, and ends the login of that one", async () => {
    await signOut(context);
    expect(window.showWarningMessage.mock.lastCall![0]).toBe(`Sign out of ${at}?`);
    expect(logout).not.toHaveBeenCalled();
    vi.mocked(logout).mockResolvedValue({ server: at, revoked: true });
    clicks("Sign Out");
    await signOut(context);
    expect(logout).toHaveBeenCalledWith(context, { server: at });
    expect(text()).toContain("The login no longer works.");
  });

  it("forgets a login that the server did not end only after a second yes, and says so", async () => {
    vi.mocked(logout).mockRejectedValue(problem("network"));
    clicks("Sign Out", undefined);
    await signOut(context);
    expect(logout).toHaveBeenCalledOnce();
    vi.mocked(logout).mockRejectedValueOnce(problem("network")).mockResolvedValueOnce({ server: at, revoked: false });
    clicks("Sign Out", "Forget It on This Machine");
    await signOut(context);
    expect(logout).toHaveBeenLastCalledWith(context, { server: at, local: true });
    expect(text()).toContain(`the server did not confirm that it ended. It may still work. Revoke it at ${at}/settings.`);
    expect(text()).not.toContain("no longer works");
  });

  it("stops when this machine has no login, or is set up for another server meanwhile", async () => {
    vi.mocked(logout).mockRejectedValue(problem("other_server"));
    clicks("Sign Out");
    await expect(signOut(context)).rejects.toThrow("Why other_server.");
    vi.mocked(openSession).mockResolvedValue({ origin: at, token: null, api } as any);
    await signOut(context);
    expect(text()).toContain(`no login for ${at}`);
  });
});

describe("where a command works", () => {
  it("needs a folder, and asks which one", async () => {
    workspace.workspaceFolders = [];
    await expect(compare(context, undefined)).rejects.toThrow("Open a folder first");
    workspace.workspaceFolders = [{ name: "a", uri: Uri.file("/a") }, { name: "b", uri: Uri.file("/b") }];
    await compare(context, undefined);
    expect(diff).not.toHaveBeenCalled();
    window.showWorkspaceFolderPick.mockResolvedValue(workspace.workspaceFolders[1]);
    vi.mocked(diff).mockResolvedValue([]);
    await compare(context, undefined);
    expect(diff).toHaveBeenCalledWith(context, { cwd: "/b" });
  });

  it("takes nothing but a line of the view or a file from another caller", async () => {
    vi.mocked(diff).mockResolvedValue([]);
    await compare(context, { folder: "/etc", place: "x" });
    expect(diff).toHaveBeenCalledWith(context, { cwd: "/p" });
  });

  it("has open files saved first, and only those at a place that an agent reads", async () => {
    const document = (path: string, ok = true) => ({ isDirty: true, uri: Uri.file(path), save: vi.fn(async () => ok) });
    const [mine, code, bad] = [document("/p/AGENTS.md"), document("/p/main.ts"), document("/p/.claude/skills/a/x.md", false)];
    vi.mocked(check).mockReturnValue([{ target: "AGENTS.md" }, { target: ".claude/skills/a" }] as any);
    vi.mocked(pull).mockResolvedValue(pulled());
    workspace.textDocuments = [code];
    await pullSome(context, row());
    expect(window.showWarningMessage).not.toHaveBeenCalled();
    workspace.textDocuments = [mine, code];
    await pullSome(context, row());
    expect(pull).toHaveBeenCalledOnce();
    clicks("Save");
    await pullSome(context, row());
    expect(pull).toHaveBeenCalledTimes(2);
    expect([mine.save, code.save].map((s) => s.mock.calls.length)).toEqual([1, 0]);
    workspace.textDocuments = [bad];
    clicks("Save");
    await expect(pushSome(context, row())).rejects.toThrow("could not be saved");
    // The links themselves: a pull or push writes that file
    for (const run of [pullSome, pushSome]) {
      vi.mocked(run === pullSome ? pull : push).mockClear();
      const links = document("/p/.lynxprompt/items.json");
      workspace.textDocuments = [links];
      await run(context, row());
      expect(window.showWarningMessage.mock.lastCall![1].detail).toContain("  .lynxprompt/items.json");
      expect(run === pullSome ? pull : push).not.toHaveBeenCalled();
    }
    // Too large to look through: every open file counts
    vi.mocked(check).mockImplementation(() => { throw problem("limit_exceeded"); });
    workspace.textDocuments = [code];
    await pullSome(context, row());
    expect(text()).toContain("main.ts");
  });
});

describe("pull", () => {
  it("offers the library, whole collections and an address", async () => {
    api.items.mockResolvedValue([{ id: "i1", name: "$(x) tidy", kind: "skill", collectionId: "c1", description: null }, { id: "i2", name: "b", kind: "mcp", collectionId: "c9", description: "B" }]);
    api.collections.mockResolvedValue([{ id: "c1", name: "Work" }]);
    vi.mocked(pull).mockResolvedValue([...pulled(), ...pulled({ result: "installed" }), ...pulled({ result: "unchanged" }), ...pulled({ result: "unchanged" })]);
    picks("Everything", "$ (x) tidy", "Work", "An address", "An address");
    types(" https://a.example/c/1/2 ", "");
    for (let i = 0; i < 5; i++) await pullSome(context, undefined);
    expect(vi.mocked(pull).mock.calls.map(([, o]) => o)).toEqual([{ cwd: "/p" }, { cwd: "/p", what: ["i1"] }, { cwd: "/p", what: ["c1"] }, { cwd: "/p", what: ["https://a.example/c/1/2"] }]);
    expect(text()).toContain("Installed tidy (version 2). Updated tidy (version 2). 2 items are up to date.");
    expect(api.connection.close).toHaveBeenCalled();
  });

  it("offers a login when there is none", async () => {
    vi.mocked(openSession).mockResolvedValue({ origin: at, token: null, api } as any);
    picks("Sign in");
    await pullSome(context, undefined);
    expect(window.showInputBox.mock.lastCall![0].title).toBe("Sign in to LynxPrompt");
    expect(api.items).not.toHaveBeenCalled();
  });

  it.each([["Take the Server's Files", { replace: "ask" }], ["Keep Mine", { keep: true }]])("goes on with %s, and never takes files without a question", async (button, more) => {
    vi.mocked(pull).mockRejectedValueOnce(problem("conflict")).mockResolvedValueOnce(pulled({ result: "gone" }));
    clicks(button);
    await pullSome(context, row());
    expect(vi.mocked(pull).mock.calls.map(([, o]) => o)).toEqual([{ cwd: "/p", what: ["t"] }, { cwd: "/p", what: ["t"], ...more }]);
    expect(text()).toContain("Take the Server's Files writes the server's files over yours. If you changed some of them, or if it has to delete some, it asks first and names them.");
    expect(text()).toContain("Keep Mine leaves every file that you changed, added or deleted as it is, and takes the others from the server, unless its version is older. The next push saves yours on top of them.");
    expect(text()).toContain("Nothing was changed.");
  });

  it("says what was kept, and names what came from the server and what went", async () => {
    vi.mocked(pull).mockResolvedValue(pulled({ result: "kept" }));
    await pullSome(context, row());
    expect(window.showInformationMessage.mock.lastCall![0]).toBe("Kept your changes to tidy (version 2). The next push saves them.");
    vi.mocked(pull).mockResolvedValue([...pulled(), ...pulled({ result: "kept", written: ["t/a.md", "t/b.md"], removed: ["t/c.md"] })]);
    await pullSome(context, row());
    expect(window.showInformationMessage.mock.lastCall![0]).toBe("Updated tidy (version 2). Kept your changes to tidy (version 2). The next push saves them. Files taken from the server: t/a.md, t/b.md. Deleted, because the server no longer has them: t/c.md.");
  });

  describe("offers only what can work", () => {
    const [see, take, keep] = ["Compare", "Take the Server's Files", "Keep Mine"];
    const TAKE = " To replace, run `lynxp pull i1 --replace`.";
    /** The buttons for a problem of an item at an address, or null when the message stays a notification. */
    const offered = async (what: string, why: Problem) => {
      vi.mocked(pull).mockReset().mockRejectedValueOnce(why).mockResolvedValue(pulled());
      window.showWarningMessage.mockClear();
      picks("An address");
      types(what);
      const isShown = await pullSome(context, undefined).then(() => true, () => false);
      return isShown ? window.showWarningMessage.mock.lastCall!.slice(2) : null;
    };
    const [linked, other] = ["https://a.example/c/1/i1", "https://a.example/c/1/i2"];

    it.each([
      ["a link", linked, problem("conflict"), [see, take, keep]],
      ["a new file of the server that is here already", linked, problem("conflict", TAKE), [see, take, keep]],
      ["something without a link", other, problem("conflict", TAKE), [take]],
      ["a changed file that the new version no longer has", linked, problem("conflict", " Keep your files with `lynxp pull t --keep`."), [see, keep]],
      ["a link of version 4", "CLAUDE.md", problem("old_link"), [see, take, keep]],
      ["a changed file with an option in its name that the new version no longer has", linked, problem("conflict", " It no longer has `a` --replace.md. Keep your files with `lynxp pull 'a --replace b.md' --keep`."), [see, keep]],
      ["a collection or a read link", "https://a.example/share#lpr_x", problem("conflict"), [take, keep]],
      ["a file of version 4 in the way", "old.md", problem("conflict", TAKE), [see, take, keep]],
      ["filled-in values", linked, problem("filled"), [take]],
      ["a file in the way", linked, problem("conflict", " Move it away."), null],
      ["a conflict of version 4 that nobody resolved", "CLAUDE.md", problem("old_link", " Merge both files."), null],
    ])("for %s", async (_, what, why, buttons) => {
      expect(await offered(what, why)).toEqual(buttons);
    });

    it("for a line of the view", async () => {
      vi.mocked(pull).mockRejectedValueOnce(problem("conflict", TAKE));
      await pullSome(context, row());
      expect(window.showWarningMessage.mock.lastCall!.slice(2)).toEqual([see, take, keep]);
    });

    it("compares and keeps at the places of the link, and keeps the address when it cannot know them", async () => {
      vi.mocked(diff).mockResolvedValue([]);
      clicks(see, keep);
      await offered(linked, problem("conflict"));
      expect(diff).toHaveBeenCalledWith(context, { cwd: "/p", what: ["t", "t2"] });
      await offered(linked, problem("conflict"));
      expect(vi.mocked(pull).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["t"], keep: true });
      clicks(keep);
      await offered("https://a.example/c/1", problem("conflict"));
      expect(vi.mocked(pull).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["https://a.example/c/1"], keep: true });
    });

    it("and says why Keep Mine cannot be done for several items", async () => {
      const refused = () => vi.mocked(pull).mockRejectedValueOnce(problem("conflict")).mockRejectedValueOnce(problem("usage", " Move t2 away."));
      clicks(keep, keep);
      refused();
      await expect(pullSome(context, row())).rejects.toThrow("Why usage. Move t2 away.");
      refused();
      picks("An address");
      types("https://a.example/c/1");
      await expect(pullSome(context, undefined)).rejects.toThrow(`Keep Mine works only when every item is linked here, and one is not. Nothing was changed. ${BUTTONS}`);
    });

    it("also when nobody can say what is linked", async () => {
      vi.mocked(status).mockRejectedValue(problem("network"));
      expect(await offered(other, problem("conflict", TAKE))).toEqual([take]);
    });
  });

  it("goes on after Keep Mine when the skill has another name now, without a second refusal", async () => {
    vi.mocked(pull).mockRejectedValueOnce(problem("conflict")).mockRejectedValueOnce(problem("no_place", " To link it at its new place, run `lynxp pull i1 --to u --yes`. The files that are here stay."))
      .mockRejectedValueOnce(problem("conflict", " To replace, run `lynxp pull i1 --to u --replace`.")).mockResolvedValueOnce(pulled());
    clicks("Keep Mine", "Name the Place", "Take the Server's Files");
    types("u");
    await pullSome(context, row());
    const what = { cwd: "/p", what: ["t"] };
    // A new place has nothing to keep, so there the button would lead back to the same refusal
    expect(vi.mocked(pull).mock.calls.map(([, o]) => o)).toEqual([what, { ...what, keep: true }, { ...what, to: ["u"] }, { ...what, to: ["u"], replace: "ask" }]);
    expect(window.showWarningMessage.mock.calls[1][1].detail).toBe("Why no_place. The files that are here stay.");
    expect(window.showWarningMessage.mock.lastCall!.slice(2)).toEqual(["Take the Server's Files"]);
  });

  it("goes on after Keep Mine when values were filled in", async () => {
    vi.mocked(pull).mockRejectedValueOnce(problem("old_link")).mockRejectedValueOnce(problem("filled")).mockResolvedValueOnce(pulled());
    clicks("Keep Mine", "Take the Server's Files");
    await pullSome(context, row());
    expect(vi.mocked(pull).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["t"], replace: "ask" });
  });

  it.each(["pull", "push"])("gets files back that are all gone, with a button, after a %s", async (command) => {
    const gone = problem("missing", " Get them back with `lynxp pull i1 --to t`.");
    if (command === "push") vi.mocked(push).mockRejectedValue(gone);
    else vi.mocked(pull).mockRejectedValueOnce(problem("conflict")).mockRejectedValueOnce(gone);
    vi.mocked(pull).mockResolvedValue(pulled());
    const start = () => (command === "push" ? pushSome : pullSome)(context, row());
    if (command === "push") {
      await start();
      expect(pull).not.toHaveBeenCalled();
    } else clicks("Keep Mine");
    clicks("Get Them Back");
    await start();
    expect(vi.mocked(pull).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["i1"], replace: "ask" });
    expect(window.showWarningMessage.mock.lastCall!.slice(0, 2)).toEqual(["The files are gone", { modal: true, detail: "Why missing." }]);
    // A file without a link that is gone meanwhile
    vi.mocked(push).mockRejectedValue(problem("missing"));
    await expect(pushSome(context, row())).rejects.toThrow("Why missing.");
  });

  it("has no way on for a second conflict, for other problems and for everything at once", async () => {
    vi.mocked(pull).mockRejectedValue(problem("conflict"));
    clicks("Keep Mine");
    await expect(pullSome(context, row())).rejects.toThrow("Why conflict.");
    picks("Everything");
    await expect(pullSome(context, undefined)).rejects.toThrow("Why conflict.");
    vi.mocked(pull).mockRejectedValue(problem("filled"));
    await pullSome(context, row());
    expect(window.showWarningMessage.mock.lastCall!.slice(2)).toEqual(["Take the Server's Files"]);
    expect(window.showWarningMessage.mock.lastCall![1].detail).toBe(`Why filled.\n\n${WITHOUT_VALUES}`);
    vi.mocked(pull).mockRejectedValue(problem("network"));
    await expect(pullSome(context, row())).rejects.toThrow("Why network.");
  });

  it("asks for a place once", async () => {
    vi.mocked(pull).mockRejectedValue(problem("no_place"));
    await pullSome(context, row());
    expect(pull).toHaveBeenCalledOnce();
    clicks("Name the Place");
    types("a.md");
    await expect(pullSome(context, row())).rejects.toThrow("Why no_place.");
    expect(vi.mocked(pull).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["t"], to: ["a.md"] });
  });

  it("asks which copy is meant when they differ", async () => {
    vi.mocked(pull).mockResolvedValue(pulled());
    const differ = row({ local: "copies differ", targets: ["t", "$(u)"] });
    links("t", "$(u)");
    await pullSome(context, differ);
    await pushSome(context, differ);
    expect(pull).not.toHaveBeenCalled();
    picks("$ (u)");
    await pullSome(context, differ);
    expect(vi.mocked(pull).mock.lastCall![1].what).toEqual(["$(u)"]);
  });

  it("tells copies apart whose places look the same", async () => {
    vi.mocked(pull).mockResolvedValue(pulled());
    window.showQuickPick.mockImplementationOnce(async (given: any) => given[2]);
    links("t", "$ (u)", "$(u)");
    await pullSome(context, row({ local: "copies differ", targets: ["t", "$ (u)", "$(u)"] }));
    expect(window.showQuickPick.mock.lastCall![0]).toMatchObject([{ label: "t", description: undefined }, { label: "$ (u)", description: "place 2 in .lynxprompt/items.json" }, { label: "$ (u)", description: "place 3 in .lynxprompt/items.json" }]);
    expect(vi.mocked(pull).mock.lastCall![1].what).toEqual(["$(u)"]);
  });

  it("finds a link by its place first, also when the place holds the id of another item", async () => {
    vi.mocked(status).mockResolvedValue({ items: [{ id: "i1", targets: ["other"] }, { id: "i2", targets: ["skills/i1", "copy"] }], old: [] } as any);
    vi.mocked(pull).mockRejectedValueOnce(problem("missing")).mockResolvedValueOnce(pulled());
    clicks("Get Them Back");
    await pullSome(context, new Row("/p", line`tidy`, { id: "i2", targets: ["skills/i1", "copy"] } as any, "skills/i1"));
    expect(vi.mocked(pull).mock.lastCall![1].what).toEqual(["i2"]);
  });
});

describe("push", () => {
  const found = (target: string) => ({ target, kind: "instructions", problems: [], notes: [] }) as any;
  beforeEach(() => {
    vi.mocked(push).mockResolvedValue({ pushed: [], refused: [] });
    vi.mocked(status).mockResolvedValue({ items: [{ targets: ["AGENTS.md"] }, { id: "i1", targets: ["t"] }], old: [{ file: "a/SKILL.md" }] } as any);
    vi.mocked(check).mockReturnValue([found("AGENTS.md"), found("CLAUDE.md")]);
  });

  it("sends what is linked to its item, and asks where something new goes", async () => {
    api.collections.mockResolvedValue([{ id: "w", name: "Work", mine: true, public: false, personal: false }, { id: "p", name: "Personal", mine: true, public: false, personal: true }, { id: "o", name: "Open", mine: true, public: true }, { id: "x", name: "Not mine", mine: false, public: false }]);
    api.items.mockResolvedValue([{ id: "i1", name: "CLAUDE.md", mine: true, version: 3, description: null }, { id: "i2", name: "Not mine", mine: false }]);
    picks("Everything", "AGENTS.md", "CLAUDE.md", "New item in Work", "CLAUDE.md", "CLAUDE.md");
    for (let i = 0; i < 4; i++) await pushSome(context, undefined);
    expect(vi.mocked(push).mock.calls.map(([, o]) => o)).toEqual([{ cwd: "/p" }, { cwd: "/p", what: ["AGENTS.md"] }, { cwd: "/p", what: ["CLAUDE.md"], collection: "w" }, { cwd: "/p", what: ["CLAUDE.md"], item: "i1" }]);
    const offered = (await window.showQuickPick.mock.lastCall![0]).map((p: any) => p.label);
    expect(offered).toEqual(["New item in Personal", "New item in Work", "The next version of", "CLAUDE.md"]);
    // No option ever says yes for the person
    for (const [, options] of vi.mocked(push).mock.calls) expect(options).not.toHaveProperty("yes");
    expect(text()).toContain("Nothing to push.");
  });

  it("takes the place of a file from the client", async () => {
    vi.mocked(check).mockReturnValue([found("AGENTS.md")]);
    await pushSome(context, file("/p/AGENTS.md"));
    expect(check).toHaveBeenCalledWith({ cwd: "/p", what: ["/p/AGENTS.md"] });
    expect(vi.mocked(push).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["AGENTS.md"] });
    vi.mocked(openSession).mockResolvedValue({ origin: at, token: null, api } as any);
    vi.mocked(check).mockReturnValue([found("CLAUDE.md")]);
    vi.mocked(push).mockRejectedValue(problem("sign_in_required"));
    await expect(pushSome(context, file("/p/CLAUDE.md"))).rejects.toThrow("Why sign_in_required.");
  });

  it("tells what was saved and what was refused, also when it stopped", async () => {
    const done = [{ name: "tidy", version: 4, targets: ["t"], result: "saved" }, { name: "same", version: 1, targets: ["s"], result: "unchanged" }] as any;
    vi.mocked(push).mockResolvedValueOnce({ pushed: done, refused: [problem("conflict")] });
    await pushSome(context, row());
    expect(window.showWarningMessage.mock.lastCall![0]).toBe(`Saved tidy (version 4).\nWhy conflict.\n${BUTTONS}`);
    vi.mocked(push).mockRejectedValueOnce(new PushStopped(problem("network"), "t2", done, [problem("filled")]));
    await pushSome(context, row());
    expect(window.showWarningMessage.mock.lastCall![0]).toBe("Saved tidy (version 4).\nStopped at t2:\nWhy network.\nWhy filled.\n" + `${BUTTONS}\n${WITHOUT_VALUES}`);
    vi.mocked(push).mockResolvedValueOnce({ pushed: [], refused: [problem("copies_differ")] });
    await pushSome(context, row());
    expect(window.showWarningMessage.mock.lastCall![0]).toBe(`Why copies_differ.\n${BUTTONS}`);
  });

  it("has the same way on as a pull", async () => {
    vi.mocked(push).mockRejectedValue(problem("conflict"));
    vi.mocked(pull).mockResolvedValue(pulled());
    vi.mocked(diff).mockResolvedValue([]);
    clicks("Take the Server's Files", "Compare");
    await pushSome(context, row());
    expect(vi.mocked(pull).mock.lastCall![1]).toEqual({ cwd: "/p", what: ["t"], replace: "ask" });
    await pushSome(context, row());
    expect(diff).toHaveBeenCalledWith(context, { cwd: "/p", what: ["t"] });
  });
});

describe("a row that is older than the links", () => {
  const other = { id: "i2", targets: ["t"] };
  it.each([
    ["another item at its place", row(), [other]],
    ["nothing at its place", row(), []],
    ["an item where version 4 had a link", row(null), [other]],
  ])("does nothing with %s", async (_, old, items) => {
    vi.mocked(status).mockResolvedValue({ items, old: [] } as any);
    for (const start of [pullSome, pushSome, compare]) await expect(start(context, old)).rejects.toThrow("The link of t changed after the view was made. Nothing was done.");
    for (const call of [pull, push, diff]) expect(call).not.toHaveBeenCalled();
  });

  it("does nothing when one of its copies belongs to another item", async () => {
    vi.mocked(status).mockResolvedValue({ items: [{ id: "i1", targets: ["t"] }, { id: "i2", targets: ["u"] }], old: [] } as any);
    await expect(compare(context, row({ targets: ["t", "u"] }))).rejects.toThrow("The link of u changed");
    expect(diff).not.toHaveBeenCalled();
  });
});

describe("compare", () => {
  const files = [{ path: "SKILL.md", data: Buffer.from("there") }, { path: "old.md", data: Buffer.from("old") }, { path: "a.png", data: Buffer.from([0xff, 0]) }, { path: "z", data: Buffer.from("a\0") }];
  const item = (paths: Record<string, string>, more: object = {}) => ({ id: "i1", kind: "skill", target: "s", version: 3, files: Object.entries(paths).map(([path, state]) => ({ path, state })), ...more }) as any;
  beforeEach(() => { api.version.mockResolvedValue({ item: { version: 3 }, files }); });

  it("opens one file as a diff, with the server on the left", async () => {
    vi.mocked(diff).mockResolvedValue([item({ "SKILL.md": "changed" })]);
    await compare(context, row());
    const [command, left, right, title] = commands.executeCommand.mock.lastCall!;
    expect([command, left.path, right.path, title]).toEqual(["vscode.diff", "/s/SKILL.md", "/p/s/SKILL.md", "s/SKILL.md (server version 3 ↔ here)"]);
    vi.mocked(diff).mockResolvedValue([item({ x: "changed" }, { kind: "instructions", target: "AGENTS.md" })]);
    await compare(context, undefined);
    expect(commands.executeCommand.mock.lastCall![2].path).toBe("/p/AGENTS.md");
  });

  it("opens more in one window, and names what cannot be shown", async () => {
    vi.mocked(diff).mockResolvedValue([item({ "new.md": "only here", "old.md": "only on the server", "a.png": "changed", z: "changed", "run.sh": "execute bit" }), item({}, { unavailable: true })]);
    await compare(context, undefined);
    const [command, , pairs] = commands.executeCommand.mock.lastCall!;
    expect(command).toBe("vscode.changes");
    expect(pairs.map((p: Uri[]) => [p[1].scheme, p[2].scheme])).toEqual([["lynxprompt", "file"], ["lynxprompt", "lynxprompt"]]);
    expect(text()).toContain("s/a.png: the file on the server is not text. s/z: the file on the server is not text. s/run.sh: only who can execute it differs.");
  });

  it("looks at every copy of a line, so copies that differ never end in no differences", async () => {
    vi.mocked(diff).mockImplementation(async (_, { what }) => (what!.includes("b") ? [item({ "SKILL.md": "changed" }, { target: "b" })] : []));
    links("a", "b");
    await compare(context, row({ local: "copies differ", targets: ["a", "b"] }));
    expect(text()).not.toContain("No differences.");
    expect(commands.executeCommand.mock.lastCall![2].path).toBe("/p/b/SKILL.md");
    // A link of version 4 has one place
    vi.mocked(diff).mockResolvedValue([]);
    links();
    await compare(context, row(null));
    expect(vi.mocked(diff).mock.lastCall![1].what).toEqual(["t"]);
  });

  it("compares again when the server got a new version meanwhile, and never mixes two", async () => {
    vi.mocked(diff).mockResolvedValueOnce([item({ "SKILL.md": "changed" }, { version: 2 })]).mockResolvedValueOnce([item({ "SKILL.md": "changed", "old.md": "only on the server" })]);
    await compare(context, undefined);
    expect(commands.executeCommand).toHaveBeenCalledOnce();
    expect(commands.executeCommand.mock.lastCall![2]).toHaveLength(2);
    commands.executeCommand.mockClear();
    vi.mocked(diff).mockResolvedValue([item({ "SKILL.md": "changed" }, { version: 2 })]);
    await expect(compare(context, undefined)).rejects.toThrow("s got new versions on the server during the comparison. Run the command again.");
    expect(commands.executeCommand).not.toHaveBeenCalled();
  });

  it("never says that nothing differs when something could not be compared", async () => {
    vi.mocked(diff).mockResolvedValue([item({}, { unavailable: true, version: null })]);
    await compare(context, undefined);
    expect(window.showWarningMessage.mock.lastCall![0]).toBe("Not everything could be compared.");
    vi.mocked(diff).mockResolvedValue([item({ "SKILL.md": "changed" }), item({}, { unavailable: true, version: null })]);
    window.showWarningMessage.mockClear();
    await compare(context, undefined);
    expect(window.showWarningMessage.mock.lastCall![0]).toBe("Not everything could be compared.");
    expect(text()).not.toContain("No differences.");
  });

  it("says that nothing differs", async () => {
    vi.mocked(diff).mockResolvedValue([]);
    await compare(context, undefined);
    expect(text()).toContain("No differences.");
  });
});

it("puts a login one button away, and does not repeat a no", async () => {
  await report(problem("declined"));
  await report(Object.assign(new Error("Canceled"), { name: "Canceled" }));
  expect(window.showErrorMessage).not.toHaveBeenCalled();
  await report(problem("network"));
  expect(window.showErrorMessage).toHaveBeenLastCalledWith("Why network.", "Details");
  await report(problem("conflict"));
  expect(window.showErrorMessage).toHaveBeenLastCalledWith(`Why conflict.\n${BUTTONS}`, "Details");
  // What only the person can do is said with its commands
  await report(problem("names_differ", " Then run `lynxp pull i1 --to t`."));
  expect(window.showErrorMessage).toHaveBeenLastCalledWith("Why names_differ. Then run `lynxp pull i1 --to t`.", "Details");
  await report(problem("conflict", " Move it away."));
  expect(window.showErrorMessage).toHaveBeenLastCalledWith("Why conflict. Move it away.", "Details");
  await report(problem("filled"));
  expect(window.showErrorMessage).toHaveBeenLastCalledWith(`Why filled.\n${BUTTONS}\n${WITHOUT_VALUES}`, "Details");
  window.showErrorMessage.mockResolvedValue("Sign In");
  for (const code of ["sign_in_required", "invalid_credential", "login_closed", "read_only", "out_of_scope"]) {
    commands.executeCommand.mockClear();
    await report(problem(code, " Run `lynxp login`."));
    expect(commands.executeCommand).toHaveBeenCalledWith("lynxprompt.signIn");
  }
  // A read link that has expired: a login changes nothing about it
  await report(problem("invalid_credential"));
  expect(window.showErrorMessage).toHaveBeenLastCalledWith("Why invalid_credential.", "Details");
});
