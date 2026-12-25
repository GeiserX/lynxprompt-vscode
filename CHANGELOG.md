# Changelog

All notable changes to the LynxPrompt VS Code extension will be documented in this file.

## [Unreleased]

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
