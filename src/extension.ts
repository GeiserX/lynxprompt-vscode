import * as vscode from "vscode";
import { Settings, type Context } from "lynxprompt/client";
import { tellFrom0 } from "./before";
import { compare, pullSome, pushSome, report, signIn, signOut } from "./commands";
import { documentProvider, onClosed, SCHEME, Talk } from "./ui";
import { Items } from "./view";

// VS Code starts this extension only in a folder that the person trusts, as
// `capabilities` in package.json says. So nothing here reads a tracking file of
// a folder that is not trusted.

export function activate(context: vscode.ExtensionContext): void {
  const userAgent = `lynxprompt-vscode/${context.extension.packageJSON.version}`;
  const items = new Items(userAgent);
  const view = vscode.window.createTreeView("lynxprompt.items", { treeDataProvider: items });
  items.view = view;

  let running: string | null = null;
  const command = (name: string, title: string, work: (context: Context, about: unknown) => Promise<void>) =>
    vscode.commands.registerCommand(`lynxprompt.${name}`, async (about?: unknown) => {
      if (running) return void vscode.window.showInformationMessage(`LynxPrompt: ${running} is still running.`);
      running = title;
      try {
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `LynxPrompt: ${title}` }, () =>
          work({ ui: new Talk(), settings: new Settings(), userAgent }, about));
      } catch (error) {
        void report(error);
      } finally {
        running = null;
        items.refresh();
      }
    });

  context.subscriptions.push(
    view,
    items,
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, documentProvider),
    vscode.workspace.onDidCloseTextDocument(({ uri }) => onClosed(uri)),
    command("signIn", "Sign In", signIn),
    command("signOut", "Sign Out", signOut),
    command("pull", "Pull", pullSome),
    command("push", "Push", pushSome),
    command("compare", "Compare", compare),
    vscode.commands.registerCommand("lynxprompt.refresh", () => items.refresh()),
    vscode.workspace.onDidSaveTextDocument(({ uri }) => { if (view.visible && uri.scheme === "file") items.onSaved(uri.fsPath); }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => items.refresh()),
  );
  tellFrom0(context).catch(report);
}
