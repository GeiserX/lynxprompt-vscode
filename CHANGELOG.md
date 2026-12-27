# Changelog

All notable changes to the LynxPrompt VS Code extension will be documented in this file.

## [5.0.0] - 2026-12-27

A new extension for LynxPrompt 5. [Upgrading](https://github.com/GeiserX/lynxprompt-vscode/blob/main/UPGRADING.md) lists what to do.

### Added

- The extension shares its login, its links and its rules with `lynxp`.
- Pull takes a whole collection, the address of an item or a read link.
- Pull asks before it writes files of someone else, and names each file.
- When you and the server both changed an item, you can compare or keep yours. You can also take the files of the server, unless it has deleted a file that you changed. If you keep yours, the extension still takes what only the server changed in a newer version.
- Push checks the server again right before it sends, and never saves on top of a version that you have not seen.
- One view shows what is linked in the open folders and how it stands.

### Changed

- It needs a LynxPrompt server of version 5 and VS Code 1.125 or newer.
- You choose the server when you sign in.
- Sign Out names its server, and says when the server did not confirm the end of the login.
- The extension does not start in a folder that you have not trusted.

### Removed

- All settings, the status bar item, the file watcher, Generate Config, Convert Format and Open Blueprint.
- The logins and links of 0.1. The extension says once which files had a link and where to revoke an old login.

## [0.1.93] - 2026-12-25

### Changed

- The official server is `https://lynxprompt.com`. A saved `https://lynxprompt.geiser.cloud` means the same server.
- `lynxprompt.apiUrl` is a user setting. A value in a workspace's `.vscode/settings.json` is no longer used, so self-hosters who set it there must move it to their user settings.
- `lynxprompt.apiUrl` must start with `https://`, except for localhost and private network or tailnet hosts.
- The extension keeps one sign-in per server and sends a token only to the server that issued it. You need to sign in once after this update, because the earlier token did not record its server. That token is deleted from VS Code and is not sent anywhere. You can revoke it on the LynxPrompt website under Settings > API Tokens, where it is named "LynxPrompt CLI".
- API requests no longer follow redirects. The error message names the new address.
- Sign-in opens only a page of the configured server.
- A link between a file and a blueprint records its server, and a command stops when the server changes before it is done. The first push through a link from an earlier version asks which server it is for.
- Push asks before it reads a file outside the workspace folder through a symbolic link, and names that file.
- Pull writes only inside the workspace folder, also through symbolic links, and never into `.git` or `.github/workflows`.
- Pull asks before it writes a file that can run commands, such as an MCP config, a settings file or a skill with hooks.
- "Show Diff" during a pull no longer writes a temporary file to the workspace.

## [0.1.0] - 2026-03-03

### Added

- Sidebar tree view with "My Blueprints" and "Local Config Files" sections
- Device flow authentication (Sign In / Sign Out)
- Pull blueprints from cloud to workspace
- Push local AI config files to LynxPrompt
- Diff view comparing local files with cloud blueprints
- Auto-detection of AI config files (CLAUDE.md, AGENTS.md, .cursor/rules/, copilot-instructions.md, .windsurfrules)
- File watchers for change notifications on linked config files
- Status bar connection indicator
- Generate Config command (opens wizard in browser)
- Convert Format command for local format conversion
- Configurable API URL for self-hosted instances
- SecretStorage-based token persistence
