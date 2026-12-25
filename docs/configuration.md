# Configuration

## Extension Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `lynxprompt.apiUrl` | `https://lynxprompt.com` | Base URL for the LynxPrompt API. Set it in your user settings; a workspace cannot change it. A saved `https://lynxprompt.geiser.cloud` (the earlier official address) means the same server. Any other URL is used as is and must start with `https://`, except for localhost and private network or tailnet hosts, where `http://` works too. |
| `lynxprompt.autoDetectConfigFiles` | `true` | Automatically detect AI configuration files in the workspace. |
| `lynxprompt.watchFileChanges` | `true` | Watch linked files and notify on divergence from cloud. |
| `lynxprompt.showStatusBar` | `true` | Show connection status in the status bar. |

## Self-Hosting

If you run your own LynxPrompt instance, change the API URL in your user settings:

```json
{
  "lynxprompt.apiUrl": "https://lynxprompt.yourdomain.com"
}
```

Use the same address as the server's own `NEXTAUTH_URL` or `APP_URL`, because sign-in opens only a page of the configured server. The extension keeps one sign-in per server, so switching the URL back finds the earlier one.

## Requirements

- VS Code `1.125.0` or later
- A LynxPrompt account at [lynxprompt.com](https://lynxprompt.com)

