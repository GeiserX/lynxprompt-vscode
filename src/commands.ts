import { join } from "node:path";
import * as vscode from "vscode";
import {
  check, count, diff, line, listed, login, logout, openSession, Problem, projectFolder, pull, push, PushStopped, status, visible,
  type Checked, type Context, type Line, type Pulled, type PullOptions, type Pushed, type PushOptions,
} from "lynxprompt/client";
import { oldServer } from "./before";
import { agrees, documentOf, log, nobody, notify, plain, problemOf, reasons, say, WINDOW_OF_DIFFS } from "./ui";
import { isAt, openFolders, Row, TRACKING } from "./view";

// Sign in, pull, push and compare. The shared client decides, checks and asks.
// This file only finds out what the person means.

type Choice = vscode.QuickPickItem & { run?: () => Promise<void> };
const pickOf = (label: Line, run: () => Promise<void>, description?: Line, detail?: Line): Choice =>
  ({ label: plain(label), run, description: description && plain(description), detail: detail && plain(detail) });
const separator = (label: string): Choice => ({ label, kind: vscode.QuickPickItemKind.Separator });
async function choose(picks: Choice[] | Promise<Choice[]>, title: string): Promise<void> {
  await (await vscode.window.showQuickPick(picks, { title, matchOnDescription: true, matchOnDetail: true }))?.run?.();
}

// ---- sign in and out

export async function signIn(context: Context): Promise<void> {
  // The one of the last login, and before the first one the one that 0.x had
  const known = context.settings.logins().server ?? oldServer() ?? (await openSession(context)).origin;
  const server = await vscode.window.showInputBox({ title: "Sign in to LynxPrompt", prompt: "The address of the server. lynxp uses it too.", value: known, ignoreFocusOut: true });
  if (!server?.trim()) return;
  const stop = new AbortController();
  const done = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "LynxPrompt", cancellable: true }, async (progress, token) => {
    token.onCancellationRequested(() => stop.abort());
    return login(context, {
      server: server.trim(), signal: stop.signal,
      show: (page, code) => {
        progress.report({ message: `Type the code ${code} at ${plain(visible(page))}` });
        void open(page, code).then((isOpen) => { if (!isOpen) stop.abort(); });
      },
    });
  }).then((found) => found, (error) => {
    if (!stop.signal.aborted || !(error instanceof Problem) || error.code !== "stopped") throw error;
    // The person knows about the stop, but not that a login may still count on the server
    say(context, error.line, false);
    return null;
  });
  if (done) say(context, line`Signed in at ${done.server}. This machine may ${done.role === "read" ? "read" : "read and write"} ${done.collectionId ? "one collection" : "all collections"} until ${done.expiresAt.slice(0, 10)}.`);
}
async function open(page: string, code: string): Promise<boolean> {
  const copy = "Copy Code and Open Page";
  const choice = await vscode.window.showInformationMessage(`Your code is ${code}`, { modal: true, detail: plain(line`Type it on the page that opens in your browser:\n${page}`) }, copy, "Open Page");
  if (!choice) return false;
  if (choice === copy) await vscode.env.clipboard.writeText(code);
  // The browser of the person, also when this runs on another machine. The answer
  // counts for nothing: it is false also for a person who copies the address in the
  // dialog of VS Code, to open it elsewhere. The progress has a button to stop
  await vscode.env.openExternal(vscode.Uri.parse(page, true));
  return true;
}

export async function signOut(context: Context): Promise<void> {
  const { origin, token } = await openSession(context);
  if (!token) return say(context, line`This machine has no login for ${origin}.`);
  if (!(await agrees(line`Sign out of ${origin}?`, [line`This ends the login of this machine on the server. lynxp uses the same login, so it is signed out too.`], "Sign Out"))) return;
  try {
    await logout(context, { server: origin });
  } catch (error) {
    if (!(error instanceof Problem) || ["settings", "other_server", "no_login"].includes(error.code)) throw error;
    if (!(await agrees(line`${origin} did not confirm the end of the login`, [error.line], "Forget It on This Machine"))) return;
    const { revoked } = await logout(context, { server: origin, local: true });
    if (!revoked) return say(context, line`The login for ${origin} is forgotten on this machine, but the server did not confirm that it ended. It may still work. Revoke it at ${origin}/settings.`, false);
  }
  say(context, line`Signed out of ${origin}. The login no longer works.`);
}

// ---- where a command works

/** The project that a command is about, or undefined when the person chose none. */
async function folderOf(about: unknown): Promise<string | undefined> {
  if (about instanceof Row) return about.folder;
  const folders = openFolders();
  if (!folders.length) throw new Problem("no_folder", line`Open a folder first. LynxPrompt works with the files of a project.`);
  const chosen = about instanceof vscode.Uri ? vscode.workspace.getWorkspaceFolder(about) : folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  return chosen && projectFolder(chosen.uri.fsPath);
}

/** The client reads the disk. An editor can hold something newer, which would be left out, or lost under a pull. */
async function saved(cwd: string): Promise<boolean> {
  const unsaved = vscode.workspace.textDocuments.filter((d) => d.isDirty && d.uri.scheme === "file" && isAt(d.uri.fsPath, cwd));
  if (!unsaved.length) return true;
  let places = [cwd];
  try {
    places = [TRACKING, ...check({ cwd }).map((c) => c.target)].map((place) => join(cwd, place));
  } catch { /* Too many folders to look through: then every open file of the project counts */ }
  const mine = unsaved.filter((d) => places.some((place) => isAt(d.uri.fsPath, place)));
  if (!mine.length) return true;
  if (!(await agrees(line`Save the open files first?`, [line`LynxPrompt works with the files on the disk. Not saved yet:`, ...mine.map((d) => line`  ${d.uri.fsPath.slice(cwd.length + 1)}`)], "Save"))) return false;
  for (const document of mine) if (!(await document.save())) throw new Problem("not_saved", line`${document.uri.fsPath} could not be saved. Nothing was changed.`);
  return true;
}

/** The place that the person means. With copies that differ, only the person knows which one. */
async function placeOf(row: Row): Promise<string | undefined> {
  if (row.item?.local !== "copies differ") return row.place;
  const labels = row.item.targets.map((t) => plain(visible(t)));
  // Two places can look the same as text
  const picks = row.item.targets.map((target, i) => ({ target, label: labels[i], description: labels.filter((l) => l === labels[i]).length > 1 ? `place ${i + 1} in ${TRACKING}` : undefined }));
  return (await vscode.window.showQuickPick(picks, { title: "The copies differ. Which one do you mean?" }))?.target;
}

/** A row can be older than the links, because lynxp changes them too. Then its place may stand for another item. */
async function stillLinked(context: Context, row: Row, places: string[]): Promise<string[]> {
  const { items } = await status(context, { cwd: row.folder });
  const moved = places.find((place) => items.find((i) => i.targets.includes(place))?.id !== row.item?.id);
  if (moved !== undefined) throw new Problem("changed_meanwhile", line`The link of ${moved} changed after the view was made. Nothing was done. The view is new now, so look at it and try again.`);
  return places;
}

// ---- pull

const nameOf = ({ name, targets, version }: Pick<Pulled, "name" | "targets" | "version">): Line => line`${name ?? targets[0]} (version ${version})`;

function sayPulled(context: Context, items: Pulled[]): void {
  const parts = (["installed", "updated"] as const).flatMap((result) => {
    const names = items.filter((i) => i.result === result).map(nameOf);
    return names.length ? [line`${{ installed: "Installed", updated: "Updated" }[result]} ${listed(names)}.`] : [];
  });
  for (const item of items.filter((i) => i.result === "kept")) {
    parts.push(line`Kept your changes to ${nameOf(item)}. The next push saves them.`);
    if (item.written.length) parts.push(line`Files taken from the server: ${listed(item.written)}.`);
    if (item.removed.length) parts.push(line`Deleted, because the server no longer has them: ${listed(item.removed)}.`);
  }
  const same = items.filter((i) => i.result === "unchanged").length;
  if (same) parts.push(line`${count(same, "item is", "items are")} up to date.`);
  say(context, (parts.length ? parts.join(" ") : "Nothing was changed.") as Line);
}

/** `one`: the person means one item, so there is a way on when it cannot be done as it stands. */
async function doPull(context: Context, options: PullOptions, one: boolean): Promise<void> {
  try {
    sayPulled(context, await pull(context, options));
  } catch (error) {
    if (!one || !(error instanceof Problem)) throw error;
    if (error.code === "no_place" && !options.to) return namePlace(context, options, error);
    if (error.code === "missing" && !options.replace) return getBack(context, options, error);
    // An address or a read link can mean several items. For something that is linked here, the client has its own reason
    if (options.keep && error.code === "usage" && !(await linkOf(context, options))) throw new Problem("usage", line`${KEEP} works only when every item is linked here, and one is not. Nothing was changed. ${BUTTONS}`);
    const isSecond = options.replace || (options.keep && error.code !== "filled");
    if (isSecond || !(await wayOn(context, options, error))) throw error;
  }
}
async function namePlace(context: Context, options: PullOptions, { line: why }: Problem): Promise<void> {
  log(why);
  if (!(await agrees(line`This item needs a place`, [reasons(why)], "Name the Place"))) return;
  const to = await vscode.window.showInputBox({ title: "Where does it go?", prompt: "A file, or the folder of a skill, from the project folder", placeHolder: ".claude/commands/review.md", ignoreFocusOut: true });
  // The client keeps files only at a place that is linked already. At a new one there is nothing to keep, and the old files stay
  if (to?.trim()) await doPull(context, { ...options, keep: undefined, to: [to.trim()] }, true);
}
/** Every file of a link is gone here. `replace` also gets them from a server that went back, and still asks before it replaces something else. */
async function getBack(context: Context, options: PullOptions, { line: why }: Problem): Promise<void> {
  log(why);
  if (!(await agrees(line`The files are gone`, [reasons(why)], "Get Them Back"))) return;
  // By its id, because a place would bring back only the copy that lies there
  const link = await linkOf(context, options);
  await doPull(context, { ...options, what: link?.all ?? options.what, keep: undefined, replace: "ask" }, true);
}
/** What is linked here for the thing that the person named. Undefined also when nobody can say it now, for example without a connection. */
async function linkOf(context: Context, { cwd, what = [] }: PullOptions): Promise<{ targets: string[]; all: string[] } | undefined> {
  const now = await status({ ...context, ui: nobody }, { cwd }).catch(() => undefined);
  // An address holds the id. A place can hold the id of another item, so places count first
  const item = now?.items.find((i) => what.some((w) => i.targets.includes(w))) ?? now?.items.find((i) => what.some((w) => w.includes(i.id)));
  if (item) return { targets: item.targets, all: [item.id] };
  // Version 4 linked SKILL.md, and the person can mean the folder of the skill
  const old = now?.old.find((o) => what.some((w) => o.file === w || o.file === `${w}/SKILL.md`));
  return old && { targets: [old.file], all: [old.file] };
}
const DIFFER = ["conflict", "old_link", "filled"];
const TAKE = "Take the Server's Files";
const KEEP = "Keep Mine";
const WITHOUT_VALUES = line`${TAKE} goes on without your values. It writes the files of the server over every copy, and asks first with the name of each file that it replaces or deletes.`;
const BUTTONS = line`Use the buttons of the item in the LynxPrompt view.`;
/** What to do about problems that a notification can only name. */
const waysOn = (problems: Problem[]): Line[] => [
  // Without a command in the message, the buttons would only be refused again
  ...(problems.some(({ code, line: why }) => [...DIFFER, "copies_differ"].includes(code) && why.includes("`lynxp ")) ? [BUTTONS] : []),
  ...(problems.some(({ code }) => code === "filled") ? [WITHOUT_VALUES] : []),
];
/** Whether the client names a pull with this option. A name in the text or in quotes can hold the same letters. */
const names = (why: Line, option: "--replace" | "--keep"): boolean => new RegExp(`\`lynxp pull (?:'[^']*'|[^\`'])* ${option}(?= |\`)`).test(why);
/** Both sides changed. Only what the client names in its message can work, so nothing else gets a button. False when that is nothing. */
async function wayOn(context: Context, options: PullOptions, { code, line: why }: Problem): Promise<boolean> {
  const isFilled = code === "filled";
  const canTake = isFilled || names(why, "--replace");
  const namesKeep = !isFilled && names(why, "--keep");
  if (!DIFFER.includes(code) || !(canTake || namesKeep)) return false;
  log(why);
  const [see, take, keep] = ["Compare", TAKE, KEEP];
  // An item that was named by its address is compared and kept at its places here
  const link = isFilled ? undefined : await linkOf(context, options);
  const canKeep = namesKeep || (link !== undefined && !options.to);
  const canSee = canKeep && (link !== undefined || !options.what?.some((w) => /^https?:/i.test(w)));
  const words = [
    ...(isFilled ? [WITHOUT_VALUES] : canTake ? [line`${take} writes the server's files over yours. If you changed some of them, or if it has to delete some, it asks first and names them.`] : []),
    ...(canKeep ? [line`${keep} leaves every file that you changed, added or deleted as it is, and takes the others from the server, unless its version is older. The next push saves yours on top of them.`] : []),
  ].join(" ") as Line;
  const buttons = [...(canSee ? [see] : []), ...(canTake ? [take] : []), ...(canKeep ? [keep] : [])];
  const choice = await vscode.window.showWarningMessage("Your files and the server differ", { modal: true, detail: [reasons(why), words].map(plain).join("\n\n") }, ...buttons);
  if (choice === see) await showDiff(context, { cwd: options.cwd, what: link?.targets ?? options.what });
  // The client asks again with the name of every file that it replaces
  if (choice === take) await doPull(context, { ...options, keep: undefined, replace: "ask" }, true);
  // At the places of the link, whatever new place was named
  if (choice === keep) await doPull(context, { ...options, what: link?.targets.slice(0, 1) ?? options.what, to: undefined, keep: true }, true);
  return true;
}

export async function pullSome(context: Context, about: unknown): Promise<void> {
  const cwd = await folderOf(about);
  if (!cwd || !(await saved(cwd))) return;
  if (about instanceof Row) {
    const place = await placeOf(about);
    if (place) await doPull(context, { cwd, what: await stillLinked(context, about, [place]) }, true);
    return;
  }
  const session = await openSession(context);
  const load = async (): Promise<Choice[]> => {
    const first = [
      pickOf(line`Everything that is linked here`, () => doPull(context, { cwd }, false)),
      pickOf(line`An address or a read link …`, async () => {
        const what = await vscode.window.showInputBox({ title: "Pull from an address", prompt: "The address of an item, a collection or a read link", ignoreFocusOut: true });
        if (what?.trim()) await doPull(context, { cwd, what: [what.trim()] }, true);
      }),
    ];
    if (!session.token) return [...first, pickOf(line`Sign in to see your library …`, () => signIn(context))];
    try {
      const [items, collections] = await Promise.all([session.api.items({}), session.api.collections()]);
      const names = new Map(collections.map((c) => [c.id, c.name]));
      return [
        ...first, separator("Items"),
        ...items.map((i) => pickOf(visible(i.name), () => doPull(context, { cwd, what: [i.id] }, true), line`${i.kind}, in ${names.get(i.collectionId) ?? "another collection"}`, visible(i.description ?? ""))),
        separator("Whole collections"),
        ...collections.map((c) => pickOf(visible(c.name), () => doPull(context, { cwd, what: [c.id] }, false), line`everything in it`)),
      ];
    } finally {
      session.api.connection.close();
    }
  };
  await choose(load(), "What do you want to pull?");
}

// ---- push

function sayPushed(context: Context, pushed: Pushed[], refused: Problem[], more: Line[] = []): void {
  const names = pushed.filter((p) => p.result !== "unchanged").map(nameOf);
  const text = [...(names.length ? [line`Saved ${listed(names)}.`] : more.length || refused.length ? [] : [line`Nothing to push.`]), ...more, ...refused.map((r) => r.line), ...waysOn(refused)];
  say(context, text.join("\n") as Line, !refused.length && !more.length);
}
async function doPush(context: Context, options: PushOptions): Promise<void> {
  try {
    const { pushed, refused } = await push(context, options);
    sayPushed(context, pushed, refused);
  } catch (error) {
    if (error instanceof PushStopped) return sayPushed(context, error.pushed, error.refused, [line`Stopped at ${error.at ?? ""}:`, error.line]);
    if (!(error instanceof Problem) || !options.what) throw error;
    const same = { cwd: options.cwd, what: options.what };
    // Without a link there is nothing to get back, and then the client names no pull
    if (error.code === "missing" && error.line.includes("lynxp pull")) return getBack(context, same, error);
    if (!(await wayOn(context, same, error))) throw error;
  }
}

/** Something without a link: a new item, or the next version of one that is on the server. */
async function pushNew(context: Context, cwd: string, { target, kind }: Checked): Promise<void> {
  const session = await openSession(context);
  if (!session.token) return doPush(context, { cwd, what: [target] });
  const load = async (): Promise<Choice[]> => {
    try {
      const [found, sameKind] = await Promise.all([session.api.collections(), session.api.items({ kind })]);
      const collections = found.filter((c) => c.mine && !c.public).sort((a, b) => Number(b.personal) - Number(a.personal));
      const items = sameKind.filter((i) => i.mine);
      return [
        ...collections.map((c) => pickOf(line`New item in ${c.name}`, () => doPush(context, { cwd, what: [target], collection: c.id }))),
        separator("The next version of"),
        ...items.map((i) => pickOf(visible(i.name), () => doPush(context, { cwd, what: [target], item: i.id }), line`version ${i.version}`, visible(i.description ?? ""))),
      ];
    } finally {
      session.api.connection.close();
    }
  };
  await choose(load(), plain(line`${target}: save it as`));
}

export async function pushSome(context: Context, about: unknown): Promise<void> {
  const cwd = await folderOf(about);
  if (!cwd || !(await saved(cwd))) return;
  if (about instanceof Row) {
    const place = await placeOf(about);
    if (place) await doPush(context, { cwd, what: await stillLinked(context, about, [place]) });
    return;
  }
  const { items, old } = await status(context, { cwd });
  const linked = new Set([...items.flatMap((i) => i.targets), ...old.flatMap((o) => [o.file, o.file.replace(/\/SKILL\.md$/, "")])]);
  const one = (found: Checked) => (linked.has(found.target) ? doPush(context, { cwd, what: [found.target] }) : pushNew(context, cwd, found));
  const found = check({ cwd, ...(about instanceof vscode.Uri && { what: [about.fsPath] }) });
  if (about instanceof vscode.Uri && found.length === 1) return one(found[0]);
  await choose([
    ...(linked.size ? [pickOf(line`Everything that is linked and changed`, () => doPush(context, { cwd }))] : []),
    ...found.map((f) => pickOf(visible(f.target), () => one(f), linked.has(f.target) ? line`${f.kind}, linked${f.changes ? ", changed" : ""}` : line`${f.kind}, not linked`, listed(f.problems))),
  ], "What do you want to push?");
}

// ---- compare

const textOf = (data: Uint8Array): string | null => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
};

const WINDOW = `${WINDOW_OF_DIFFS} server ↔ here`;
/** The server on the left, the file here on the right. */
async function showDiff(context: Context, { cwd, what }: { cwd: string; what?: string[] }, isAgain = false): Promise<void> {
  const found = await diff(context, { cwd, what });
  const session = await openSession(context);
  const pairs: { title: Line; left: vscode.Uri; right: vscode.Uri }[] = [];
  const hidden: Line[] = [];
  try {
    for (const { id, target, files, kind, version, unavailable } of found) {
      if (unavailable) continue;
      const { item, files: there } = await session.api.version(id);
      // The list of files is about another version than their text now
      if (item.version !== version) {
        if (isAgain) throw new Problem("changed_meanwhile", line`${target} got new versions on the server during the comparison. Run the command again.`);
        return await showDiff(context, { cwd, what }, true);
      }
      for (const { path, state } of files) {
        const place = kind === "skill" ? `${target}/${path}` : target;
        const old = there.find((f) => f.path === path);
        const text = old ? textOf(old.data) : "";
        if (state === "execute bit") hidden.push(line`${place}: only who can execute it differs.`);
        else if (text === null) hidden.push(line`${place}: the file on the server is not text.`);
        else pairs.push({
          title: line`${place} (server version ${item.version} ↔ here)`,
          left: documentOf(place, `${session.origin} ${id} version ${item.version}${old ? "" : ", not there"}`, text),
          right: state === "only on the server" ? documentOf(place, "not here", "") : vscode.Uri.file(join(cwd, place)),
        });
      }
    }
  } finally {
    session.api.connection.close();
  }
  if (pairs.length === 1) await vscode.commands.executeCommand("vscode.diff", pairs[0].left, pairs[0].right, plain(pairs[0].title));
  if (pairs.length > 1) await vscode.commands.executeCommand("vscode.changes", WINDOW, pairs.map(({ left, right }) => [right, left, right]));
  // The client has told which ones, and why
  const isPart = found.some((f) => f.unavailable);
  if (isPart) hidden.push(line`Not everything could be compared.`);
  if (!pairs.length && !hidden.length) hidden.push(line`No differences.`);
  if (hidden.length) say(context, hidden.join(" ") as Line, !isPart);
}

export async function compare(context: Context, about: unknown): Promise<void> {
  const cwd = await folderOf(about);
  if (!cwd || !(await saved(cwd))) return;
  await showDiff(context, { cwd, ...(about instanceof Row && { what: await stillLinked(context, about, about.item?.targets ?? [about.place]) }) });
}

/** A new login is the way on: there is none, it has ended, or it may not do this. */
const NEW_LOGIN = ["sign_in_required", "invalid_credential", "login_closed", "read_only", "out_of_scope"];
/** Only the person can do what the client says about these, partly with lynxp. */
const BY_HAND = ["usage", "names_differ"];
/** What a command could not do. A login that is missing is one button away. */
export async function report(error: unknown): Promise<void> {
  const problem = problemOf(error);
  const { code, line: why } = problem;
  // The person said no, and knows it. Or the window closes, which ends every dialog that is open
  if (code === "declined" || (error instanceof Error && error.name === "Canceled")) return;
  const text = [why, ...waysOn([problem])].join("\n") as Line;
  // A read link, or a token of the environment, stays as it is after a login
  const isLogin = NEW_LOGIN.includes(code) && (code !== "invalid_credential" || why.includes("lynxp login"));
  if (await notify("Error", text, isLogin ? "Sign In" : undefined, BY_HAND.includes(code))) await vscode.commands.executeCommand("lynxprompt.signIn");
}
