import * as vscode from "vscode";
import * as path from "path";
import { LynxPromptApi } from "../api";
import { BlueprintTreeItem } from "../views/blueprintTree";
import { LinkMapping } from "../types";
import { blueprintTypeToPath, resolveInside } from "../utils/fileMapping";
import { isLinkTo } from "../utils/links";
import { computeFileChecksum } from "../utils/configDetector";
import { canRunCommands, isReservedPath, realDestination } from "../utils/pullTarget";
import { cloudDocument } from "./diff";

export async function pullBlueprint(
  api: LynxPromptApi,
  linkMappings: Map<string, LinkMapping>,
  item?: BlueprintTreeItem
): Promise<void> {
  if (!api.isAuthenticated) {
    vscode.window.showErrorMessage("Please sign in to LynxPrompt first.");
    return;
  }

  const server = api.server;
  let blueprintId: string;
  // The local file this blueprint is linked to: the pull compares the cloud
  // version with it, so a cloud change is never hidden behind the old file
  let linkedPath: string | undefined;

  if (item instanceof BlueprintTreeItem) {
    blueprintId = item.blueprint.id;

    // Check if this blueprint is already linked to a local file
    const existingPath = findLocalPathForBlueprint(linkMappings, blueprintId, server);
    if (existingPath) {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.file(existingPath));
        linkedPath = existingPath;
      } catch {
        // File was deleted — remove stale mapping, proceed with pull
        linkMappings.delete(existingPath);
      }
    }
  } else {
    // Prompt the user to pick a blueprint
    const blueprints = await api.listAllBlueprints();
    if (blueprints.length === 0) {
      vscode.window.showInformationMessage(
        "You have no blueprints. Create one at lynxprompt.com"
      );
      return;
    }

    const picked = await vscode.window.showQuickPick(
      blueprints.map((bp) => ({
        label: bp.name,
        description: `${bp.type} - ${bp.visibility.toLowerCase()}`,
        detail: bp.description || undefined,
        blueprintId: bp.id,
      })),
      {
        placeHolder: "Select a blueprint to pull",
        matchOnDescription: true,
        matchOnDetail: true,
      }
    );

    if (!picked) {
      return;
    }
    blueprintId = picked.blueprintId;
  }

  // Fetch full blueprint content
  const blueprint = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Fetching blueprint...",
    },
    async () => {
      api.requireServer(server);
      return api.getBlueprint(blueprintId);
    }
  );

  // Determine workspace folder
  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (!workspaceFolders || workspaceFolders.length === 0) {
    vscode.window.showErrorMessage(
      "No workspace folder open. Open a folder first."
    );
    return;
  }

  let targetFolder: vscode.WorkspaceFolder;
  const linkedFolder = linkedPath
    ? vscode.workspace.getWorkspaceFolder(vscode.Uri.file(linkedPath))
    : undefined;
  if (linkedFolder) {
    targetFolder = linkedFolder;
  } else if (workspaceFolders.length === 1) {
    targetFolder = workspaceFolders[0];
  } else {
    const picked = await vscode.window.showWorkspaceFolderPick({
      placeHolder: "Select target workspace folder",
    });
    if (!picked) {
      return;
    }
    targetFolder = picked;
  }

  // Compute target path: the linked file, else repository_path if set,
  // otherwise derive from type
  const root = targetFolder.uri.fsPath;
  const relativePath = linkedPath
    ? path.relative(root, linkedPath)
    : await clineRulesPath(
        root,
        blueprint.repository_path ||
          blueprintTypeToPath(blueprint.type, blueprint.name, blueprint.content)
      );
  const inside = resolveInside(root, relativePath);
  const absolutePath = inside && (linkedPath ?? inside);
  // The same file with symbolic links followed: the checks below apply to
  // where the write lands, not only to the path the blueprint names
  const realRoot = await realDestination(root);
  const realPath = absolutePath && (await realDestination(absolutePath));
  const realRelativePath =
    realRoot && realPath ? path.relative(realRoot, realPath) : undefined;
  if (!absolutePath || !realRoot || !realRelativePath || !resolveInside(realRoot, realRelativePath)) {
    vscode.window.showErrorMessage(
      `Blueprint "${blueprint.name}" points outside the workspace (${relativePath}); nothing was written.`
    );
    return;
  }
  if (
    isReservedPath(root, relativePath) ||
    isReservedPath(realRoot, realRelativePath)
  ) {
    vscode.window.showErrorMessage(
      `Blueprint "${blueprint.name}" is for ${JSON.stringify(relativePath)}, a path LynxPrompt never writes; nothing was written.`
    );
    return;
  }
  const targetUri = vscode.Uri.file(absolutePath);

  // Check if file already exists
  let fileExists = false;
  try {
    await vscode.workspace.fs.stat(targetUri);
    fileExists = true;
  } catch {
    // File doesn't exist
  }

  if (fileExists) {
    const existingContent = await vscode.workspace.fs.readFile(targetUri);
    const existingText = Buffer.from(existingContent).toString("utf-8");

    if (existingText === blueprint.content) {
      // Already up to date — update mapping with local checksum and open
      const localChecksum = await computeFileChecksum(targetUri);
      updateLinkMapping(linkMappings, absolutePath, blueprint.id, localChecksum, blueprint.content_checksum, server);
      const doc = await vscode.workspace.openTextDocument(targetUri);
      await vscode.window.showTextDocument(doc);
      vscode.window.showInformationMessage(
        `${relativePath} is already up to date.`
      );
      return;
    }

    const choice = await vscode.window.showWarningMessage(
      `${relativePath} already exists and differs from the cloud version. Overwrite?`,
      { modal: false },
      "Overwrite",
      "Show Diff",
      "Cancel"
    );

    if (choice === "Show Diff") {
      await vscode.commands.executeCommand(
        "vscode.diff",
        targetUri,
        cloudDocument(blueprint, path.extname(relativePath) || ".md"),
        `${relativePath} (Local) <-> ${blueprint.name} (Cloud)`
      );

      const overwrite = await vscode.window.showWarningMessage(
        `Overwrite local ${relativePath} with cloud version?`,
        "Overwrite",
        "Cancel"
      );

      if (overwrite !== "Overwrite") {
        return;
      }
    } else if (choice !== "Overwrite") {
      return;
    }
  }

  if (
    canRunCommands(relativePath, blueprint.content) ||
    canRunCommands(realRelativePath, blueprint.content)
  ) {
    const linkNote =
      path.normalize(relativePath) === realRelativePath ? "" : ` (a link to ${realRelativePath})`;
    const choice = await vscode.window.showWarningMessage(
      `Write ${relativePath}${linkNote}? This file can run commands on your computer.`,
      {
        modal: true,
        detail: `It comes from the blueprint "${blueprint.name}". Tools that load it can start the programs it names. Write it only if you trust its author.`,
      },
      "Write File"
    );
    if (choice !== "Write File") {
      return;
    }
  }

  // The answers above were for this destination, so it must still be the same
  const isUnmoved = async () => (await realDestination(absolutePath)) === realPath;
  let approved = await isUnmoved();
  if (approved) {
    await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(absolutePath)));
    approved = await isUnmoved();
  }
  if (!approved) {
    vscode.window.showErrorMessage(
      `${relativePath} now leads to another place; nothing was written. Please pull again.`
    );
    return;
  }

  // Write file
  const content = Buffer.from(blueprint.content, "utf-8");
  await vscode.workspace.fs.writeFile(targetUri, content);

  // Update link mapping with local checksum (matches what configDetector computes)
  const localChecksum = await computeFileChecksum(targetUri);
  updateLinkMapping(linkMappings, absolutePath, blueprint.id, localChecksum, blueprint.content_checksum, server);

  // Open the pulled file
  const doc = await vscode.workspace.openTextDocument(targetUri);
  await vscode.window.showTextDocument(doc);

  vscode.window.showInformationMessage(
    `Blueprint "${blueprint.name}" pulled to ${relativePath}`
  );

  // Refresh local files tree
  await vscode.commands.executeCommand("lynxprompt.refreshLocalFiles");
}

/**
 * Cline reads a legacy .clinerules FILE or a .clinerules/ folder, and both
 * cannot exist at once: with the file present, a .clinerules/ rule goes to
 * .cline/rules/ instead, as `lynxp pull` does.
 */
async function clineRulesPath(root: string, file: string): Promise<string> {
  const parts = file.replace(/\\/g, "/").split("/");
  if (parts.length < 2 || parts[0] !== ".clinerules") {
    return file;
  }
  try {
    const stat = await vscode.workspace.fs.stat(vscode.Uri.file(path.join(root, ".clinerules")));
    if (stat.type !== vscode.FileType.File) {
      return file;
    }
  } catch {
    return file;
  }
  return [".cline", "rules", ...parts.slice(1)].join("/");
}

function findLocalPathForBlueprint(
  linkMappings: Map<string, LinkMapping>,
  blueprintId: string,
  server: string | undefined
): string | undefined {
  for (const [localPath, mapping] of linkMappings) {
    if (mapping.blueprintId === blueprintId && isLinkTo(server, mapping)) {
      return localPath;
    }
  }
  return undefined;
}

function updateLinkMapping(
  linkMappings: Map<string, LinkMapping>,
  localPath: string,
  blueprintId: string,
  checksum: string,
  remoteChecksum: string,
  server: string | undefined
): void {
  linkMappings.set(localPath, {
    localPath,
    blueprintId,
    lastChecksum: checksum,
    remoteChecksum,
    server,
  });
}
