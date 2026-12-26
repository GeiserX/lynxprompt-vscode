import { join, sep } from "node:path";
import * as vscode from "vscode";
import { line, projectFolder, Settings, status, visible, type Context, type ItemStatus, type Line, type Status } from "lynxprompt/client";
import { nobody, plain, problemOf } from "./ui";

// The one view: what is linked in the open folders, and how it stands.

/** One line of the view: a linked item, or a link of 4.x that waits for the person. */
export class Row extends vscode.TreeItem {
  constructor(readonly folder: string, label: Line, readonly item: ItemStatus | null, readonly place: string) { super(plain(label)); }
}
/** Where the client keeps the links of a project. */
export const TRACKING = ".lynxprompt/items.json";
/** Whether a path is a place, or lies in it. */
export const isAt = (path: string, place: string): boolean => path === place || path.startsWith(place + sep);

/** The open folders that are on a disk. The client works with no other ones. */
export const openFolders = (): vscode.WorkspaceFolder[] => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file");

class Folder extends vscode.TreeItem {
  constructor(readonly path: string, name: string) { super(plain(visible(name)), vscode.TreeItemCollapsibleState.Expanded); }
}

function stateOf({ local, server, currentVersion, version }: ItemStatus): string {
  const states: string[] = [];
  if (local === "copies differ") states.push("the copies differ");
  else if (local !== "unchanged") states.push(local === "missing" ? "gone here" : "changed here");
  if (server === "newer") states.push(`version ${currentVersion} on the server`);
  if (server === "older") states.push(`only version ${currentVersion} on the server`);
  if (server === "gone") states.push("not shown by the server");
  return states.join(", ") || `version ${version}`;
}
function rowOf(folder: string, item: ItemStatus): Row {
  const row = new Row(folder, visible(item.name ?? item.targets[0]), item, item.targets[0]);
  row.description = stateOf(item);
  row.tooltip = [visible(item.kind), ...item.targets.map(visible), ...item.files.map((f) => line`${f.path} (${f.state})`), ...item.notes].map(plain).join("\n");
  row.iconPath = new vscode.ThemeIcon(item.clean ? "check" : item.server === "gone" ? "question" : item.local !== "unchanged" ? "edit" : "cloud-download");
  row.contextValue = item.server === "gone" ? "gone" : "linked";
  return row;
}
function oldRowOf(folder: string, { file, note }: Status["old"][number]): Row {
  const row = new Row(folder, visible(file), null, file);
  row.description = "linked by version 4";
  row.tooltip = plain(note);
  row.iconPath = new vscode.ThemeIcon("history");
  row.contextValue = "linked";
  return row;
}

export class Items implements vscode.TreeDataProvider<vscode.TreeItem> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  view: vscode.TreeView<vscode.TreeItem> | undefined;
  /** For each open folder, the files that the view tells about. */
  private readonly places = new Map<string, string[]>();
  /** For each open folder, why it shows nothing. */
  private readonly errors = new Map<string, string>();
  private soon: NodeJS.Timeout | undefined;
  constructor(private readonly userAgent: string) {}

  refresh(): void {
    clearTimeout(this.soon);
    this.changed.fire();
  }
  /** After a save. Each look asks the server, so other files count for nothing, and several saves in a row for one look. */
  onSaved(path: string): void {
    if (![...this.places.values()].flat().some((place) => isAt(path, place))) return;
    clearTimeout(this.soon);
    this.soon = setTimeout(() => this.refresh(), 500);
  }
  dispose(): void { clearTimeout(this.soon); }
  getTreeItem(row: vscode.TreeItem): vscode.TreeItem { return row; }

  async getChildren(parent?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
    const folders = openFolders();
    if (parent instanceof Folder) return this.rows(parent.path);
    this.errors.clear();
    this.tell();
    if (folders.length === 1) return this.rows(folders[0].uri.fsPath);
    return folders.map((f) => new Folder(f.uri.fsPath, f.name));
  }

  private tell(): void {
    if (this.view) this.view.message = [...new Set(this.errors.values())].join("\n") || undefined;
  }
  private async rows(path: string): Promise<Row[]> {
    const context: Context = { ui: nobody, settings: new Settings(), userAgent: this.userAgent };
    try {
      const folder = projectFolder(path);
      // When the server cannot be reached, the places of the last look stay
      if (!this.places.has(path)) this.places.set(path, [join(folder, TRACKING)]);
      const now = await status(context, { cwd: folder });
      this.places.set(path, [TRACKING, ...now.items.flatMap((i) => i.targets), ...now.old.map((o) => o.file)].map((place) => join(folder, place)));
      // The title, because VS Code shows no description when a container has one view
      if (this.view) this.view.title = plain(line`${now.server.replace(/^https:\/\//, "")}${now.signedIn ? "" : ", not signed in"}`);
      await vscode.commands.executeCommand("setContext", "lynxprompt.signedIn", now.signedIn);
      this.errors.delete(path);
      return [...now.items.map((item) => rowOf(folder, item)), ...now.old.map((old) => oldRowOf(folder, old))];
    } catch (error) {
      this.errors.set(path, plain(problemOf(error).line));
      return [];
    } finally {
      this.tell();
    }
  }
}
