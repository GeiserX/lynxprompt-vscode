import * as vscode from "vscode";
import * as path from "path";
import { ApiRequestError, LynxPromptApi } from "../api";
import { LocalFileTreeItem } from "../views/localFilesTree";
import { BlueprintType, LinkMapping } from "../types";
import { pathToBlueprintType, blueprintTypeLabel, resolveInside } from "../utils/fileMapping";
import { isLinkTo } from "../utils/links";
import { realDestination } from "../utils/pullTarget";
import { computeFileChecksum } from "../utils/configDetector";
import { repositoryRoots } from "../utils/repo";

export async function pushConfig(
  api: LynxPromptApi,
  linkMappings: Map<string, LinkMapping>,
  item?: LocalFileTreeItem | vscode.Uri
): Promise<void> {
  if (!api.isAuthenticated) {
    vscode.window.showErrorMessage("Please sign in to LynxPrompt first.");
    return;
  }

  const server = api.server;
  let fileUri: vscode.Uri;

  if (item instanceof LocalFileTreeItem) {
    fileUri = vscode.Uri.file(item.configFile.absolutePath);
  } else if (item instanceof vscode.Uri) {
    fileUri = item;
  } else {
    // Open file picker
    const uris = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectMany: false,
      openLabel: "Select AI config file to push",
      filters: {
        // Rules files only: a YAML or JSON tool config can hold API keys
        "AI Config Files": ["md", "mdc"],
      },
    });
    if (!uris || uris.length === 0) {
      return;
    }
    fileUri = uris[0];
  }

  const filePath = fileUri.fsPath;

  const realPath = await realDestination(filePath);
  if (realPath && (await isOutsideFolder(fileUri, realPath))) {
    const choice = await vscode.window.showWarningMessage(
      `Push ${realPath}?`,
      {
        modal: true,
        detail: `${vscode.workspace.asRelativePath(fileUri)} is a link to this file, which is outside the workspace folder. Its content goes to LynxPrompt.`,
      },
      "Push File"
    );
    if (choice !== "Push File") {
      return;
    }
  }

  // Detect type
  let detectedType: string | undefined = pathToBlueprintType(filePath);
  if (!detectedType) {
    const typeOptions: Array<{ label: string; type: BlueprintType }> = [
      { label: "AGENTS.md", type: "AGENTS_MD" },
      { label: "CLAUDE.md", type: "CLAUDE_MD" },
      { label: "Cursor Rules", type: "CURSOR_RULES" },
      { label: "Copilot Instructions", type: "COPILOT_INSTRUCTIONS" },
      { label: "Windsurf Rules", type: "WINDSURF_RULES" },
      { label: "Cline Rules", type: "CLINE_RULES" },
      { label: "Codex", type: "CODEX_MD" },
      { label: "Custom", type: "CUSTOM" },
    ];

    const picked = await vscode.window.showQuickPick(
      typeOptions.map((t) => ({ label: t.label, type: t.type })),
      { placeHolder: "Select the blueprint type for this file" }
    );
    if (!picked) {
      return;
    }
    detectedType = picked.type;
  }

  // The answers above were for this file, so it must still be the same one
  if ((await realDestination(filePath)) !== realPath) {
    vscode.window.showErrorMessage(
      `${path.basename(filePath)} now leads to another file; nothing was pushed. Please push again.`
    );
    return;
  }

  // Read file content
  const fileContent = await vscode.workspace.fs.readFile(fileUri);
  const content = Buffer.from(fileContent).toString("utf-8");

  if (content.trim().length === 0) {
    vscode.window.showWarningMessage("File is empty. Nothing to push.");
    return;
  }

  // Check if already linked to a blueprint
  let linkMapping = linkMappings.get(filePath);
  if (linkMapping && !linkMapping.server) {
    // A link from an earlier version does not name its server: ask once
    const choice = await vscode.window.showWarningMessage(
      `Is the blueprint linked to ${path.basename(filePath)} on ${server}?`,
      {
        modal: true,
        detail: "This link was made before links named their server. Yes keeps the link and lets you update that blueprint. No lets you create a new one.",
      },
      "Yes",
      "No"
    );
    if (!choice) {
      return;
    }
    if (choice === "Yes") {
      linkMapping = { ...linkMapping, server };
      linkMappings.set(filePath, linkMapping);
    } else {
      linkMapping = undefined;
    }
  } else if (linkMapping && !isLinkTo(server, linkMapping)) {
    linkMapping = undefined;
  }
  const basename = path.basename(filePath, path.extname(filePath));

  if (linkMapping) {
    // Update existing blueprint
    const choice = await vscode.window.showQuickPick(
      [
        {
          label: "Update existing blueprint",
          description: linkMapping.blueprintId,
          action: "update" as const,
        },
        {
          label: "Create new blueprint",
          description: "Create a new blueprint from this file",
          action: "create" as const,
        },
      ],
      { placeHolder: "This file is linked to a blueprint" }
    );

    if (!choice) {
      return;
    }

    if (choice.action === "update") {
      // Send the checksum of the cloud version this file was last in step
      // with: the server answers 409 if the blueprint changed since, instead
      // of overwriting those edits
      let expectedChecksum = linkMapping.remoteChecksum;
      for (;;) {
        try {
          await vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Notification,
              title: "Updating blueprint...",
            },
            async () => {
              api.requireServer(server);
              const updated = await api.updateBlueprint(linkMapping.blueprintId, {
                content,
                expected_checksum: expectedChecksum,
              });
              const localChecksum = await computeFileChecksum(fileUri);
              linkMappings.set(filePath, {
                localPath: filePath,
                blueprintId: linkMapping.blueprintId,
                lastChecksum: localChecksum,
                remoteChecksum: updated.content_checksum,
                server,
              });
            }
          );
          break;
        } catch (error) {
          if (!(error instanceof ApiRequestError && error.status === 409)) {
            throw error;
          }
          const conflict = await vscode.window.showWarningMessage(
            "The blueprint was changed in the cloud since this file was last pulled or pushed. Overwrite the cloud version?",
            "Show Diff",
            "Overwrite",
            "Cancel"
          );
          if (conflict === "Show Diff") {
            await vscode.commands.executeCommand("lynxprompt.diffBlueprint", fileUri);
            return;
          }
          if (conflict !== "Overwrite") {
            return;
          }
          expectedChecksum = undefined;
        }
      }

      vscode.window.showInformationMessage(
        `Blueprint ${linkMapping.blueprintId} updated.`
      );
      await vscode.commands.executeCommand("lynxprompt.refreshBlueprints");
      await vscode.commands.executeCommand("lynxprompt.refreshLocalFiles");
      return;
    }
  }

  // Create new blueprint
  const name = await vscode.window.showInputBox({
    prompt: "Blueprint name",
    value: basename,
    validateInput: (val) => (val.trim().length === 0 ? "Name is required" : null),
  });

  if (!name) {
    return;
  }

  const description = await vscode.window.showInputBox({
    prompt: "Blueprint description (optional)",
    placeHolder: "A brief description of this configuration",
  });

  const visibility = await vscode.window.showQuickPick(
    [
      { label: "Private", description: "Only you can see this", value: "PRIVATE" as const },
      { label: "Team", description: "Visible to your team", value: "TEAM" as const },
      { label: "Public", description: "Visible to everyone", value: "PUBLIC" as const },
    ],
    { placeHolder: "Visibility" }
  );

  if (!visibility) {
    return;
  }

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Creating blueprint...",
    },
    async () => {
      api.requireServer(server);
      // Best effort: a server or token without hierarchies still gets the blueprint
      let hierarchyId: string | undefined;
      try {
        hierarchyId = await repositoryHierarchyId(api, fileUri, server);
      } catch (error) {
        vscode.window.showWarningMessage(
          `Blueprint not linked to this repository's hierarchy: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      api.requireServer(server);
      const created = await api.createBlueprint({
        name: name.trim(),
        description: description?.trim() || undefined,
        type: detectedType,
        visibility: visibility.value,
        content,
        repository_path: repositoryPath(fileUri),
        hierarchy_id: hierarchyId,
      });

      // Store link mapping with local checksum
      const localChecksum = await computeFileChecksum(fileUri);
      linkMappings.set(filePath, {
        localPath: filePath,
        blueprintId: created.id,
        lastChecksum: localChecksum,
        remoteChecksum: created.content_checksum,
        server,
      });
    }
  );

  vscode.window.showInformationMessage(
    `Blueprint "${name}" created as ${blueprintTypeLabel(detectedType)}.`
  );

  await vscode.commands.executeCommand("lynxprompt.refreshBlueprints");
  await vscode.commands.executeCommand("lynxprompt.refreshLocalFiles");
}

/** Whether the file's workspace folder only has a link to `realPath`, a file outside it. */
async function isOutsideFolder(fileUri: vscode.Uri, realPath: string): Promise<boolean> {
  const folder = vscode.workspace.getWorkspaceFolder(fileUri);
  const root = folder && (await realDestination(folder.uri.fsPath));
  return !!root && !resolveInside(root, path.relative(root, realPath));
}

/**
 * The file's path in its workspace folder with "/" separators, stored with
 * the blueprint so a pull in another checkout writes the same file (a nested
 * packages/api/AGENTS.md, not the root one). Undefined outside a workspace.
 */
function repositoryPath(fileUri: vscode.Uri): string | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(fileUri);
  if (!folder) {
    return undefined;
  }
  return path.relative(folder.uri.fsPath, fileUri.fsPath).split(path.sep).join("/");
}

/**
 * The id of the hierarchy of the file's repository, created when missing, so
 * `lynxp diff`/`sync` and the GitHub Action count the blueprint as part of
 * the repository. A hierarchy made under the legacy key (raw remote hash) is
 * reused. Undefined when the workspace folder is not a git checkout with a
 * remote, like the CLI run from that folder.
 */
async function repositoryHierarchyId(
  api: LynxPromptApi,
  fileUri: vscode.Uri,
  server: string | undefined
): Promise<string | undefined> {
  const folder = vscode.workspace.getWorkspaceFolder(fileUri);
  if (!folder) {
    return undefined;
  }
  let gitConfig: string;
  try {
    const bytes = await vscode.workspace.fs.readFile(
      vscode.Uri.file(path.join(folder.uri.fsPath, ".git", "config"))
    );
    gitConfig = Buffer.from(bytes).toString("utf-8");
  } catch {
    return undefined;
  }
  const roots = repositoryRoots(gitConfig);
  if (!roots) {
    return undefined;
  }
  api.requireServer(server);
  const hierarchies = await api.listAllHierarchies();
  const existing =
    hierarchies.find((h) => h.repository_root === roots.root) ??
    hierarchies.find((h) => h.repository_root === roots.legacyRoot);
  if (existing) {
    return existing.id;
  }
  api.requireServer(server);
  return (await api.ensureHierarchy(folder.name, roots.root)).id;
}
