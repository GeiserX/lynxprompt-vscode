import { vi } from "vitest";

// The part of the editor that the extension uses. The tests say what a person
// answers. tests/editor runs the same code in the real one.

export class Uri {
  constructor(readonly scheme: string, readonly path: string, readonly query = "") {}
  get fsPath() { return this.path; }
  toString() { return `${this.scheme}:${this.path}?${this.query}`; }
  static file(path: string) { return new Uri("file", path); }
  static from(v: { scheme: string; path: string; query?: string }) { return new Uri(v.scheme, v.path, v.query); }
  static parse(text: string) { return new Uri(text.split(":")[0], text.slice(text.indexOf(":") + 1)); }
}
export class TreeItem { constructor(readonly label: string, readonly collapsibleState = 0) {} }
export class ThemeIcon { constructor(readonly id: string) {} }
export class TabInputText { constructor(readonly uri: Uri) {} }
export class TabInputTextDiff { constructor(readonly original: Uri, readonly modified: Uri) {} }
export class EventEmitter { listeners: (() => void)[] = []; event = (l: () => void) => { this.listeners.push(l); }; fire() { this.listeners.forEach((l) => l()); } }
export enum TreeItemCollapsibleState { None, Collapsed, Expanded }
export enum QuickPickItemKind { Separator = -1, Default = 0 }
export enum ProgressLocation { Window = 10, Notification = 15 }

const nothing = () => vi.fn(async (..._: any[]): Promise<any> => undefined);
export const lines: string[] = [];
export const channel = { appendLine: (text: string) => { lines.push(text); }, show: vi.fn() };
export const cancel: { now?: () => void } = {};
export const window = {
  showInformationMessage: nothing(), showWarningMessage: nothing(), showErrorMessage: nothing(), showQuickPick: nothing(), showInputBox: nothing(), showTextDocument: nothing(), showWorkspaceFolderPick: nothing(),
  createOutputChannel: () => channel,
  createTreeView: vi.fn(() => ({ visible: true })),
  withProgress: vi.fn((_: unknown, work: any) => work({ report: vi.fn() }, { onCancellationRequested: (l: () => void) => { cancel.now = l; } })),
  tabGroups: { all: [] as { tabs: { label: string; input: unknown }[] }[], close: nothing() },
};
export const registered = new Map<string, (...args: any[]) => any>();
export const commands = { executeCommand: nothing(), registerCommand: vi.fn((name: string, work: any) => { registered.set(name, work); }) };
export const settings: Record<string, { globalValue?: unknown; workspaceValue?: unknown }> = {};
export const saves: ((document: { uri: Uri }) => void)[] = [];
export const closes: ((document: { uri: Uri }) => void)[] = [];
export const folderChanges: (() => void)[] = [];
export const workspace = {
  workspaceFolders: undefined as { name: string; uri: Uri }[] | undefined,
  textDocuments: [] as { isDirty: boolean; uri: Uri; save: () => Promise<boolean> }[],
  getConfiguration: () => ({ inspect: (name: string) => settings[name] }),
  getWorkspaceFolder: (uri: Uri) => workspace.workspaceFolders?.find((f) => uri.path.startsWith(f.uri.path)),
  registerTextDocumentContentProvider: vi.fn(), onDidCloseTextDocument: (l: (document: { uri: Uri }) => void) => { closes.push(l); }, onDidSaveTextDocument: (l: (document: { uri: Uri }) => void) => { saves.push(l); }, onDidChangeWorkspaceFolders: (l: () => void) => { folderChanges.push(l); },
};
export const env = { clipboard: { writeText: nothing() }, openExternal: vi.fn(async () => true) };

export function reset(): void {
  for (const group of [window, commands, env, env.clipboard, window.tabGroups]) for (const one of Object.values(group)) if (vi.isMockFunction(one)) one.mockClear();
  for (const one of [window.showInformationMessage, window.showWarningMessage, window.showErrorMessage, window.showQuickPick, window.showInputBox, window.showWorkspaceFolderPick]) one.mockReset().mockResolvedValue(undefined);
  lines.length = 0;
  workspace.workspaceFolders = undefined;
  workspace.textDocuments = [];
  window.tabGroups.all = [];
  Object.keys(settings).forEach((name) => delete settings[name]);
}
