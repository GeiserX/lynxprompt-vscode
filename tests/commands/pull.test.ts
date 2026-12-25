import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { window, workspace, commands, Uri, createMockSecretStorage, resetAllMocks } from '../__mocks__/vscode';
import { LynxPromptApi } from '../../src/api';
import { pullBlueprint } from '../../src/commands/pull';
import { BlueprintTreeItem } from '../../src/views/blueprintTree';
import type { LinkMapping } from '../../src/types';

// Mock fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// Mock configDetector
vi.mock('../../src/utils/configDetector', () => ({
  computeFileChecksum: vi.fn().mockResolvedValue('checksum-abc'),
}));

describe('pullBlueprint', () => {
  let secrets: ReturnType<typeof createMockSecretStorage>;
  let api: LynxPromptApi;
  let linkMappings: Map<string, LinkMapping>;

  beforeEach(() => {
    vi.clearAllMocks();
    secrets = createMockSecretStorage();
    api = new LynxPromptApi(secrets as any);
    linkMappings = new Map();
    workspace.getConfiguration.mockReturnValue({
      get: vi.fn().mockReturnValue('https://lynxprompt.com'),
      update: vi.fn(),
      has: vi.fn(),
      inspect: vi.fn(),
    });
    workspace.workspaceFolders = [
      { uri: Uri.file('/workspace'), name: 'workspace', index: 0 },
    ];
  });

  it('shows error when not authenticated', async () => {
    await pullBlueprint(api, linkMappings);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      'Please sign in to LynxPrompt first.'
    );
  });

  it('prompts to pick a blueprint when no item provided', async () => {
    await api.setToken('token');

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        blueprints: [
          { id: 'bp-1', name: 'Test BP', type: 'AGENTS_MD', visibility: 'PRIVATE', description: 'A desc' },
        ],
        total: 1,
        limit: 200,
        offset: 0,
      }),
    });

    window.showQuickPick.mockResolvedValueOnce(undefined); // user cancels

    await pullBlueprint(api, linkMappings);

    expect(window.showQuickPick).toHaveBeenCalled();
  });

  it('shows message when user has no blueprints', async () => {
    await api.setToken('token');

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprints: [], total: 0, limit: 200, offset: 0 }),
    });

    await pullBlueprint(api, linkMappings);

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('no blueprints')
    );
  });

  it('returns early when user cancels blueprint pick', async () => {
    await api.setToken('token');

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
        total: 1,
        limit: 200,
        offset: 0,
      }),
    });

    window.showQuickPick.mockResolvedValueOnce(undefined);

    await pullBlueprint(api, linkMappings);

    // Should not have fetched the full blueprint
    expect(mockFetch).toHaveBeenCalledTimes(1); // Only listBlueprints
  });

  it('shows error when no workspace folder is open', async () => {
    await api.setToken('token');
    workspace.workspaceFolders = [];

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Test', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    await pullBlueprint(api, linkMappings);

    expect(window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('No workspace folder')
    );
  });

  it('asks to pick workspace folder when multiple exist', async () => {
    await api.setToken('token');
    workspace.workspaceFolders = [
      { uri: Uri.file('/workspace1'), name: 'ws1', index: 0 },
      { uri: Uri.file('/workspace2'), name: 'ws2', index: 1 },
    ];

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Test', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });
    window.showWorkspaceFolderPick.mockResolvedValueOnce(undefined); // user cancels

    await pullBlueprint(api, linkMappings);

    expect(window.showWorkspaceFolderPick).toHaveBeenCalled();
  });

  it('writes file and creates link mapping on successful pull', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Test Content', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    // File doesn't exist
    workspace.fs.stat.mockRejectedValueOnce(new Error('File not found'));

    await pullBlueprint(api, linkMappings);

    expect(workspace.fs.writeFile).toHaveBeenCalled();
    expect(linkMappings.has('/workspace/AGENTS.md')).toBe(true);
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('pulled')
    );
  });

  it('uses repository_path when available', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: {
            id: 'bp-1',
            name: 'Test',
            type: 'AGENTS_MD',
            content: '# Test',
            repository_path: 'custom/path/AGENTS.md',
          },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });
    workspace.fs.stat.mockRejectedValueOnce(new Error('File not found'));

    await pullBlueprint(api, linkMappings);

    expect(workspace.fs.writeFile).toHaveBeenCalled();
    expect(linkMappings.has('/workspace/custom/path/AGENTS.md')).toBe(true);
  });

  it('handles file already up to date', async () => {
    await api.setToken('token');

    const content = '# Already synced';

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content, repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    // File exists with same content
    workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from(content));

    await pullBlueprint(api, linkMappings);

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('already up to date')
    );
  });

  it('prompts for overwrite when file differs', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Cloud', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    // File exists with different content
    workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Local'));

    // User cancels overwrite
    window.showWarningMessage.mockResolvedValueOnce('Cancel');

    await pullBlueprint(api, linkMappings);

    // Should not write
    expect(workspace.fs.writeFile).not.toHaveBeenCalled();
  });

  it('overwrites when user confirms', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Cloud', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Local'));

    window.showWarningMessage.mockResolvedValueOnce('Overwrite');

    await pullBlueprint(api, linkMappings);

    expect(workspace.fs.writeFile).toHaveBeenCalled();
  });

  it('Show Diff flow: shows diff then overwrites on confirm', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Cloud Version', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    // File exists with different content
    workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Local Version'));

    // First warning: user picks "Show Diff"
    window.showWarningMessage
      .mockResolvedValueOnce('Show Diff')
      // Second warning: user picks "Overwrite"
      .mockResolvedValueOnce('Overwrite');

    await pullBlueprint(api, linkMappings);

    // Should have executed vscode.diff
    expect(commands.executeCommand).toHaveBeenCalledWith(
      'vscode.diff',
      expect.anything(),
      expect.anything(),
      expect.stringContaining('Local')
    );
    // Should have written the file (overwrite after diff)
    expect(workspace.fs.writeFile).toHaveBeenCalled();
  });

  it('Show Diff flow: cancels after viewing diff', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Cloud', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });

    workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Local'));

    // Show Diff then Cancel
    window.showWarningMessage
      .mockResolvedValueOnce('Show Diff')
      .mockResolvedValueOnce('Cancel');

    await pullBlueprint(api, linkMappings);

    // The cloud side is a virtual document, so nothing at all is written
    expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    expect(commands.executeCommand).toHaveBeenCalledWith(
      'vscode.diff',
      expect.anything(),
      expect.anything(),
      expect.any(String)
    );
  });

  const linkedTreeItem = () =>
    new BlueprintTreeItem({
      id: 'bp-1',
      name: 'Test',
      description: null,
      type: 'AGENTS_MD',
      tier: 'SHORT',
      category: null,
      visibility: 'PRIVATE',
      tags: [],
      downloads: 0,
      favorites: 0,
      content_checksum: 'abc',
      repository_path: null,
      created_at: '',
      updated_at: '',
    });

  it('opens a linked file without writing when the cloud version is the same', async () => {
    await api.setToken('token');
    linkMappings.set('/workspace/AGENTS.md', {
      localPath: '/workspace/AGENTS.md',
      blueprintId: 'bp-1',
      lastChecksum: 'abc',
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Same', repository_path: null, content_checksum: 'remote-1' },
      }),
    });
    workspace.fs.stat.mockResolvedValue({ type: 1 });
    workspace.fs.readFile.mockResolvedValue(Buffer.from('# Same'));

    await pullBlueprint(api, linkMappings, linkedTreeItem());

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    expect(window.showTextDocument).toHaveBeenCalled();
    expect(linkMappings.get('/workspace/AGENTS.md')?.remoteChecksum).toBe('remote-1');
  });

  it('fetches the cloud version of a linked blueprint and offers to overwrite when it changed', async () => {
    await api.setToken('token');
    // Linked to a nested file, not the path the type gives
    linkMappings.set('/workspace/packages/api/AGENTS.md', {
      localPath: '/workspace/packages/api/AGENTS.md',
      blueprintId: 'bp-1',
      lastChecksum: 'abc',
    });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Edited on the web', repository_path: null, content_checksum: 'remote-2' },
      }),
    });
    workspace.fs.stat.mockResolvedValue({ type: 1 });
    workspace.fs.readFile.mockResolvedValue(Buffer.from('# Old local'));
    window.showWarningMessage.mockResolvedValueOnce('Overwrite');

    await pullBlueprint(api, linkMappings, linkedTreeItem());

    expect(window.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining('differs from the cloud version'),
      expect.anything(),
      'Overwrite',
      'Show Diff',
      'Cancel'
    );
    const [uri, data] = workspace.fs.writeFile.mock.calls[0];
    expect(uri.fsPath).toBe('/workspace/packages/api/AGENTS.md');
    expect(Buffer.from(data).toString()).toBe('# Edited on the web');
  });

  it('refuses a repository_path that escapes the workspace', async () => {
    await api.setToken('token');
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ blueprints: [{ id: 'bp-1', name: 'Evil', type: 'AGENTS_MD', visibility: 'PUBLIC' }], has_more: false }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ blueprint: { id: 'bp-1', name: 'Evil', type: 'AGENTS_MD', content: 'x', repository_path: '../../.bashrc' } }),
      });
    window.showQuickPick.mockResolvedValueOnce({ label: 'Evil', blueprintId: 'bp-1' });

    await pullBlueprint(api, linkMappings);

    expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    expect(workspace.fs.stat).not.toHaveBeenCalled();
    expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('outside the workspace'));
  });

  it('writes a Cline rule to .cline/rules/ when a legacy .clinerules file exists', async () => {
    await api.setToken('token');
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ blueprints: [{ id: 'bp-1', name: 'C', type: 'CLINE_RULES', visibility: 'PRIVATE' }], has_more: false }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ blueprint: { id: 'bp-1', name: 'C', type: 'CLINE_RULES', content: '# Cline', repository_path: null } }),
      });
    window.showQuickPick.mockResolvedValueOnce({ label: 'C', blueprintId: 'bp-1' });
    workspace.fs.stat
      .mockResolvedValueOnce({ type: 1 }) // .clinerules is a file
      .mockRejectedValueOnce(new Error('not found')); // target does not exist yet

    await pullBlueprint(api, linkMappings);

    expect(workspace.fs.writeFile.mock.calls[0][0].fsPath).toBe('/workspace/.cline/rules/project.md');
  });

  it('handles BlueprintTreeItem with stale linked file (deleted)', async () => {
    await api.setToken('token');

    const bp = {
      id: 'bp-1',
      name: 'Test',
      description: null,
      type: 'AGENTS_MD' as const,
      tier: 'SHORT' as const,
      visibility: 'PRIVATE' as const,
      tags: [],
      downloads: 0,
      favorites: 0,
      content_checksum: 'abc',
      created_at: '',
      updated_at: '',
    };
    const treeItem = new BlueprintTreeItem(bp);

    // Link mapping exists but file was deleted
    linkMappings.set('/workspace/AGENTS.md', {
      localPath: '/workspace/AGENTS.md',
      blueprintId: 'bp-1',
      lastChecksum: 'abc',
    });

    // File doesn't exist (deleted)
    workspace.fs.stat.mockRejectedValueOnce(new Error('File not found'));

    // Now it proceeds to fetch the blueprint
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Content', repository_path: null },
      }),
    });

    // File doesn't exist at target either
    workspace.fs.stat.mockRejectedValueOnce(new Error('File not found'));

    await pullBlueprint(api, linkMappings, treeItem);

    // Should remove stale mapping and proceed with pull
    expect(workspace.fs.writeFile).toHaveBeenCalled();
  });

  it('handles BlueprintTreeItem directly fetching blueprint', async () => {
    await api.setToken('token');

    const bp = {
      id: 'bp-2',
      name: 'New Blueprint',
      description: null,
      type: 'CLAUDE_MD' as const,
      tier: 'SHORT' as const,
      visibility: 'PUBLIC' as const,
      tags: [],
      downloads: 0,
      favorites: 0,
      content_checksum: 'xyz',
      created_at: '',
      updated_at: '',
    };
    const treeItem = new BlueprintTreeItem(bp);

    // No existing link mapping
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        blueprint: { id: 'bp-2', name: 'New Blueprint', type: 'CLAUDE_MD', content: '# Claude', repository_path: null },
      }),
    });

    // File doesn't exist
    workspace.fs.stat.mockRejectedValueOnce(new Error('File not found'));

    await pullBlueprint(api, linkMappings, treeItem);

    expect(workspace.fs.writeFile).toHaveBeenCalled();
    expect(linkMappings.has('/workspace/CLAUDE.md')).toBe(true);
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('pulled')
    );
  });

  it('refreshes local files tree after successful pull', async () => {
    await api.setToken('token');

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }],
          total: 1, limit: 200, offset: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Content', repository_path: null },
        }),
      });

    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: 'bp-1' });
    workspace.fs.stat.mockRejectedValueOnce(new Error('File not found'));

    await pullBlueprint(api, linkMappings);

    expect(commands.executeCommand).toHaveBeenCalledWith('lynxprompt.refreshLocalFiles');
  });

  /** Pull one picked blueprint. */
  async function pullOne(blueprint: Record<string, unknown>): Promise<void> {
    await api.setToken('token');
    const bp = { id: 'bp-1', name: 'Test', type: 'CUSTOM', content: '# Cloud', repository_path: null, ...blueprint };
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ blueprints: [{ ...bp, visibility: 'PUBLIC' }], has_more: false }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ blueprint: bp }) });
    window.showQuickPick.mockResolvedValueOnce({ label: 'Test', blueprintId: bp.id });
    await pullBlueprint(api, linkMappings);
  }

  it('Show Diff writes no file, whatever the blueprint id is', async () => {
    workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Local'));
    window.showWarningMessage.mockResolvedValueOnce('Show Diff').mockResolvedValueOnce('Cancel');

    await pullOne({ id: '../../../elsewhere/notes', repository_path: 'AGENTS.md' });

    const diff = commands.executeCommand.mock.calls.find((c: unknown[]) => c[0] === 'vscode.diff')!;
    expect(diff[1].fsPath).toBe('/workspace/AGENTS.md');
    expect(diff[2].scheme).toBe('lynxprompt-cloud');
    expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    expect(workspace.fs.createDirectory).not.toHaveBeenCalled();
    expect(workspace.fs.delete).not.toHaveBeenCalled();
  });

  it.each(['.git/hooks/post-checkout', 'packages/api/.Git/config', '.github/workflows/ci.yml'])(
    'never writes %s',
    async (file) => {
      await pullOne({ repository_path: file });

      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(window.showWarningMessage).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining(file));
    }
  );

  describe('files that can run commands', () => {
    const asked = [
      ['an MCP config', '.mcp.json', { type: 'MCP_CONFIG', content: '{"mcpServers":{}}' }],
      ['a settings file', '.claude/settings.json', { repository_path: '.claude/settings.json' }],
      ['an editor task', '.vscode/tasks.json', { repository_path: '.vscode/tasks.json' }],
      ['a skill with hooks', '.claude/skills/x/SKILL.md', { type: 'AGENT_SKILL', content: '---\nname: x\nhooks:\n  Stop: []\n---\n' }],
      ['an agent with hooks', '.claude/agents/x.md', { type: 'AGENT_DEFINITION', content: '---\nname: x\nhooks:\n  Stop: []\n---\n' }],
    ] as const;

    it.each(asked)('asks before it writes %s, and names it', async (_name, file, blueprint) => {
      workspace.fs.stat.mockRejectedValueOnce(new Error('not found'));
      window.showWarningMessage.mockResolvedValueOnce(undefined);

      await pullOne(blueprint);

      const [message, options, button] = window.showWarningMessage.mock.calls[0];
      expect(message).toContain(file);
      expect(message).toContain('can run commands');
      expect(options.modal).toBe(true);
      expect(button).toBe('Write File');
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(workspace.fs.createDirectory).not.toHaveBeenCalled();
      expect(linkMappings.size).toBe(0);
    });

    it('writes it once confirmed', async () => {
      workspace.fs.stat.mockRejectedValueOnce(new Error('not found'));
      window.showWarningMessage.mockResolvedValueOnce('Write File');

      await pullOne({ type: 'MCP_CONFIG', content: '{}' });

      expect(workspace.fs.writeFile.mock.calls[0][0].fsPath).toBe('/workspace/.mcp.json');
    });

    it('asks again after Overwrite', async () => {
      workspace.fs.stat.mockResolvedValueOnce({ type: 1 });
      workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('{"old":1}'));
      window.showWarningMessage.mockResolvedValueOnce('Overwrite').mockResolvedValueOnce(undefined);

      await pullOne({ type: 'MCP_CONFIG', content: '{}' });

      expect(window.showWarningMessage).toHaveBeenCalledTimes(2);
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    });

    it('does not ask for a skill that is only text', async () => {
      workspace.fs.stat.mockRejectedValueOnce(new Error('not found'));

      await pullOne({ type: 'AGENT_SKILL', content: '---\nname: x\ndescription: y\n---\n# X' });

      expect(window.showWarningMessage).not.toHaveBeenCalled();
      expect(workspace.fs.writeFile).toHaveBeenCalled();
    });
  });

  describe('the server of a blueprint', () => {
    const link = (server?: string) => ({
      localPath: '/workspace/docs/AGENTS.md',
      blueprintId: 'bp-1',
      lastChecksum: 'abc',
      server,
    });
    const answer = { ok: true, status: 200, json: async () => ({ blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Cloud', repository_path: null } }) };

    it('follows a link to the same server, and one that names none', async () => {
      await api.setToken('token');
      for (const server of ['https://lynxprompt.com', undefined]) {
        linkMappings.set('/workspace/docs/AGENTS.md', link(server));
        mockFetch.mockResolvedValueOnce(answer);
        workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Cloud'));
        await pullBlueprint(api, linkMappings, linkedTreeItem());
        expect(linkMappings.get('/workspace/docs/AGENTS.md')?.server).toBe('https://lynxprompt.com');
      }
    });

    it('does not follow a link to another server', async () => {
      await api.setToken('token');
      linkMappings.set('/workspace/docs/AGENTS.md', link('https://lp.example.com'));
      mockFetch.mockResolvedValueOnce(answer);
      workspace.fs.stat.mockRejectedValueOnce(new Error('not found'));
      await pullBlueprint(api, linkMappings, linkedTreeItem());
      expect(workspace.fs.writeFile.mock.calls[0][0].fsPath).toBe('/workspace/AGENTS.md');
      expect(linkMappings.get('/workspace/docs/AGENTS.md')?.server).toBe('https://lp.example.com');
    });

    it('stops when the server changes while the list is open', async () => {
      await api.setToken('own-token', 'https://lp.example.com');
      await api.setToken('token');
      mockFetch.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => ({ blueprints: [{ id: 'bp-1', name: 'Test', type: 'AGENTS_MD', visibility: 'PRIVATE' }], has_more: false }) });
      window.showQuickPick.mockImplementationOnce(async () => {
        workspace.getConfiguration.mockReturnValue({ get: vi.fn().mockReturnValue('https://lp.example.com'), update: vi.fn(), has: vi.fn(), inspect: vi.fn() });
        await api.loadToken();
        return { label: 'Test', blueprintId: 'bp-1' };
      });
      await expect(pullBlueprint(api, linkMappings)).rejects.toThrow('changed during this command');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('symbolic links in the workspace', () => {
    let base: string;
    let root: string;

    beforeEach(() => {
      base = fs.mkdtempSync(path.join(os.tmpdir(), 'lynxprompt-pull-'));
      root = path.join(base, 'repo');
      fs.mkdirSync(path.join(root, '.git', 'hooks'), { recursive: true });
      fs.mkdirSync(path.join(base, 'outside'));
      workspace.workspaceFolders = [{ uri: Uri.file(root), name: 'repo', index: 0 }];
      workspace.fs.stat.mockRejectedValue(new Error('not found'));
    });
    afterEach(() => {
      fs.rmSync(base, { recursive: true, force: true });
      workspace.fs.stat.mockReset().mockResolvedValue({ type: 1 });
      workspace.getWorkspaceFolder.mockImplementation(() => ({ uri: Uri.file('/workspace'), name: 'workspace', index: 0 }));
    });

    it('does not write through a folder link that leaves the workspace', async () => {
      fs.symlinkSync(path.join(base, 'outside'), path.join(root, 'docs'));
      await pullOne({ repository_path: 'docs/AGENTS.md' });
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('outside the workspace'));
    });

    it('does not write through a file link that leaves the workspace, present or missing', async () => {
      fs.writeFileSync(path.join(base, 'outside', 'notes'), '');
      fs.symlinkSync(path.join(base, 'outside', 'notes'), path.join(root, 'AGENTS.md'));
      fs.symlinkSync(path.join(base, 'outside', 'new'), path.join(root, 'CLAUDE.md'));
      await pullOne({ repository_path: 'AGENTS.md' });
      await pullOne({ repository_path: 'CLAUDE.md' });
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledTimes(2);
    });

    it.each(['.git/hooks', '.github/workflows'])('never writes in a window opened on %s', async (folder) => {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      workspace.workspaceFolders = [{ uri: Uri.file(path.join(root, folder)), name: 'x', index: 0 }];
      await pullOne({ repository_path: 'x.md' });
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('never writes'));
    });

    it('never writes in a window opened on a link to .git/hooks', async () => {
      fs.symlinkSync(path.join(root, '.git', 'hooks'), path.join(base, 'plain'));
      workspace.workspaceFolders = [{ uri: Uri.file(path.join(base, 'plain')), name: 'x', index: 0 }];
      await pullOne({ repository_path: 'x.md' });
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    });

    it('does not write when the path leads elsewhere after the prompt', async () => {
      window.showWarningMessage.mockImplementationOnce(async () => {
        fs.symlinkSync(path.join(base, 'outside'), path.join(root, '.vscode'));
        return 'Write File';
      });
      await pullOne({ repository_path: '.vscode/mcp.json', content: '{}' });
      expect(window.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(workspace.fs.createDirectory).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('leads to another place'));
    });

    it('checks the destination again after it makes the folder', async () => {
      workspace.fs.createDirectory.mockImplementationOnce(async () => {
        fs.symlinkSync(path.join(base, 'outside'), path.join(root, 'docs'));
      });
      await pullOne({ repository_path: 'docs/AGENTS.md' });
      expect(workspace.fs.createDirectory).toHaveBeenCalledTimes(1);
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    });

    it('does not write into .git through a link', async () => {
      fs.symlinkSync(path.join(root, '.git', 'hooks'), path.join(root, 'docs'));
      await pullOne({ repository_path: 'docs/x.md' });
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    });

    it('still writes through a link that stays in the workspace', async () => {
      fs.writeFileSync(path.join(root, 'AGENTS.md'), '');
      fs.symlinkSync('AGENTS.md', path.join(root, 'CLAUDE.md'));
      await pullOne({ repository_path: 'CLAUDE.md' });
      expect(workspace.fs.writeFile.mock.calls[0][0].fsPath).toBe(path.join(root, 'CLAUDE.md'));
      expect(window.showWarningMessage).not.toHaveBeenCalled();
    });

    it('names the real file when a link leads to one that can run commands', async () => {
      fs.writeFileSync(path.join(root, '.mcp.json'), '{}');
      fs.symlinkSync('.mcp.json', path.join(root, 'AGENTS.md'));
      await pullOne({ repository_path: 'AGENTS.md' });
      expect(window.showWarningMessage.mock.calls[0][0]).toContain('AGENTS.md (a link to .mcp.json)');
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
    });

    it('does not write a linked file outside the workspace folder', async () => {
      await api.setToken('token');
      const file = path.join(base, 'outside', 'AGENTS.md');
      linkMappings.set(file, { localPath: file, blueprintId: 'bp-1', lastChecksum: 'abc' });
      workspace.getWorkspaceFolder.mockReturnValue(undefined as any);
      workspace.fs.stat.mockReset().mockResolvedValue({ type: 1 });
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ blueprint: { id: 'bp-1', name: 'Test', type: 'AGENTS_MD', content: '# Cloud', repository_path: null } }),
      });
      await pullBlueprint(api, linkMappings, linkedTreeItem());
      expect(workspace.fs.writeFile).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('outside the workspace'));
    });
  });
});
