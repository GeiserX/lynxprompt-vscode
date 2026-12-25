import * as vscode from "vscode";
import { line, listed, type Line } from "lynxprompt/client";
import { notify } from "./ui";

// What 0.x kept in the editor: a login per server, links, and four settings.
// Version 5 uses none of it. The person hears once what became of it.

const TOKEN = "lynxprompt.token";
const LINKS = "lynxprompt.linkMappings";
const SAID = "lynxprompt.settingsOf0";
const SETTINGS = ["apiUrl", "autoDetectConfigFiles", "watchFileChanges", "showStatusBar"];

/** What the person set for all of their folders. A value of a workspace never counts. */
const set = (name: string): unknown => vscode.workspace.getConfiguration("lynxprompt").inspect(name)?.globalValue;
/** The server of 0.x, as a proposal for the first sign-in. */
export const oldServer = (): string | undefined => {
  const value = set("apiUrl");
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
};

/** VS Code can lose a name from its list of secrets while the secret is still there. So the names that 0.x used most are asked for too. */
async function oldLogins(secrets: vscode.SecretStorage): Promise<string[]> {
  const named = (await secrets.keys()).filter((key) => key === TOKEN || key.startsWith(`${TOKEN}:`));
  const server = oldServer() ?? "";
  const likely = [TOKEN, `${TOKEN}:https://lynxprompt.com`, ...(URL.canParse(server) ? [`${TOKEN}:${new URL(server).origin}`] : [])];
  const found: string[] = [];
  for (const key of new Set([...named, ...likely])) if (named.includes(key) || (await secrets.get(key)) !== undefined) found.push(key);
  return found;
}

export async function tellFrom0(context: vscode.ExtensionContext): Promise<void> {
  const { secrets, workspaceState, globalState } = context;
  const say: Line[] = [];

  const keys = await oldLogins(secrets);
  if (keys.length) {
    const servers = keys.filter((key) => key !== TOKEN).map((key) => key.slice(TOKEN.length + 1));
    say.push(line`Sign in once again: this version shares its login with lynxp. The old login was removed from this editor and still counts on the server${servers.length ? line` until you revoke it at ${listed(servers.map((s) => `${s}/settings`))}` : ""}.`);
    for (const key of keys) await secrets.delete(key);
  }

  const links = Object.values(workspaceState.get<Record<string, { localPath?: unknown }>>(LINKS) ?? {}).map((link) => link?.localPath).filter((path) => typeof path === "string");
  if (links.length) say.push(line`Links of the old version are not used any more, because they do not say which version a file came from. To link a file again, push it and choose its item: ${listed(links)}.`);
  await workspaceState.update(LINKS, undefined);

  if (!globalState.get(SAID) && SETTINGS.some((name) => set(name) !== undefined)) {
    say.push(line`The settings of the old version have no effect any more. The server is chosen when you sign in.`);
    await globalState.update(SAID, true);
  }

  if (!say.length) return;
  if (await notify("Warning", [line`LynxPrompt 5 is new.`, ...say].join("\n") as Line, "Sign In")) await vscode.commands.executeCommand("lynxprompt.signIn");
}
