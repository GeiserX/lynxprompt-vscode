# Upgrading

## From 0.1 to 5.0

Version 5 is a new extension with the same name. It needs a LynxPrompt server of version 5. If your server is still version 4, stay on 0.1: choose **Install Specific Version** in the menu of the extension.

What to do:

1. Update your server to version 5.
2. Run **LynxPrompt: Sign In** once. The extension now shares its login with `lynxp`. If you used `lynxp` 4 on this machine, its login still works.
3. Revoke the old login at `https://<your server>/settings`. The extension removes it from VS Code and names each server that had one, but the login still counts there until you revoke it.
4. Link your files again. Run **LynxPrompt: Push**, choose the file, and choose its item below **The next version of**. The old links did not say which version a file came from, so they are not used. The extension names their files once.

What changed:

| In 0.1 | In 5.0 |
|---|---|
| `lynxprompt.apiUrl` | You enter the server when you sign in. The first time, the extension proposes the address from your user settings. |
| `lynxprompt.autoDetectConfigFiles`, `lynxprompt.watchFileChanges`, `lynxprompt.showStatusBar` | Gone. You can delete them from your settings. |
| My Blueprints | The list that **Pull** opens |
| Local Config Files | The list that **Push** opens |
| Generate Config, Convert Format, Open Blueprint | Gone. The web page of your server shows your library. |

Links of `lynxp` 4 in `.lynxprompt/blueprints.yml` move to `.lynxprompt/items.json` with the next pull or push. The extension compares each file with the server and asks first. It never changes the old file.
