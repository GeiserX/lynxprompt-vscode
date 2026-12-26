<p align="center">
  <img src="https://raw.githubusercontent.com/GeiserX/lynxprompt-vscode/main/docs/images/banner.png" alt="LynxPrompt for VS Code" width="900"/>
</p>

<h1 align="center">LynxPrompt for VS Code</h1>

<p align="center">
  <strong>Keep the files that steer your coding agents on a LynxPrompt server, from the editor</strong>
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=LynxPrompt.lynxprompt"><img src="https://img.shields.io/github/package-json/v/GeiserX/lynxprompt-vscode?style=flat-square&logo=visualstudiocode&label=Marketplace" alt="Marketplace version"></a>
  <a href="https://github.com/GeiserX/lynxprompt-vscode/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/GeiserX/lynxprompt-vscode/ci.yml?style=flat-square&logo=github&label=CI" alt="CI"></a>
  <a href="https://github.com/GeiserX/lynxprompt-vscode/blob/main/LICENSE"><img src="https://img.shields.io/github/license/GeiserX/lynxprompt-vscode?style=flat-square" alt="License"></a>
  <a href="https://github.com/GeiserX/lynxprompt-vscode"><img src="https://img.shields.io/github/stars/GeiserX/lynxprompt-vscode?style=flat-square&logo=github" alt="GitHub Stars"></a>
</p>

This extension connects VS Code to [LynxPrompt](https://github.com/GeiserX/LynxPrompt), a server that you can host yourself. It keeps skills, instructions such as `AGENTS.md`, agents and MCP configurations. The extension does four things: sign in, pull, push and compare.

It uses the same client as the command-line tool [`lynxp`](https://github.com/GeiserX/LynxPrompt/tree/main/cli). Both share one login and one list of links, so you can change between them at any time. The extension sends no usage data and calls no AI service.

It needs VS Code 1.125 or newer and a LynxPrompt server of version 5. If you used 0.1 before, read [Upgrading](https://github.com/GeiserX/lynxprompt-vscode/blob/main/UPGRADING.md).

## Start

1. Install the extension from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=LynxPrompt.lynxprompt) or from [Open VSX](https://open-vsx.org/extension/lynxprompt/lynxprompt). You can also run `ext install LynxPrompt.lynxprompt` in Quick Open (`Ctrl+P`, or `Cmd+P` on a Mac).
2. Run **LynxPrompt: Sign In**. Enter the address of your server, and type the code on the page that opens. On that page you can also choose read-only access or one collection.
3. Run **LynxPrompt: Push** to save a file or skill, or **LynxPrompt: Pull** to bring one here.

## Commands

| Command | What it does |
|---|---|
| Sign In | Signs in this machine at the server that you choose |
| Sign Out | Ends the login of this machine, on the server first |
| Pull | Brings linked files up to date, or installs an item, a collection or a read link |
| Push | Saves changed files as a new version, or sends something new |
| Compare with the Server | Opens the diff editor, with the server on the left |

The LynxPrompt view lists what is linked in your folder and how it stands. Each line has buttons to compare, pull and push, unless the server no longer shows the item. You can also push `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` and `SKILL.md` from their menu in the Explorer.

The links are in `.lynxprompt/items.json`. Commit that file to share them with your team. It holds no token.

## What it asks first

- Files of someone else can run on your machine. The extension lists them and asks before it writes the first one, and again for every new version.
- It replaces a file that you changed only after a question that names the file.
- When you and the server both changed an item, nothing is written or sent. You can compare or keep yours. You can also take the files of the server, unless it has deleted a file that you changed. If you keep yours, the extension still takes what only the server changed in a newer version.
- It asks before it sends text that looks like a password or key.

A message about files that were sent or written has a **Details** button. It opens the full list.

## Where your login is

The login is in the file that `lynxp` uses: `~/.config/lynxprompt/logins.json`, or below `%APPDATA%\lynxprompt` on Windows. Only your user can read it. When you sign out in one of the two, you are signed out in both.

Only you choose the server. A folder that you open cannot change it, and the extension has no settings. Like `lynxp`, it follows the [environment variables](https://github.com/GeiserX/LynxPrompt/tree/main/cli#in-scripts) that VS Code was started with.

The extension does not start in a folder that you have not trusted, or in a virtual workspace.

## What only lynxp does

- Fill in `[[NAME]]` values
- Work with the files of the agents in your home folder
- Check files without a login or a network, for example in a CI job
- Serve your library to an agent over MCP

## More

- [Upgrading from 0.1](https://github.com/GeiserX/lynxprompt-vscode/blob/main/UPGRADING.md)
- [Changelog](https://github.com/GeiserX/lynxprompt-vscode/blob/main/CHANGELOG.md)
- [Development](https://github.com/GeiserX/lynxprompt-vscode/blob/main/docs/development.md)
- A [GitHub Action](https://github.com/GeiserX/lynxprompt-action) that checks these files in a repository
- An [MCP server](https://github.com/GeiserX/lynxprompt-mcp) that gives your library to an agent

## Useful tools & discounts

More from the same author:

- **[CashPilot](https://github.com/GeiserX/CashPilot)** — another project by the same author: a self-hosted dashboard that puts idle homelab hardware to work.
- More tools and discounts across GeiserX projects: **[geiserx.github.io/referrals](https://geiserx.github.io/referrals/)**.

<sub>Some links above may be affiliate links — if you use them, the author may earn a small commission at no extra cost to you, which helps keep this project maintained. Direct support: [GitHub Sponsors](https://github.com/sponsors/geiserx) · [Buy Me a Coffee](https://www.buymeacoffee.com/geiser).</sub>

## License

[GPL-3.0-or-later](https://github.com/GeiserX/lynxprompt-vscode/blob/main/LICENSE)

The packaged extension contains the client of `lynxp`, which is [AGPL-3.0-or-later](https://github.com/GeiserX/LynxPrompt/blob/main/LICENSE).
