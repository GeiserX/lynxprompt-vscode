import * as vscode from "vscode";
import { LynxPromptApi } from "../api";

export async function signOut(api: LynxPromptApi): Promise<void> {
  if (!api.isAuthenticated) {
    vscode.window.showInformationMessage(
      "You are not signed in to LynxPrompt."
    );
    return;
  }

  const confirm = await vscode.window.showWarningMessage(
    "Sign out of LynxPrompt?",
    { modal: true },
    "Sign Out"
  );

  if (confirm !== "Sign Out") {
    return;
  }

  // Both steps are for the same server, even if the setting changes in between
  const server = api.server;
  await api.revokeToken();
  await api.clearToken(server);
  await vscode.commands.executeCommand(
    "setContext",
    "lynxprompt.authenticated",
    api.isAuthenticated
  );

  vscode.window.showInformationMessage("Signed out of LynxPrompt.");

  // Refresh tree views to clear blueprints
  await vscode.commands.executeCommand("lynxprompt.refreshBlueprints");
}
