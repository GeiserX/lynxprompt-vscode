import * as vscode from "vscode";
import { line, listed, type Line } from "lynxprompt/client";
import { log, notify } from "./ui";

// What 0.x kept in the editor: a login per server, links, and four settings.
// Version 5 uses none of it. The person hears once what became of it.

const TOKEN = "lynxprompt.token";
const LINKS = "lynxprompt.linkMappings";
const SAID = "lynxprompt.settingsOf0";
const SETTINGS = ["apiUrl", "autoDetectConfigFiles", "watchFileChanges", "showStatusBar"];

/** What the person set for all of their folders. A value of a workspace never counts. */
const settingOf = (name: string): unknown => vscode.workspace.getConfiguration("lynxprompt").inspect(name)?.globalValue;
/** The server of 0.x, as a proposal for the first sign-in. */
export const oldServer = (): string | undefined => {
  const value = settingOf("apiUrl");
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
  const clear: (() => Thenable<unknown>)[] = [];

  const keys = await oldLogins(secrets);
  if (keys.length) {
    const servers = keys.filter((key) => key !== TOKEN).map((key) => key.slice(TOKEN.length + 1));
    say.push(line`Sign in once again: this version shares its login with lynxp. It removes the old login from this editor, but that login still counts on the server${servers.length ? line` until you revoke it at ${listed(servers.map((s) => `${s}/settings`))}` : ""}.`);
    clear.push(...keys.map((key) => () => secrets.delete(key)));
  }

  const old = Object.values(workspaceState.get<Record<string, { localPath?: unknown; blueprintId?: unknown; server?: unknown }>>(LINKS) ?? {}).filter((link) => typeof link?.localPath === "string");
  const links = old.map((link) => link.localPath as string);
  // Only the log has room for it. After this start nothing else knows which item a file had
  for (const { localPath, blueprintId, server } of old) if (typeof blueprintId === "string") log(line`${localPath as string} was linked to the item ${blueprintId}${typeof server === "string" ? line` at ${server}` : ""}.`);
  if (links.length) say.push(line`Links of the old version are not used any more, because they do not say which version a file came from. To link a file again, push it and choose its item: ${listed(links)}.`);
  clear.push(() => workspaceState.update(LINKS, undefined));

  if (!globalState.get(SAID) && SETTINGS.some((name) => settingOf(name) !== undefined)) {
    say.push(line`The settings of the old version have no effect any more. The server is chosen when you sign in.`);
    clear.push(() => globalState.update(SAID, true));
  }

  // The notice comes before the first step. So when a step fails, the next start says it again, and nothing is removed without a word
  const notice = say.length ? notify("Warning", [line`LynxPrompt 5 is new.`, ...say].join("\n") as Line, "Sign In") : Promise.resolve(false);
  // One step that fails does not stop the others
  const cleared = Promise.allSettled(clear.map(async (step) => step())).then((steps) => {
    for (const step of steps) if (step.status === "rejected") throw step.reason;
  });
  await Promise.all([cleared, notice.then((yes) => (yes ? vscode.commands.executeCommand("lynxprompt.signIn") : undefined))]);
}
