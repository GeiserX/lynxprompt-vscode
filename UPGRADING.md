# Upgrading

## From 0.1 to 5.0

Version 5 is a new extension with the same name. It needs a LynxPrompt server of version 5. If your server is still version 4, stay on 0.1: choose **Install Specific Version** in the menu of the extension. 0.1 gets no more updates, so update your server soon.

What to do:

1. Update your server to version 5.
2. Run **LynxPrompt: Sign In** once. The extension now shares its login with `lynxp`. If you used `lynxp` 4 on this machine, its login still works.
3. Revoke the old login on the page `/settings` of your server, for example `https://lynxprompt.com/settings`. The extension removes it from VS Code, but it still counts on the server until you revoke it. The extension names the servers that it knows. A login from before 0.1.93 does not say its server.
4. Link your files again. Run **LynxPrompt: Push**, choose the file, and choose its item below **The next version of**. The old links did not say which version a file came from, so they are not used. The extension names their files once. Its **Details** button also shows the server and the item of each link. Copy that list if you want to link the files later.

What changed:

| In 0.1 | In 5.0 |
|---|---|
| `lynxprompt.apiUrl` | You enter the server when you sign in. The first time, the extension proposes the address from your user settings. |
| `lynxprompt.autoDetectConfigFiles`, `lynxprompt.watchFileChanges`, `lynxprompt.showStatusBar` | Gone. You can delete them from your settings. |
| My Blueprints | The list that **Pull** opens |
| Local Config Files | The list that **Push** opens |
| Generate Config, Convert Format, Open Blueprint | Gone. The web page of your server shows your library. |

Links of `lynxp` 4 in `.lynxprompt/blueprints.yml` move to `.lynxprompt/items.json` with the next pull or push. The extension compares each file with the server and asks first. It never changes the old file.
