import * as vscode from "vscode";
import { line, Problem, type Context, type Line, type Ui } from "lynxprompt/client";

// How the shared client talks to the person: its questions as dialogs, and its
// lines in an output channel.

/**
 * Text for a window of VS Code. A notification makes a link of `[a](command:b)`,
 * and a list makes an icon of `$(a)`. Names come from a server or a repository,
 * so both are broken up. The type keeps out text that did not go through `line`.
 */
export const plain = (text: Line): string => text.replace(/\](?=\()/g, "] ").replace(/\$(?=\()/g, "$ ");

/**
 * A message of the client without its sentences about commands of lynxp: here a
 * person has buttons. The log keeps all of it. What only makes sense beside such
 * a sentence goes too: "In that folder:" before it, and "It writes …" after it.
 */
export function reasons(text: Line): Line {
  const left = text.split("\n").map((one) => {
    const kept: string[] = [];
    let isCut = false;
    // Between sentences, and never inside of a command
    for (const sentence of one.split(/(?<=[.:]) (?=[A-Z](?:[^`]*`[^`]*`)*[^`]*$)/)) {
      // "Delete it yourself, or keep it with `lynxp …`" says what to do without the command too
      const words = /^(?!Then ).*, or /.test(sentence) ? sentence.replace(/ with `lynxp [^`]*`/g, "") : sentence;
      isCut = /`(lynxp |--)/.test(words) || (isCut && words.startsWith("It "));
      if (!isCut) kept.push(words);
      else if (kept.at(-1)?.endsWith(":")) kept.pop();
    }
    return kept.join(" ");
  }).filter(Boolean);
  return (left.length ? left.join("\n") : text) as Line;
}

let output: vscode.OutputChannel | undefined;
export function log(text: Line): void {
  output ??= vscode.window.createOutputChannel("LynxPrompt");
  output.appendLine(plain(text));
}

// ---- documents that only we fill

export const SCHEME = "lynxprompt";
/** The key names what is in it, so a key never gets other content. */
const documents = new Map<string, string>();
export const documentProvider: vscode.TextDocumentContentProvider = {
  provideTextDocumentContent(uri) {
    const text = documents.get(uri.toString());
    // After a restart. An empty text would look like an empty file on the server
    if (text === undefined) throw new Error("This is no longer in memory. Run the command again.");
    return text;
  },
};
/** `path` is what the tab shows, and `key` keeps two of the same name apart. */
export function documentOf(path: string, key: string, text: string): vscode.Uri {
  const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${path}`, query: key });
  documents.set(uri.toString(), text);
  closed.delete(uri.toString());
  return uri;
}
/** How the label of our window with many diffs starts. The API does not say which documents such a tab shows. */
export const WINDOW_OF_DIFFS = "LynxPrompt:";
/** Documents that VS Code has closed, and that a tab still needed then. */
const closed = new Set<string>();
/** Forgets the text of a closed document. A tab can load it again, so what an open one needs stays until a later close. */
export function onClosed(uri: vscode.Uri): void {
  if (uri.scheme !== SCHEME) return;
  closed.add(uri.toString());
  const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
  if (tabs.some(({ label }) => label.startsWith(WINDOW_OF_DIFFS))) return;
  const needed = new Set(tabs.flatMap(({ input }) => (input instanceof vscode.TabInputText ? [input.uri] : input instanceof vscode.TabInputTextDiff ? [input.original, input.modified] : [])).map(String));
  for (const one of closed) if (!needed.has(one)) {
    closed.delete(one);
    documents.delete(one);
  }
}

// ---- questions

/** More than this does not fit into a dialog on a small screen, and the buttons would be out of sight. */
const MOST = { lines: 15, characters: 1500 };
let lists = 0;

/** True only when the person said yes. Closing the dialog is a no. */
export async function agrees(question: Line, about: Line[], yes = "Yes"): Promise<boolean> {
  const text = about.map(plain).join("\n");
  if (text.length <= MOST.characters && text.split("\n").length <= MOST.lines) {
    return (await vscode.window.showWarningMessage(plain(question), { modal: true, detail: text }, yes)) === yes;
  }
  const uri = documentOf("LynxPrompt asks.txt", String(++lists), `${plain(question)}\n\n${text}\n`);
  await vscode.window.showTextDocument(uri, { preview: false });
  try {
    const no = "No, change nothing";
    return (await vscode.window.showQuickPick([no, yes], { title: plain(question), placeHolder: "The editor shows all of it", ignoreFocusOut: true })) === yes;
  } finally {
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    await vscode.window.tabGroups.close(tabs.filter(({ input }) => input instanceof vscode.TabInputText && input.uri.toString() === uri.toString()));
  }
}

/** The talk of one command. What was told since the last question stands above the next one. */
export class Talk implements Ui {
  private readonly told: Line[] = [];
  private seen = 0;
  /** What no question has shown yet. */
  rest(): Line[] {
    const rest = this.told.slice(this.seen);
    this.seen = this.told.length;
    return rest;
  }
  tell(text: Line): void {
    this.told.push(text);
    log(text);
  }
  ask(question: Line, about: Line[]): Promise<boolean> {
    return agrees(question, [...this.rest(), ...about]);
  }
}
/** For work that nobody asked for, such as filling the view. It asks nothing, so it agrees to nothing. */
export const nobody: Ui = { ask: async () => null, tell: () => {} };

export const problemOf = (error: unknown): Problem =>
  error instanceof Problem ? error : new Problem("internal", line`LynxPrompt failed in a way that it did not expect: ${error instanceof Error ? error.message : String(error)}.`);

/** A notification that hides nothing: VS Code cuts a long one, so Details shows all of it. `isWhole` leaves the commands in, for a problem that no button solves. */
export async function notify(kind: "Information" | "Warning" | "Error", text: Line, button?: string, isWhole = false): Promise<boolean> {
  log(text);
  const choice = await vscode.window[`show${kind}Message`](plain(isWhole ? text : reasons(text)), ...(button ? [button] : []), "Details");
  if (choice === "Details") output?.show(true);
  return choice !== undefined && choice === button;
}
/**
 * Says what a command did, with what was told on the way and no question has shown.
 * A notification puts everything on one line, so lists of files stay in Details.
 */
export function say({ ui }: Context, text: Line, isGood = true): void {
  const rest = (ui instanceof Talk ? ui.rest() : []).join("\n").split("\n").filter((one) => one && !one.startsWith("  ")).map((one) => one.replace(/:$/, "."));
  void notify(isGood ? "Information" : "Warning", [text, ...rest].join("\n") as Line);
}
