import * as vscode from "vscode";
import { LynxPromptApi, createPkcePair } from "./api";
import { getBaseUrl } from "./utils/baseUrl";

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_DURATION_MS = 300_000; // 5 minutes

export async function performDeviceAuth(api: LynxPromptApi): Promise<boolean> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "LynxPrompt: Signing in...",
      cancellable: true,
    },
    async (progress, cancellationToken) => {
      try {
        progress.report({ message: "Initiating device authentication..." });

        const pkce = createPkcePair();
        // The whole sign-in stays with this server, even if the setting changes
        const baseUrl = getBaseUrl();
        const server = new URL(baseUrl).origin;
        const initResponse = await api.initDeviceAuth(pkce.challenge);
        const authUrl = checkedAuthUrl(initResponse.auth_url, server);

        // Open browser for user to sign in
        const opened = await vscode.env.openExternal(
          vscode.Uri.parse(authUrl)
        );
        if (!opened) {
          vscode.window.showErrorMessage(
            "Failed to open browser. Please visit: " + authUrl
          );
        }

        progress.report({
          message: "Waiting for browser authentication...",
        });

        // Poll for completion
        const startTime = Date.now();
        while (
          !cancellationToken.isCancellationRequested &&
          Date.now() - startTime < MAX_POLL_DURATION_MS
        ) {
          await sleep(POLL_INTERVAL_MS);

          if (getBaseUrl() !== baseUrl) {
            throw new Error(
              "lynxprompt.apiUrl changed during sign-in. Please sign in again."
            );
          }

          const pollResponse = await api.pollDeviceAuth(
            initResponse.session_id,
            pkce.verifier
          );

          if (pollResponse.status === "completed" && pollResponse.token) {
            await api.setToken(pollResponse.token, server);
            return api.token === pollResponse.token;
          }

          if (pollResponse.status === "expired") {
            vscode.window.showErrorMessage(
              "Authentication session expired. Please try again."
            );
            return false;
          }

          // status === "pending" -- continue polling
        }

        if (cancellationToken.isCancellationRequested) {
          vscode.window.showInformationMessage(
            "LynxPrompt sign-in cancelled."
          );
        } else {
          vscode.window.showErrorMessage(
            "Authentication timed out. Please try again."
          );
        }

        return false;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        vscode.window.showErrorMessage(
          `LynxPrompt sign-in failed: ${message}`
        );
        return false;
      }
    }
  );
}

/**
 * The sign-in page the server names, when it is a web page of that same
 * server. Returned as the parsed URL's own text, so the browser gets exactly
 * the address that was checked.
 */
function checkedAuthUrl(raw: string, server: string): string {
  let url: URL | undefined;
  try {
    url = new URL(raw);
  } catch {
    // Reported below
  }
  if (
    !url ||
    !/^https?:$/.test(url.protocol) ||
    url.origin !== server ||
    url.username ||
    url.password
  ) {
    throw new Error(
      `${server} sent a sign-in address that is not a plain page of that server (${url?.origin ?? "not a URL"}). If your server uses another address, set lynxprompt.apiUrl to it.`
    );
  }
  return url.href;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
