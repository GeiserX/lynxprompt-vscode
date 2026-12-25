import * as vscode from "vscode";
import * as crypto from "crypto";
import * as path from "path";
import {
  Blueprint,
  BlueprintListItem,
  BlueprintListResponse,
  CreateBlueprintRequest,
  UpdateBlueprintRequest,
  UserInfo,
  UserResponse,
  DeviceAuthInitResponse,
  DeviceAuthPollResponse,
  ApiError,
  HierarchyListItem,
} from "./types";
import { DEFAULT_BASE_URL, getBaseUrl, resolveBaseUrl } from "./utils/baseUrl";

/** A non-2xx answer from the API, with its HTTP status. */
export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * A PKCE pair for sign-in: the verifier stays in this process and only its
 * SHA-256 (the challenge) goes into the session the browser URL names, so
 * the session id alone is not enough to collect the token.
 */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/**
 * Secret storage key of the sign-in. Earlier versions kept one token under
 * this exact key; now each server's token has its own key, ending in the
 * origin that issued it.
 */
export const TOKEN_KEY = "lynxprompt.token";

function tokenKey(server: string): string {
  return `${TOKEN_KEY}:${server}`;
}

/** Origin of the configured server, or undefined when the setting is unusable. */
function currentServer(): string | undefined {
  try {
    return new URL(getBaseUrl()).origin;
  } catch {
    return undefined;
  }
}

export class LynxPromptApi {
  /** The loaded token and the origin of the server that issued it. */
  private _login: { token: string; server: string } | undefined;

  constructor(private readonly _secretStorage: vscode.SecretStorage) {}

  /** The token for the configured server; never one another server issued. */
  get token(): string | undefined {
    return this._login?.server === currentServer() ? this._login?.token : undefined;
  }

  async loadToken(): Promise<string | undefined> {
    await this.migrateSharedToken();
    const server = currentServer();
    const token = server ? await this._secretStorage.get(tokenKey(server)) : undefined;
    // The setting can change during the read; that change starts its own load
    if (server === currentServer()) {
      this._login = server && token ? { token, server } : undefined;
    }
    return this.token;
  }

  /** Store the token of `server`, the origin that issued it. */
  async setToken(token: string, server = new URL(getBaseUrl()).origin): Promise<void> {
    this._login = { token, server };
    await this._secretStorage.store(tokenKey(server), token);
  }

  async clearToken(server = currentServer()): Promise<void> {
    if (!server) {
      return;
    }
    if (this._login?.server === server) {
      this._login = undefined;
    }
    await this._secretStorage.delete(tokenKey(server));
  }

  get isAuthenticated(): boolean {
    return !!this.token;
  }

  /**
   * Move the one token earlier versions stored to the key of its server. That
   * is known only when nothing names a server other than the official one.
   * Otherwise the token is dropped and the user signs in again.
   */
  private async migrateSharedToken(): Promise<void> {
    const token = await this._secretStorage.get(TOKEN_KEY);
    if (token === undefined) {
      return;
    }
    const official = tokenKey(DEFAULT_BASE_URL);
    const known =
      currentServer() === DEFAULT_BASE_URL && !(await workspaceNamesOtherServer());
    if (known && token && !(await this._secretStorage.get(official))) {
      await this._secretStorage.store(official, token);
    }
    await this._secretStorage.delete(TOKEN_KEY);
    if (!known && token) {
      void vscode.window
        .showWarningMessage(
          "LynxPrompt now keeps one sign-in per server. Please sign in again.",
          "Sign In"
        )
        .then((choice) => {
          if (choice === "Sign In") {
            void vscode.commands.executeCommand("lynxprompt.signIn");
          }
        });
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    authenticated = true,
    extraHeaders: Record<string, string> = {}
  ): Promise<T> {
    const baseUrl = getBaseUrl();
    const server = new URL(baseUrl).origin;
    const url = `${baseUrl}${path}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "lynxprompt-vscode/0.1.0",
      ...extraHeaders,
    };

    if (authenticated) {
      if (!this.token) {
        throw new Error("Not authenticated. Please sign in first.");
      }
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    const options: RequestInit = {
      method,
      headers,
      // The token, the sign-in verifier and the body are for this server only
      redirect: "manual",
    };

    if (body !== undefined) {
      options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);

    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      const location = response.headers?.get("location");
      throw new Error(
        `${server} redirects to ${location || "another address"}. If the server moved, set lynxprompt.apiUrl to its new address.`
      );
    }

    if (!response.ok) {
      let errorMessage: string;
      try {
        const errorBody = (await response.json()) as ApiError;
        errorMessage = errorBody.error || errorBody.details || response.statusText;
      } catch {
        errorMessage = response.statusText;
      }

      if (response.status === 401) {
        await this.clearToken(server);
        await vscode.commands.executeCommand(
          "setContext",
          "lynxprompt.authenticated",
          this.isAuthenticated
        );
        throw new Error("Authentication expired. Please sign in again.");
      }

      throw new ApiRequestError(
        `API error (${response.status}): ${errorMessage}`,
        response.status
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  // Auth endpoints
  async initDeviceAuth(codeChallenge: string): Promise<DeviceAuthInitResponse> {
    return this.request<DeviceAuthInitResponse>(
      "POST",
      "/api/cli-auth/init",
      { code_challenge: codeChallenge },
      false
    );
  }

  async pollDeviceAuth(
    sessionId: string,
    verifier: string
  ): Promise<DeviceAuthPollResponse> {
    return this.request<DeviceAuthPollResponse>(
      "GET",
      `/api/cli-auth/poll?session=${encodeURIComponent(sessionId)}`,
      undefined,
      false,
      { "X-CLI-Verifier": verifier }
    );
  }

  /**
   * Revoke the stored token on the server, so signing out ends it there too.
   * Best effort: sign-out clears the local copy whatever this returns.
   */
  async revokeToken(): Promise<void> {
    const token = this.token;
    if (!token) {
      return;
    }
    try {
      // Direct fetch with a timeout: an unreachable server must not hold up sign-out
      await fetch(`${getBaseUrl()}/api/cli-auth/revoke`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      // Offline, or the token is already invalid
    }
  }

  // User endpoints
  async getUser(): Promise<UserInfo> {
    const { user } = await this.request<UserResponse>("GET", "/api/v1/user");
    return user;
  }

  // Blueprint endpoints
  async listBlueprints(
    limit = 100,
    offset = 0,
    visibility?: string
  ): Promise<BlueprintListResponse> {
    let path = `/api/v1/blueprints?limit=${limit}&offset=${offset}`;
    if (visibility) {
      path += `&visibility=${encodeURIComponent(visibility)}`;
    }
    return this.request<BlueprintListResponse>("GET", path);
  }

  /** Every blueprint of the user, following has_more (the server caps a page at 100). */
  async listAllBlueprints(): Promise<BlueprintListItem[]> {
    const all: BlueprintListItem[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const page = await this.listBlueprints(limit, offset);
      all.push(...page.blueprints);
      if (!page.has_more || page.blueprints.length === 0) {
        return all;
      }
    }
  }

  async getBlueprint(id: string): Promise<Blueprint> {
    const response = await this.request<{ blueprint: Blueprint }>("GET", `/api/v1/blueprints/${encodeURIComponent(id)}`);
    return response.blueprint;
  }

  async createBlueprint(data: CreateBlueprintRequest): Promise<Blueprint> {
    const response = await this.request<{ blueprint: Blueprint }>("POST", "/api/v1/blueprints", data);
    return response.blueprint;
  }

  async updateBlueprint(
    id: string,
    data: UpdateBlueprintRequest
  ): Promise<Blueprint> {
    const response = await this.request<{ blueprint: Blueprint }>(
      "PUT",
      `/api/v1/blueprints/${encodeURIComponent(id)}`,
      data
    );
    return response.blueprint;
  }

  // Hierarchy endpoints

  /** Every hierarchy of the user, following has_more (the server caps a page at 100). */
  async listAllHierarchies(): Promise<HierarchyListItem[]> {
    const all: HierarchyListItem[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const page = await this.request<{ hierarchies: HierarchyListItem[]; has_more?: boolean }>(
        "GET",
        `/api/v1/hierarchies?limit=${limit}&offset=${offset}`
      );
      all.push(...page.hierarchies);
      if (!page.has_more || page.hierarchies.length === 0) {
        return all;
      }
    }
  }

  /** The hierarchy with this repository_root, created when missing. */
  async ensureHierarchy(name: string, repositoryRoot: string): Promise<HierarchyListItem> {
    const response = await this.request<{ hierarchy: HierarchyListItem }>(
      "POST",
      "/api/v1/hierarchies",
      { name, repository_root: repositoryRoot }
    );
    return response.hierarchy;
  }

  async deleteBlueprint(id: string): Promise<void> {
    return this.request<void>(
      "DELETE",
      `/api/v1/blueprints/${encodeURIComponent(id)}`
    );
  }
}

/**
 * Whether the open workspace sets lynxprompt.apiUrl to a server other than the
 * official one. Earlier versions followed that value, so their token may come
 * from there. VS Code no longer reports it, hence the look at the files.
 */
async function workspaceNamesOtherServer(): Promise<boolean> {
  const files = (vscode.workspace.workspaceFolders ?? []).map((folder) =>
    vscode.Uri.file(path.join(folder.uri.fsPath, ".vscode", "settings.json"))
  );
  if (vscode.workspace.workspaceFile) {
    files.push(vscode.workspace.workspaceFile);
  }
  for (const file of files) {
    let text: string;
    try {
      text = Buffer.from(await vscode.workspace.fs.readFile(file)).toString("utf-8");
    } catch {
      continue;
    }
    for (const [, value] of text.matchAll(/"lynxprompt\.apiUrl"\s*:\s*"([^"]*)"/g)) {
      try {
        if (resolveBaseUrl(value) !== DEFAULT_BASE_URL) {
          return true;
        }
      } catch {
        return true;
      }
    }
  }
  return false;
}
