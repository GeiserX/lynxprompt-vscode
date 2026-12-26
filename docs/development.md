# Development

<p>
  <a href="https://codecov.io/gh/GeiserX/lynxprompt-vscode"><img src="https://img.shields.io/codecov/c/github/GeiserX/lynxprompt-vscode?style=flat-square&logo=codecov&label=Coverage" alt="Coverage"></a>
  <a href="https://github.com/GeiserX/lynxprompt-vscode/releases"><img src="https://img.shields.io/github/v/release/GeiserX/lynxprompt-vscode?style=flat-square&logo=github&label=Release" alt="GitHub Release"></a>
</p>

```bash
npm ci
npm run watch        # build again after each change
npm run lint
npm run typecheck
npm test             # unit tests, with a stand-in for VS Code
npm run package      # make the .vsix
```

Until version 5 of `lynxprompt` is on npm, build the client from a checkout of LynxPrompt and install it here after each `npm ci`. The step **Install the client** in `.github/workflows/ci.yml` has the commands, and `LYNXPROMPT_REF` there is the commit.

To start a window with the extension, run `code --extensionDevelopmentPath="$PWD"` after a build.

## What belongs here

The client of `lynxp`, imported as `lynxprompt/client`, makes every request and decides what may be read, written and sent. This repository holds only the VS Code part: the commands, the view, the dialogs and the diff. If the client lacks something, add it [there](https://github.com/GeiserX/LynxPrompt/tree/main/packages/client). Never copy its rules into this repository.

| File | What it does |
|---|---|
| `src/extension.ts` | Registers the commands, and runs one at a time |
| `src/commands.ts` | Finds out what the person means, and calls the client |
| `src/ui.ts` | Shows the questions of the client as dialogs, and makes text safe to show |
| `src/view.ts` | The list of what is linked |
| `src/before.ts` | Clears what 0.1 left in VS Code, and says it once |

## Tests in the editor

`npm run test:editor` starts a real editor and a real LynxPrompt server. Only the dialogs are answered by the tests. It needs a checkout of LynxPrompt and a PostgreSQL that the tests may use:

```bash
(cd ../LynxPrompt && npx --yes npm@11 ci && npx prisma generate --config=prisma/prisma.config.ts)
npm run build
export LYNXPROMPT_SERVER=../LynxPrompt
export MIGRATE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres
npm run test:editor
```

The editor opens a window. On Linux, `xvfb-run -a npm run test:editor` keeps it off the screen. `PARTS=main`, `PARTS=untrusted` or `PARTS=upgrade` runs one part.

## Release

A push to `main` publishes the version in `package.json` when it has no tag yet. When another commit has that tag, the workflow raises the last number first. `scripts/next-version.sh` makes that choice. For a new minor or major version, set the version in `package.json` and `package-lock.json`, and add its entry to `CHANGELOG.md`.

The workflow makes the tag and the GitHub Release before a store gets the file. So no store ever has a version whose source could still change.

When a release fails, run the failed workflow again. It goes on with the same version and with the file of the GitHub Release, and each store skips a version that it already has. A start by hand on `main` does the same when the last commit there has the tag. It makes no new version of source that is already released. If you push a new commit before that, it gets the next version, and the failed one stays incomplete. When only Open VSX failed, you can also start the workflow by hand with that version in `openvsx_version`.

## Contributing

Contributions are welcome. Open an issue first to discuss substantial changes.
