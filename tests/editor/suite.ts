import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import * as vscode from "vscode";

// Runs inside the editor. Only the dialogs are answered by the tests: the
// extension, the client, the server and the disk are the real ones.

const { PART, CONTROL, PROJECT, LYNXP, LYNXPROMPT_CONFIG_DIR } = process.env as Record<string, string>;
const tests: [string, () => Promise<void>][] = [];
const it = (name: string, work: () => Promise<void>) => tests.push([name, work]);

async function server(does: string, more: object = {}): Promise<any> {
  const answer = await fetch(CONTROL, { method: "POST", body: JSON.stringify({ does, ...more }) });
  if (!answer.ok) throw new Error(`${does}: ${await answer.text()}`);
  return answer.json();
}
const put = (path: string, text: string) => { fs.mkdirSync(dirname(join(PROJECT, path)), { recursive: true }); fs.writeFileSync(join(PROJECT, path), text); };
const get = (path: string) => fs.readFileSync(join(PROJECT, path), "utf8");
const has = (path: string) => fs.existsSync(join(PROJECT, path));
const uri = (path: string) => vscode.Uri.file(join(PROJECT, path));
const lynxp = (...args: string[]) => {
  try {
    return JSON.parse(execFileSync("node", [LYNXP, ...args, "--json"], { cwd: PROJECT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch (error) {
    return JSON.parse((error as { stdout: string }).stdout);
  }
};

// ---- dialogs

type Shown = { how: string; text: string; detail: string; choices: string[] };
/** Every dialog and notification since the last command started. */
let shown: Shown[] = [];
/** What the person does with the next dialog that waits for an answer: the start of a choice, a text, or nothing. */
let answers: ((dialog: Shown) => string | undefined | Promise<string | undefined>)[] = [];
let opened: string[] = [];
/** The first thing that went wrong in a dialog. The extension reports an error from there as its own, so a command does not fail by it. */
let wrong: unknown;
const says = (choice: string | undefined) => () => choice;

function takeOver(): void {
  const window = vscode.window as any;
  const next = async (dialog: Shown) => {
    shown.push(dialog);
    try {
      const answer = answers.shift();
      if (!answer) throw new Error(`Nobody expected this dialog: ${JSON.stringify(dialog)}`);
      const given = await answer(dialog);
      if (dialog.how === "pick" && given !== undefined && !dialog.choices.some((c) => c.startsWith(given))) throw new Error(`${given} is not in ${dialog.choices}`);
      return given;
    } catch (error) {
      wrong ??= error;
      throw error;
    }
  };
  for (const kind of ["Information", "Warning", "Error"]) {
    window[`show${kind}Message`] = async (text: string, ...rest: any[]) => {
      const options = typeof rest[0] === "object" ? rest.shift() : {};
      const dialog = { how: options.modal ? "modal" : kind, text, detail: options.detail ?? "", choices: rest };
      if (options.modal) return next(dialog);
      shown.push(dialog);
      return undefined;
    };
  }
  window.showQuickPick = async (given: any, options: any) => {
    const picks: any[] = await given;
    const labels = picks.map((p) => (typeof p === "string" ? p : p.label));
    const answer = await next({ how: "pick", text: options?.title ?? "", detail: "", choices: labels });
    return answer === undefined ? undefined : picks[labels.findIndex((l) => l.startsWith(answer))];
  };
  window.showInputBox = (options: any) => next({ how: "input", text: options.title, detail: options.value ?? "", choices: [] });
  (vscode.env as any).openExternal = async (page: vscode.Uri) => { opened.push(page.toString(true)); return true; };
}
async function run(command: string, about: unknown, ...given: typeof answers): Promise<string> {
  [shown, answers, opened] = [[], given, []];
  await vscode.commands.executeCommand(`lynxprompt.${command}`, about);
  // Errors are shown after the command has ended
  await new Promise((done) => setTimeout(done, 50));
  if (wrong) throw wrong;
  assert.equal(answers.length, 0, `${answers.length} dialogs did not come: ${JSON.stringify(shown, null, 1)}`);
  for (const { text } of shown.filter((s) => s.how !== "modal" && s.how !== "input")) assert.doesNotMatch(text, /\]\(|\$\(/);
  return shown.map((s) => `${s.how}: ${s.text}${s.detail && `\n${s.detail}`}`).join("\n");
}

const SKILL = "---\nname: tidy-notes\ndescription: Tidies notes.\n---\nSteps.\n";
const PLACE = ".agents/skills/tidy-notes";
let url: string;
let skill: string;

// ---- parts

if (PART === "untrusted") it("does nothing in a folder that nobody trusts", async () => {
  assert.equal(vscode.workspace.isTrusted, false);
  await assert.rejects(async () => vscode.commands.executeCommand("lynxprompt.refresh"), /not found/);
  assert.notEqual(vscode.extensions.getExtension("lynxprompt.lynxprompt")?.isActive, true);
});
if (PART === "trusted") it("starts in a folder that the person trusts", async () => {
  await vscode.commands.executeCommand("lynxprompt.refresh");
  assert.equal(vscode.extensions.getExtension("lynxprompt.lynxprompt")!.isActive, true);
});

if (PART === "main") {
  it("asks for a login before it sends anything", async () => {
    put(`${PLACE}/SKILL.md`, SKILL);
    put(`${PLACE}/run.sh`, "echo hi\n");
    assert.match(await run("push", uri(`${PLACE}/SKILL.md`)), /Error: A push needs a login/);
    assert.deepEqual(shown.at(-1)!.choices, ["Sign In", "Details"]);
  });

  it("ends a login that the person cancels", async () => {
    assert.match(await run("signIn", undefined, says(url), says(undefined)), /Warning: Stopped\. Nothing was changed on this machine\./);
    assert.equal(fs.existsSync(join(LYNXPROMPT_CONFIG_DIR, "logins.json")) && Object.keys(JSON.parse(fs.readFileSync(join(LYNXPROMPT_CONFIG_DIR, "logins.json"), "utf8")).logins).length > 0, false);
    assert.deepEqual(opened, []);
  });

  it("signs in, with the server of the person and never the one of the folder", async () => {
    const text = await run("signIn", undefined, (box) => {
      assert.equal(box.detail, url);
      return box.detail;
    }, async (dialog) => {
      const id = /cli=([\w-]+)/.exec(dialog.detail)![1];
      await server("approve", { id, code: /code is (\S+)/.exec(dialog.text)![1] });
      return "Copy Code and Open Page";
    });
    assert.match(text, new RegExp(`Signed in at ${url}\\. This machine may read and write all collections`));
    assert.match(opened[0], new RegExp(`^${url}/signin\\?cli=`));
    assert.match(await vscode.env.clipboard.readText(), /^\w{4}-\w{4}$/);
    // The same login as lynxp
    assert.equal(lynxp("status").signedIn, true);
  });

  it("sends a new skill when the person chose where, and leaves the links that lynxp knows", async () => {
    await run("push", uri(`${PLACE}/SKILL.md`), says(undefined));
    assert.equal(has(".lynxprompt/items.json"), false);
    const text = await run("push", uri(`${PLACE}/SKILL.md`), says("New item in Personal"));
    assert.match(text, /Saved tidy-notes \(version 1\)\.\n.*to the collection Personal on [^\n]*\d\.$/);
    const { items, clean } = lynxp("status");
    assert.equal(clean, true);
    skill = items[0].id;
    assert.deepEqual((await server("read", { id: skill })).files, { "SKILL.md": SKILL, "run.sh": "echo hi\n" });
  });

  it("brings a new version here, and sends nothing for it", async () => {
    await server("save", { id: skill, files: { "SKILL.md": `${SKILL}Two.\n` } });
    assert.match(await run("pull", undefined, says("Everything")), /Updated tidy-notes \(version 2\)/);
    assert.equal(get(`${PLACE}/SKILL.md`), `${SKILL}Two.\n`);
    assert.equal(lynxp("status").clean, true);
  });

  it("asks to save an open file first", async () => {
    const document = await vscode.workspace.openTextDocument(uri(`${PLACE}/SKILL.md`));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(document.lineCount, 0), "Typed.\n");
    await vscode.workspace.applyEdit(edit);
    assert.match(await run("push", document.uri, says(undefined)), /Save the open files first\?[\s\S]*SKILL\.md/);
    assert.equal((await server("read", { id: skill })).version, 2);
    assert.match(await run("push", document.uri, says("Save")), /Saved tidy-notes \(version 3\)/);
    assert.match((await server("read", { id: skill })).files["SKILL.md"], /Typed\.\n$/);
  });

  it("sends what the question showed, also when the file changes meanwhile", async () => {
    fs.appendFileSync(join(PROJECT, `${PLACE}/SKILL.md`), "Shown.\n");
    fs.rmSync(join(PROJECT, `${PLACE}/run.sh`));
    await run("push", uri(`${PLACE}/SKILL.md`), (dialog) => {
      assert.match(dialog.detail, /new version[^\n]*: run\.sh/);
      fs.appendFileSync(join(PROJECT, `${PLACE}/SKILL.md`), "Later.\n");
      return "Yes";
    });
    const { files, version } = await server("read", { id: skill });
    assert.equal(version, 4);
    assert.match(files["SKILL.md"], /Shown\.\n$/);
    // The rest is still there to send
    assert.equal(lynxp("status").items[0].local, "changed");
    await run("push", uri(`${PLACE}/SKILL.md`));
  });

  it("names every file before it takes the one of the server, and keeps mine when asked", async () => {
    const mine = `${get(`${PLACE}/SKILL.md`)}Mine.\n`;
    await server("save", { id: skill, files: { "SKILL.md": `${SKILL}Theirs.\n` } });
    put(`${PLACE}/SKILL.md`, mine);
    assert.match(await run("push", uri(`${PLACE}/SKILL.md`), says(undefined)), /changed here and on the server/);
    // `Take` is no yes yet
    const text = await run("pull", undefined, says("Everything"));
    assert.match(text, /Error: .*changed here and on the server/);
    await run("push", uri(`${PLACE}/SKILL.md`), says("Take the Server's Files"), (dialog) => {
      assert.match(`${dialog.text}\n${dialog.detail}`, /replaces files that are here already: \.agents\/skills\/tidy-notes\/SKILL\.md/);
      return undefined;
    });
    assert.equal(get(`${PLACE}/SKILL.md`), mine);
    assert.match(await run("push", uri(`${PLACE}/SKILL.md`), says("Keep Mine")), /Kept your changes to tidy-notes \(version \d+\)\. The next push saves them\.\nLeft as they are here: \S+SKILL\.md\.\nChanged on the server too: \S+SKILL\.md\. The next push replaces what the server has there\.$/m);
    await run("push", uri(`${PLACE}/SKILL.md`));
    assert.equal((await server("read", { id: skill })).files["SKILL.md"], mine);
    await server("save", { id: skill, files: { "SKILL.md": SKILL } });
    put(`${PLACE}/SKILL.md`, `${mine}More.\n`);
    await run("push", uri(`${PLACE}/SKILL.md`), says("Take the Server's Files"), says("Yes"));
    assert.equal(get(`${PLACE}/SKILL.md`), SKILL);
  });

  it("keeps what the person changed, and takes the rest from the server", async () => {
    const own = SKILL.replaceAll("tidy-notes", "both");
    const { id } = await server("item", { files: { "SKILL.md": own, "mine.md": "1\n", "theirs.md": "1\n", "old.md": "1\n" } });
    const place = ".agents/skills/both";
    lynxp("pull", id, "--to", place);
    await server("save", { id, files: { "theirs.md": "2\n" }, deleted: ["old.md"] });
    put(`${place}/mine.md`, "Mine\n");
    const keep = (answer: string | undefined) => run("push", uri(`${place}/SKILL.md`), says("Keep Mine"), (dialog) => {
      assert.match(dialog.detail, /no longer has \S*both\/old\.md\. It is deleted here/);
      assert.match(dialog.detail, /theirs\.md/);
      return answer;
    });
    await keep(undefined);
    assert.deepEqual([get(`${place}/theirs.md`), has(`${place}/old.md`), get(`${place}/mine.md`)], ["1\n", true, "Mine\n"]);
    const text = await keep("Yes");
    assert.match(text, /The next push saves them\. Files taken from the server: \S*theirs\.md\. Deleted, because the server no longer has them: \S*old\.md\.\nLeft as they are here: \S*mine\.md\.$/m);
    assert.deepEqual([get(`${place}/theirs.md`), has(`${place}/old.md`), get(`${place}/mine.md`)], ["2\n", false, "Mine\n"]);
    await run("push", uri(`${place}/SKILL.md`));
    assert.deepEqual((await server("read", { id })).files, { "SKILL.md": own, "mine.md": "Mine\n", "theirs.md": "2\n" });
  });

  it("goes on after Keep Mine when the skill has another name on the server", async () => {
    const own = SKILL.replaceAll("tidy-notes", "first");
    const { id } = await server("item", { files: { "SKILL.md": own, "mine.md": "1\n" } });
    const [place, next] = [".agents/skills/first", ".agents/skills/second"];
    lynxp("pull", id, "--to", place);
    await server("save", { id, files: { "SKILL.md": own.replaceAll("first", "second") } });
    put(`${place}/mine.md`, "Mine\n");
    await run("push", uri(`${place}/SKILL.md`), says("Keep Mine"), (dialog) => {
      assert.match(dialog.detail, /is called second now/);
      assert.doesNotMatch(dialog.detail, /lynxp /);
      return "Name the Place";
    }, says(next), (dialog) => {
      assert.match(dialog.detail, /its link moves from \S*first to \S*second\. The files at \S*first stay as they are/);
      return "Yes";
    });
    assert.deepEqual([get(`${place}/mine.md`), get(`${next}/mine.md`)], ["Mine\n", "1\n"]);
    fs.rmSync(join(PROJECT, place), { recursive: true });
  });

  it("gets files back that are all gone, also from a server that went back", async () => {
    const own = SKILL.replaceAll("tidy-notes", "gone");
    const { id } = await server("item", { files: { "SKILL.md": own } });
    const place = ".agents/skills/gone";
    const copy = ".claude/skills/gone";
    lynxp("pull", id, "--to", place, "--to", copy);
    const lose = () => [place, copy].forEach((at) => fs.rmSync(join(PROJECT, at), { recursive: true }));
    lose();
    assert.match(await run("push", undefined, says(place), says("Get Them Back")), /every file is gone[^`]*$/m);
    assert.deepEqual([get(`${place}/SKILL.md`), get(`${copy}/SKILL.md`)], [own, own]);
    // The version of this folder is one that the server has lost
    const links = JSON.parse(get(".lynxprompt/items.json"));
    links.items.find((i: { id: string }) => i.id === id).version = 10;
    put(".lynxprompt/items.json", JSON.stringify(links));
    lose();
    await run("push", undefined, says(place), says("Keep Mine"), (dialog) => {
      assert.match(dialog.detail, /nothing to keep\.$/);
      return "Get Them Back";
    });
    assert.deepEqual([get(`${place}/SKILL.md`), get(`${copy}/SKILL.md`)], [own, own]);
    assert.equal(lynxp("status").clean, true);
  });

  it("offers to take the server's files only when the client would do it", async () => {
    const own = SKILL.replaceAll("tidy-notes", "stay");
    // The name of a file is no option
    const [place, mine] = [".agents/skills/stay", "how --replace works.md"];
    const { id } = await server("item", { files: { "SKILL.md": own, [mine]: "1\n" } });
    lynxp("pull", id, "--to", place);
    await server("save", { id, files: { "SKILL.md": `${own}Two.\n` }, deleted: [mine] });
    put(`${place}/${mine}`, "Mine\n");
    const offered = async (answer?: string) => {
      let choices: string[] = [];
      await run("push", uri(`${place}/SKILL.md`), (dialog) => { choices = dialog.choices; return answer; });
      return choices;
    };
    const [see, take, keep] = ["Compare", "Take the Server's Files", "Keep Mine"];
    assert.deepEqual(await offered(), [see, keep]);
    const version = (now: number) => {
      const links = JSON.parse(get(".lynxprompt/items.json"));
      links.items.find((i: { id: string }) => i.id === id).version = now;
      put(".lynxprompt/items.json", JSON.stringify(links));
    };
    version(10);
    assert.deepEqual(await offered(), [see, keep]);
    // Without that file, it works, also from the server that went back
    fs.rmSync(join(PROJECT, place, mine));
    assert.deepEqual(await offered(take), [see, take, keep]);
    assert.equal(get(`${place}/SKILL.md`), `${own}Two.\n`);
    assert.equal(lynxp("status").clean, true);
  });

  it("says all that the person has to do when Keep Mine cannot tell two names apart", async () => {
    const own = SKILL.replaceAll("tidy-notes", "names");
    const place = ".agents/skills/names";
    const { id } = await server("item", { files: { "SKILL.md": own, "log.md": "1\n", "mine.md": "1\n" } });
    lynxp("pull", id, "--to", place);
    await server("save", { id, files: { "Log.md": "2\n" }, deleted: ["log.md"] });
    put(`${place}/mine.md`, "Mine\n");
    const text = await run("push", uri(`${place}/SKILL.md`), says("Keep Mine"));
    assert.match(text, /Error: .*--keep needs one spelling of every name.*names\/log\.md in the link, \S*names\/Log\.md on the server/);
    assert.match(text, /move \S*skills\/names to a folder that no agent reads\. Then run `lynxp pull .*copy your changes back under the names of the server, and push\.$/m);
    assert.deepEqual(shown.at(-1)!.choices, ["Details"]);
    assert.deepEqual([get(`${place}/log.md`), get(`${place}/mine.md`)], ["1\n", "Mine\n"]);
    // The way that the message names
    fs.rmSync(join(PROJECT, place), { recursive: true });
    lynxp("pull", id, "--to", place);
    assert.equal(lynxp("status").clean, true);
  });

  it("says why Keep Mine cannot take one of two copies that version 4 linked", async () => {
    const own = SKILL.replaceAll("tidy-notes", "four");
    const { id } = await server("item", { files: { "SKILL.md": own } });
    const places = [".agents/skills/four", ".claude/skills/four"];
    for (const place of places) put(`${place}/SKILL.md`, `${own}Mine.\n`);
    put(".lynxprompt/blueprints.yml", `version: "1"\nblueprints:\n${places.map((place) => `  - id: bp_${id}\n    file: ${place}/SKILL.md\n    checksum: "0000000000000000"\n`).join("")}`);
    const text = await run("push", uri(`${places[0]}/SKILL.md`), says("Keep Mine"));
    assert.match(text, /Error: four is here more than once, at \S*agents\/skills\/four, \S*claude\/skills\/four, and --keep takes a link of version 4 only when it is the one copy\. Nothing was changed\. Move \S*claude\/skills\/four to a folder that no agent reads, and run `lynxp pull /);
    assert.doesNotMatch(text, /works only when every item is linked/);
    // With one copy, the same button works
    fs.rmSync(join(PROJECT, places[1]), { recursive: true });
    assert.match(await run("push", uri(`${places[0]}/SKILL.md`), says("Keep Mine")), /Kept your changes to four/);
    assert.equal(get(`${places[0]}/SKILL.md`), `${own}Mine.\n`);
    for (const path of [places[0], ".lynxprompt/blueprints.yml"]) fs.rmSync(join(PROJECT, path), { recursive: true });
    const links = JSON.parse(get(".lynxprompt/items.json"));
    put(".lynxprompt/items.json", JSON.stringify({ ...links, items: links.items.filter((i: { id: string }) => i.id !== id) }));
  });

  it("compares in the editor, with the server on the left", async () => {
    put(`${PLACE}/SKILL.md`, `${SKILL}Here.\n`);
    await run("compare", undefined);
    const input = vscode.window.tabGroups.activeTabGroup.activeTab!.input as vscode.TabInputTextDiff;
    assert.ok(input instanceof vscode.TabInputTextDiff, String(input));
    assert.equal(input.modified.fsPath, uri(`${PLACE}/SKILL.md`).fsPath);
    assert.equal((await vscode.workspace.openTextDocument(input.original)).getText(), SKILL);
    put(`${PLACE}/notes.md`, "New\n");
    await run("compare", undefined);
    assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab!.label, "LynxPrompt: server ↔ here (2 files)");
    fs.rmSync(join(PROJECT, `${PLACE}/notes.md`));
    put(`${PLACE}/SKILL.md`, SKILL);
  });

  it("forgets the text of the server when nothing shows it any more", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    // A name of its own, because the tests hold documents that they have opened themselves
    const { id } = await server("item", { kind: "instructions", files: { "GEMINI.md": "There.\n" } });
    lynxp("pull", id, "--to", "GEMINI.md");
    put("GEMINI.md", "Here.\n");
    await run("compare", undefined);
    const ours = () => vscode.workspace.textDocuments.find((d) => d.uri.scheme === "lynxprompt" && d.uri.path === "/GEMINI.md");
    const { uri: address } = ours()!;
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    for (let i = 0; i < 100 && ours(); i++) await new Promise((done) => setTimeout(done, 100));
    await assert.rejects(async () => vscode.workspace.openTextDocument(address), /no longer in memory/);
    lynxp("pull", id, "--to", "GEMINI.md", "--replace");
  });

  it("names what it could not compare, and never calls that equal", async () => {
    const links = get(".lynxprompt/items.json");
    const { items, ...rest } = JSON.parse(links);
    const one = items.find((i: { id: string }) => i.id === skill);
    put(".lynxprompt/items.json", JSON.stringify({ ...rest, items: [...items, { ...one, id: skill.replace(/.$/, (c) => (c === "a" ? "b" : "a")), targets: [".agents/skills/notthere"] }] }));
    const text = await run("compare", undefined);
    put(".lynxprompt/items.json", links);
    assert.match(text, /Warning: Not everything could be compared\.\n\.agents\/skills\/notthere: the server does not show this item to you\./);
    assert.doesNotMatch(text, /No differences/);
  });

  it("asks the server again after a save of a linked file, once for several, and never for other files", async () => {
    const { id } = await server("item", { files: { "SKILL.md": SKILL.replaceAll("tidy-notes", "saved"), "run.sh": "echo hi\n" } });
    const place = ".agents/skills/saved";
    lynxp("pull", id, "--to", place);
    await vscode.commands.executeCommand("lynxprompt.items.focus");
    await vscode.commands.executeCommand("lynxprompt.refresh");
    /** How many requests came until there were none for a second. */
    const untilQuiet = async (): Promise<number> => {
      for (let all = 0; ;) {
        await new Promise((done) => setTimeout(done, 1000));
        const { length } = await server("seen");
        if (!length) return all;
        all += length;
      }
    };
    const asked = async (...paths: string[]): Promise<number> => {
      const documents = await Promise.all(paths.map((path) => vscode.workspace.openTextDocument(uri(path))));
      const edit = new vscode.WorkspaceEdit();
      for (const document of documents) edit.insert(document.uri, new vscode.Position(document.lineCount, 0), "More.\n");
      await vscode.workspace.applyEdit(edit);
      await untilQuiet();
      assert.deepEqual(await Promise.all(documents.map((document) => document.save())), paths.map(() => true));
      return untilQuiet();
    };
    put("src/app.ts", "// Code\n");
    put("src/more.ts", "// Code\n");
    assert.equal(await asked("src/app.ts", "src/more.ts"), 0);
    const one = await asked(`${place}/SKILL.md`);
    assert.ok(one > 0);
    assert.equal(await asked(`${place}/SKILL.md`, `${place}/run.sh`), one);
    lynxp("pull", id, "--to", place, "--replace");
  });

  it("asks to save an open file of the links first", async () => {
    const document = await vscode.workspace.openTextDocument(uri(".lynxprompt/items.json"));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(document.lineCount, 0), "\n");
    await vscode.workspace.applyEdit(edit);
    await run("pull", undefined, (dialog) => {
      assert.match(dialog.detail, /\.lynxprompt\/items\.json/);
      return undefined;
    });
    assert.equal(document.isDirty, true);
    await run("pull", undefined, says("Save"), says("Everything"));
    assert.equal(document.isDirty, false);
  });

  it("goes on without filled-in values after a question that names what it replaces and deletes", async () => {
    const files = { "SKILL.md": `${SKILL.replaceAll("tidy-notes", "letter")}Dear [[NAME]]\n`, "old.md": "Old\n" };
    const { id } = await server("item", { files });
    const place = ".agents/skills/letter";
    lynxp("pull", id, "--to", place, "--vars", "NAME=Ana");
    assert.match(get(`${place}/SKILL.md`), /Dear Ana/);
    await server("save", { id, files: { "SKILL.md": files["SKILL.md"] }, deleted: ["old.md"] });
    put(`${place}/SKILL.md`, `${get(`${place}/SKILL.md`)}Mine.\n`);
    const more = /goes on without your values\. It writes the files of the server over every copy, and asks first with the name of each file that it replaces or deletes\./;
    await run("push", uri(`${place}/SKILL.md`), (dialog) => {
      assert.match(dialog.detail, /may hold values that were filled in, so nothing from there is sent\. To send such a file on purpose/);
      assert.match(dialog.detail, more);
      assert.doesNotMatch(dialog.detail, /lynxp |--|over every copy\. (When|To)/);
      return "Take the Server's Files";
    }, (dialog) => {
      assert.match(dialog.detail, /replaces files that are here already: \S*letter\/SKILL\.md/);
      assert.match(dialog.detail, /no longer has \S*letter\/old\.md\. It is deleted here/);
      return "Yes";
    });
    assert.equal(get(`${place}/SKILL.md`), files["SKILL.md"]);
    assert.equal(has(`${place}/old.md`), false);
  });

  it("asks before it writes files of someone else, and shows their names as text", async () => {
    const name = "[free](command:workbench.action.quit) $(trash)";
    const { id, collection } = await server("item", { who: "other", isPublic: true, name, files: { "SKILL.md": SKILL.replaceAll("tidy-notes", "gift"), "go.sh": "echo go\n" } });
    const address = `${url}/c/${collection}/${id}`;
    const text = await run("pull", undefined, says("An address"), says(address), (dialog) => {
      assert.match(dialog.detail, /belongs to someone else/);
      assert.match(dialog.detail, /go\.sh/);
      assert.doesNotMatch(dialog.detail, /\]\(|\$\(/);
      return undefined;
    });
    assert.equal(has(".agents/skills/gift"), false, text);
    assert.match(await run("pull", undefined, says("An address"), says(address), says("Yes")), /Installed \[free\] \(command:workbench\.action\.quit\) \$ \(trash\) \(version 1\)/);
    assert.equal(get(".agents/skills/gift/go.sh"), "echo go\n");
  });

  it("shows a long list in an editor, and closes it after the answer", async () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`part-${i}.md`, "x\n"]));
    const { id, collection } = await server("item", { who: "other", isPublic: true, files: { "SKILL.md": SKILL.replaceAll("tidy-notes", "long"), ...files } });
    await run("pull", undefined, says("An address"), says(`${url}/c/${collection}/${id}`), (dialog) => {
      assert.equal(dialog.how, "pick");
      assert.deepEqual(dialog.choices, ["No, change nothing", "Yes"]);
      assert.match(vscode.window.activeTextEditor!.document.getText(), /part-39\.md/);
      return "No";
    });
    assert.equal(has(".agents/skills/long"), false);
    assert.equal(vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => t.label.includes("LynxPrompt asks")), false);
  });

  it("asks for a place when nobody knows one", async () => {
    await server("item", { kind: "instructions", files: { "review.md": "Review.\n" } });
    await run("pull", undefined, says("review.md"), says("Name the Place"), says(".claude/commands/review.md"));
    assert.equal(get(".claude/commands/review.md"), "Review.\n");
  });

  it("saves a file without a link on top of an item that the person chooses", async () => {
    const { id } = await server("item", { kind: "instructions", files: { "AGENTS.md": "Old.\n" } });
    put("AGENTS.md", "New.\n");
    await run("push", uri("AGENTS.md"), says("AGENTS.md"), (dialog) => {
      assert.match(dialog.detail, /never had version 1/);
      return "Yes";
    });
    assert.deepEqual(await server("read", { id }), { version: 2, name: "AGENTS.md", files: { "AGENTS.md": "New.\n" } });
  });

  it("takes over a link of version 4 after one question", async () => {
    const { id } = await server("item", { kind: "instructions", files: { "CLAUDE.md": "Four.\n" } });
    put("CLAUDE.md", "Four.\n");
    const yml = `version: "1"\nblueprints:\n  - id: bp_${id}\n    file: CLAUDE.md\n    checksum: "${createHash("sha256").update("Four.").digest("hex").slice(0, 16)}"\n`;
    put(".lynxprompt/blueprints.yml", yml);
    await server("save", { id, files: { "CLAUDE.md": "Five.\n" } });
    put("CLAUDE.md", "Four, edited.\n");
    // Changed on both sides: the old link writes nothing by itself
    await run("push", uri("CLAUDE.md"), says(undefined));
    assert.equal((await server("read", { id })).files["CLAUDE.md"], "Five.\n");
    put("CLAUDE.md", "Four.\n");
    await run("pull", undefined, says("Everything"), (dialog) => {
      assert.match(dialog.detail, /linked by version 4/);
      return "Yes";
    });
    assert.equal(get("CLAUDE.md"), "Five.\n");
    assert.equal(get(".lynxprompt/blueprints.yml"), yml);
  });

  it("names the server at sign-out, and says when the end is not confirmed", async () => {
    await run("signOut", undefined, (dialog) => {
      assert.equal(dialog.text, `Sign out of ${url}?`);
      return undefined;
    });
    assert.equal(lynxp("status").signedIn, true);
    await server("cut", { method: "DELETE" });
    const text = await run("signOut", undefined, says("Sign Out"), says("Forget It on This Machine"));
    await server("cut");
    assert.match(text, new RegExp(`Warning: The login for ${url} is forgotten on this machine, but the server did not confirm that it ended\\. It may still work\\. Revoke it at ${url}/settings\\.`));
    assert.equal(lynxp("status").signedIn, false);
  });
}

async function all(): Promise<void> {
  if (PART === "main") {
    takeOver();
    await vscode.extensions.getExtension("lynxprompt.lynxprompt")!.activate();
    ({ url } = await server("about"));
  }
  for (const [name, work] of tests) {
    try {
      await work();
      console.log(`  ok   ${name}`);
    } catch (error) {
      console.log(`  FAIL ${name}\n${(error as Error).stack}\n${JSON.stringify(shown, null, 1)}`);
      // Each one goes on from where the one before it ended
      throw new Error(`Stopped at: ${name}`, { cause: error });
    }
  }
}
export { all as run };
