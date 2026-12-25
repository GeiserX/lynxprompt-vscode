import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { window, workspace, commands, Uri, createMockSecretStorage, resetAllMocks } from '../__mocks__/vscode';
import { LynxPromptApi } from '../../src/api';
import { pushConfig } from '../../src/commands/push';
import { LocalFileTreeItem } from '../../src/views/localFilesTree';
import type { LinkMapping, LocalConfigFile } from '../../src/types';

// Mock fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// Mock configDetector
vi.mock('../../src/utils/configDetector', () => ({
  computeFileChecksum: vi.fn().mockResolvedValue('checksum-abc'),
}));

describe('pushConfig', () => {
  let secrets: ReturnType<typeof createMockSecretStorage>;
  let api: LynxPromptApi;
  let linkMappings: Map<string, LinkMapping>;

  beforeEach(() => {
    vi.clearAllMocks();
    resetAllMocks();
    mockFetch.mockReset();
    secrets = createMockSecretStorage();
    api = new LynxPromptApi(secrets as any);
    linkMappings = new Map();
    workspace.getConfiguration.mockReturnValue({
      get: vi.fn().mockReturnValue('https://lynxprompt.com'),
      update: vi.fn(),
      has: vi.fn(),
      inspect: vi.fn(),
    });
  });

  it('shows error when not authenticated', async () => {
    await pushConfig(api, linkMappings);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      'Please sign in to LynxPrompt first.'
    );
  });

  it('opens file dialog when no item provided', async () => {
    await api.setToken('token');
    window.showOpenDialog.mockResolvedValueOnce(undefined);

    await pushConfig(api, linkMappings);

    expect(window.showOpenDialog).toHaveBeenCalled();
  });

  it('returns early when user cancels file dialog', async () => {
    await api.setToken('token');
    window.showOpenDialog.mockResolvedValueOnce(undefined);

    await pushConfig(api, linkMappings);

    expect(workspace.fs.readFile).not.toHaveBeenCalled();
  });

  it('uses file from open dialog and creates blueprint', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    // AGENTS.md auto-detects type, so no type QuickPick
    // Goes straight to create-new flow (no existing link mapping)
    window.showInputBox
      .mockResolvedValueOnce('My Blueprint')  // name
      .mockResolvedValueOnce('Description');   // description
    window.showQuickPick.mockResolvedValueOnce({ label: 'Private', value: 'PRIVATE' });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'new-1', name: 'My Blueprint' } }),
    });

    await pushConfig(api, linkMappings);

    expect(workspace.fs.readFile).toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalled();
  });

  it('prompts for blueprint type when not auto-detected', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/custom-file.txt');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    // Type can't be detected, QuickPick for type first - user cancels
    window.showQuickPick.mockResolvedValueOnce(undefined);

    await pushConfig(api, linkMappings);

    expect(window.showQuickPick).toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('warns on empty file content', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('   '));

    await pushConfig(api, linkMappings);

    expect(window.showWarningMessage).toHaveBeenCalledWith(
      'File is empty. Nothing to push.'
    );
  });

  it('updates existing linked blueprint', async () => {
    await api.setToken('token');

    const filePath = '/workspace/AGENTS.md';
    linkMappings.set(filePath, {
      localPath: filePath,
      server: 'https://lynxprompt.com',
      blueprintId: 'bp-1',
      lastChecksum: 'old-checksum',
    });

    const fileUri = Uri.file(filePath);
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Updated Content'));

    // User picks "Update existing blueprint"
    window.showQuickPick.mockResolvedValueOnce({
      label: 'Update existing blueprint',
      description: 'bp-1',
      action: 'update',
    });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'bp-1', name: 'Updated' } }),
    });

    await pushConfig(api, linkMappings);

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/blueprints/bp-1'),
      expect.objectContaining({ method: 'PUT' })
    );
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('bp-1 updated')
    );
  });

  it('sends repository_path on create, so a nested file pulls back to the same place', async () => {
    await api.setToken('token');
    const fileUri = Uri.file('/workspace/packages/api/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Package rules'));
    window.showInputBox.mockResolvedValueOnce('API rules').mockResolvedValueOnce('');
    window.showQuickPick.mockResolvedValueOnce({ label: 'Private', value: 'PRIVATE' });
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ blueprint: { id: 'new-1', content_checksum: 'remote-1' } }),
    });

    await pushConfig(api, linkMappings);

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.repository_path).toBe('packages/api/AGENTS.md');
    expect(body.type).toBe('AGENTS_MD');
    expect(linkMappings.get(fileUri.fsPath)?.remoteChecksum).toBe('remote-1');
  });

  describe('repository hierarchy', () => {
    const gitConfig = '[remote "origin"]\n\turl = git@github.com:GeiserX/LynxPrompt.git\n';
    const created = {
      ok: true,
      status: 201,
      json: async () => ({ blueprint: { id: 'new-1', content_checksum: 'remote-1' } }),
    };

    async function pushNested(): Promise<void> {
      await api.setToken('token');
      window.showOpenDialog.mockResolvedValueOnce([Uri.file('/workspace/packages/api/AGENTS.md')]);
      workspace.fs.readFile
        .mockResolvedValueOnce(Buffer.from('# Package rules'))
        .mockResolvedValueOnce(Buffer.from(gitConfig));
      window.showInputBox.mockResolvedValueOnce('API rules').mockResolvedValueOnce('');
      window.showQuickPick.mockResolvedValueOnce({ label: 'Private', value: 'PRIVATE' });
      await pushConfig(api, linkMappings);
    }

    function createBody(): Record<string, unknown> {
      const call = mockFetch.mock.calls.find(
        (c) => String(c[0]).endsWith('/api/v1/blueprints') && c[1].method === 'POST'
      );
      return JSON.parse(call![1].body);
    }

    it('creates the hierarchy under the normalized remote and sends hierarchy_id', async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ hierarchies: [], has_more: false }) })
        .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ hierarchy: { id: 'ha_new' } }) })
        .mockResolvedValueOnce(created);

      await pushNested();

      const hierarchyCall = mockFetch.mock.calls.find(
        (c) => String(c[0]).endsWith('/api/v1/hierarchies') && c[1].method === 'POST'
      );
      expect(JSON.parse(hierarchyCall![1].body)).toEqual({
        name: 'workspace',
        repository_root: 'eb2e56c7498b9899',
      });
      expect(createBody().hierarchy_id).toBe('ha_new');
      expect(createBody().repository_path).toBe('packages/api/AGENTS.md');
    });

    it('reuses a hierarchy made under the legacy raw-remote key', async () => {
      const { createHash } = await import('crypto');
      const legacy = createHash('sha256').update('git@github.com:GeiserX/LynxPrompt.git').digest('hex').slice(0, 16);
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ hierarchies: [{ id: 'ha_old', repository_root: legacy }], has_more: false }),
        })
        .mockResolvedValueOnce(created);

      await pushNested();

      expect(createBody().hierarchy_id).toBe('ha_old');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('still creates the blueprint, with a warning, when the hierarchy call fails', async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: 'Not found' }) })
        .mockResolvedValueOnce(created);

      await pushNested();

      expect(createBody().hierarchy_id).toBeUndefined();
      expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('hierarchy'));
      expect(linkMappings.get('/workspace/packages/api/AGENTS.md')?.blueprintId).toBe('new-1');
    });
  });

  it('pushes CODEX.md under the server type CODEX_MD, not CUSTOM', async () => {
    await api.setToken('token');
    const fileUri = Uri.file('/workspace/CODEX.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Codex'));
    window.showInputBox.mockResolvedValueOnce('Codex').mockResolvedValueOnce('');
    window.showQuickPick.mockResolvedValueOnce({ label: 'Private', value: 'PRIVATE' });
    mockFetch.mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ blueprint: { id: 'new-1' } }) });

    await pushConfig(api, linkMappings);

    expect(JSON.parse(mockFetch.mock.calls[0][1].body).type).toBe('CODEX_MD');
  });

  describe('updating a linked blueprint that changed in the cloud', () => {
    const filePath = '/workspace/AGENTS.md';
    const conflict = {
      ok: false,
      status: 409,
      statusText: 'Conflict',
      json: async () => ({ error: 'Conflict - blueprint has been modified' }),
    };

    beforeEach(async () => {
      await api.setToken('token');
      linkMappings.set(filePath, {
        localPath: filePath,
        server: 'https://lynxprompt.com',
        blueprintId: 'bp-1',
        lastChecksum: 'local-1',
        remoteChecksum: 'remote-1',
      });
      window.showOpenDialog.mockResolvedValueOnce([Uri.file(filePath)]);
      workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Local edit'));
      window.showQuickPick.mockResolvedValueOnce({ label: 'Update existing blueprint', action: 'update' });
    });

    it('sends the last seen checksum as expected_checksum and keeps the new one', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ blueprint: { id: 'bp-1', content_checksum: 'remote-2' } }),
      });

      await pushConfig(api, linkMappings);

      expect(JSON.parse(mockFetch.mock.calls[0][1].body).expected_checksum).toBe('remote-1');
      expect(linkMappings.get(filePath)?.remoteChecksum).toBe('remote-2');
    });

    it('asks before overwriting on 409 and writes nothing on Cancel', async () => {
      mockFetch.mockResolvedValueOnce(conflict);
      window.showWarningMessage.mockResolvedValueOnce('Cancel');

      await pushConfig(api, linkMappings);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(linkMappings.get(filePath)?.remoteChecksum).toBe('remote-1');
    });

    it('overwrites without the lock when the user picks Overwrite', async () => {
      mockFetch.mockResolvedValueOnce(conflict).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ blueprint: { id: 'bp-1', content_checksum: 'remote-3' } }),
      });
      window.showWarningMessage.mockResolvedValueOnce('Overwrite');

      await pushConfig(api, linkMappings);

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(JSON.parse(mockFetch.mock.calls[1][1].body).expected_checksum).toBeUndefined();
      expect(linkMappings.get(filePath)?.remoteChecksum).toBe('remote-3');
    });

    it('opens the diff on Show Diff instead of pushing', async () => {
      mockFetch.mockResolvedValueOnce(conflict);
      window.showWarningMessage.mockResolvedValueOnce('Show Diff');

      await pushConfig(api, linkMappings);

      expect(commands.executeCommand).toHaveBeenCalledWith('lynxprompt.diffBlueprint', expect.anything());
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  it('creates new blueprint from linked file when user chooses create', async () => {
    await api.setToken('token');

    const filePath = '/workspace/AGENTS.md';
    linkMappings.set(filePath, {
      localPath: filePath,
      server: 'https://lynxprompt.com',
      blueprintId: 'bp-1',
      lastChecksum: 'old',
    });

    const fileUri = Uri.file(filePath);
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    // First QuickPick: "Create new blueprint"
    window.showQuickPick
      .mockResolvedValueOnce({
        label: 'Create new blueprint',
        action: 'create',
      })
      // Second QuickPick: visibility
      .mockResolvedValueOnce({ label: 'Public', value: 'PUBLIC' });

    window.showInputBox
      .mockResolvedValueOnce('New BP')  // name
      .mockResolvedValueOnce('Desc');   // description

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'new-2', name: 'New BP' } }),
    });

    await pushConfig(api, linkMappings);

    expect(linkMappings.get(filePath)?.blueprintId).toBe('new-2');
  });

  it('returns early when user cancels name input', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    // No link mapping, goes straight to create flow
    window.showInputBox.mockResolvedValueOnce(undefined); // cancel name

    await pushConfig(api, linkMappings);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns early when user cancels visibility pick', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    window.showInputBox
      .mockResolvedValueOnce('My BP')  // name
      .mockResolvedValueOnce('');       // description
    window.showQuickPick.mockResolvedValueOnce(undefined); // cancel visibility

    await pushConfig(api, linkMappings);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('returns early when user cancels update/create choice', async () => {
    await api.setToken('token');

    const filePath = '/workspace/AGENTS.md';
    linkMappings.set(filePath, {
      localPath: filePath,
      server: 'https://lynxprompt.com',
      blueprintId: 'bp-1',
      lastChecksum: 'old',
    });

    const fileUri = Uri.file(filePath);
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    window.showQuickPick.mockResolvedValueOnce(undefined); // cancel choice

    await pushConfig(api, linkMappings);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refreshes both trees after creating a blueprint', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    window.showInputBox
      .mockResolvedValueOnce('BP')       // name
      .mockResolvedValueOnce(undefined); // no description (undefined)
    window.showQuickPick.mockResolvedValueOnce({ label: 'Private', value: 'PRIVATE' });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'bp-new', name: 'BP' } }),
    });

    await pushConfig(api, linkMappings);

    expect(commands.executeCommand).toHaveBeenCalledWith('lynxprompt.refreshBlueprints');
    expect(commands.executeCommand).toHaveBeenCalledWith('lynxprompt.refreshLocalFiles');
  });

  it('refreshes trees after updating an existing blueprint', async () => {
    await api.setToken('token');

    const filePath = '/workspace/AGENTS.md';
    linkMappings.set(filePath, {
      localPath: filePath,
      server: 'https://lynxprompt.com',
      blueprintId: 'bp-1',
      lastChecksum: 'old',
    });

    const fileUri = Uri.file(filePath);
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    window.showQuickPick.mockResolvedValueOnce({
      label: 'Update existing blueprint',
      description: 'bp-1',
      action: 'update',
    });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'bp-1', name: 'Updated' } }),
    });

    await pushConfig(api, linkMappings);

    expect(commands.executeCommand).toHaveBeenCalledWith('lynxprompt.refreshBlueprints');
    expect(commands.executeCommand).toHaveBeenCalledWith('lynxprompt.refreshLocalFiles');
  });

  it('handles LocalFileTreeItem item directly', async () => {
    await api.setToken('token');

    const configFile: LocalConfigFile = {
      absolutePath: '/workspace/AGENTS.md',
      relativePath: 'AGENTS.md',
      type: 'AGENTS_MD',
      status: 'untracked',
    };
    const treeItem = new LocalFileTreeItem(configFile);

    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# From Tree Item'));

    // Create new blueprint flow
    window.showInputBox
      .mockResolvedValueOnce('Tree BP')
      .mockResolvedValueOnce('Description');
    window.showQuickPick.mockResolvedValueOnce({ label: 'Private', value: 'PRIVATE' });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'bp-tree', name: 'Tree BP' } }),
    });

    await pushConfig(api, linkMappings, treeItem as any);

    expect(workspace.fs.readFile).toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalled();
    expect(linkMappings.get('/workspace/AGENTS.md')?.blueprintId).toBe('bp-tree');
  });

  it('handles vscode.Uri item directly', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/CLAUDE.md');
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# URI Content'));

    window.showInputBox
      .mockResolvedValueOnce('URI BP')
      .mockResolvedValueOnce('');
    window.showQuickPick.mockResolvedValueOnce({ label: 'Public', value: 'PUBLIC' });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'bp-uri', name: 'URI BP' } }),
    });

    await pushConfig(api, linkMappings, fileUri as any);

    expect(workspace.fs.readFile).toHaveBeenCalled();
    expect(linkMappings.get('/workspace/CLAUDE.md')?.blueprintId).toBe('bp-uri');
  });

  it('selects type via QuickPick for unrecognized file and creates blueprint', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/custom-file.txt');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Custom Content'));

    // First QuickPick: type selection
    window.showQuickPick.mockResolvedValueOnce({ label: 'Custom', type: 'CUSTOM' });

    // Create new blueprint flow
    window.showInputBox
      .mockResolvedValueOnce('Custom BP')
      .mockResolvedValueOnce('Custom desc');
    // Second QuickPick: visibility
    window.showQuickPick.mockResolvedValueOnce({ label: 'Team', value: 'TEAM' });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ blueprint: { id: 'bp-custom', name: 'Custom BP' } }),
    });

    await pushConfig(api, linkMappings);

    expect(mockFetch).toHaveBeenCalled();
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('Custom BP')
    );
  });

  it('returns early when empty file dialog result array', async () => {
    await api.setToken('token');
    window.showOpenDialog.mockResolvedValueOnce([]);

    await pushConfig(api, linkMappings);

    expect(workspace.fs.readFile).not.toHaveBeenCalled();
  });

  it('validates blueprint name is not empty', async () => {
    await api.setToken('token');

    const fileUri = Uri.file('/workspace/AGENTS.md');
    window.showOpenDialog.mockResolvedValueOnce([fileUri]);
    workspace.fs.readFile.mockResolvedValueOnce(Buffer.from('# Content'));

    // Capture the validateInput callback
    let validateInput: ((val: string) => string | null) | undefined;
    window.showInputBox.mockImplementation(async (opts: any) => {
      if (opts?.validateInput) {
        validateInput = opts.validateInput;
      }
      return undefined; // cancel
    });

    await pushConfig(api, linkMappings);

    // validateInput should have been captured from the name input
    expect(validateInput).toBeDefined();
    expect(validateInput!('')).toBe('Name is required');
    expect(validateInput!('   ')).toBe('Name is required');
    expect(validateInput!('Valid Name')).toBeNull();
  });

  const setUrl = (url: string) =>
    workspace.getConfiguration.mockReturnValue({
      get: vi.fn().mockReturnValue(url),
      update: vi.fn(),
      has: vi.fn(),
      inspect: vi.fn(),
    });

  describe('symbolic links', () => {
    let base: string;

    beforeEach(async () => {
      base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lynxprompt-push-')));
      fs.mkdirSync(path.join(base, 'repo'));
      fs.writeFileSync(path.join(base, 'dotfile.md'), '# Mine');
      fs.symlinkSync(path.join(base, 'dotfile.md'), path.join(base, 'repo', 'AGENTS.md'));
      fs.writeFileSync(path.join(base, 'repo', 'rules.md'), '# Rules');
      fs.symlinkSync('rules.md', path.join(base, 'repo', 'CLAUDE.md'));
      workspace.getWorkspaceFolder.mockReturnValue({ uri: Uri.file(path.join(base, 'repo')), name: 'repo', index: 0 });
      workspace.fs.readFile.mockResolvedValue(Buffer.from('# Mine'));
      await api.setToken('token');
    });
    afterEach(() => {
      fs.rmSync(base, { recursive: true, force: true });
      workspace.getWorkspaceFolder.mockReset().mockImplementation(() => ({ uri: Uri.file('/workspace'), name: 'workspace', index: 0 }));
    });

    it('asks before it reads a file outside the workspace folder, and names it', async () => {
      await pushConfig(api, linkMappings, Uri.file(path.join(base, 'repo', 'AGENTS.md')) as any);

      expect(window.showWarningMessage).toHaveBeenCalledWith(
        `Push ${path.join(base, 'dotfile.md')}?`,
        expect.objectContaining({ modal: true }),
        'Push File'
      );
      expect(workspace.fs.readFile).not.toHaveBeenCalled();
      expect(window.showInputBox).not.toHaveBeenCalled();
    });

    it('goes on after a yes', async () => {
      window.showWarningMessage.mockResolvedValueOnce('Push File');
      await pushConfig(api, linkMappings, Uri.file(path.join(base, 'repo', 'AGENTS.md')) as any);
      expect(workspace.fs.readFile).toHaveBeenCalled();
      expect(window.showInputBox).toHaveBeenCalled();
    });

    it('does not read a file that changed place while a prompt was open', async () => {
      const file = path.join(base, 'repo', 'notes.md');
      fs.writeFileSync(file, '# Notes');
      window.showQuickPick.mockImplementationOnce(async () => {
        fs.rmSync(file);
        fs.symlinkSync(path.join(base, 'dotfile.md'), file);
        return { type: 'CUSTOM' };
      });
      await pushConfig(api, linkMappings, Uri.file(file) as any);
      expect(workspace.fs.readFile).not.toHaveBeenCalled();
      expect(window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('leads to another file'));
    });

    it('does not ask for a link inside the folder, or a file in no folder', async () => {
      await pushConfig(api, linkMappings, Uri.file(path.join(base, 'repo', 'CLAUDE.md')) as any);
      workspace.getWorkspaceFolder.mockReturnValue(undefined as any);
      await pushConfig(api, linkMappings, Uri.file(path.join(base, 'dotfile.md')) as any);
      expect(window.showWarningMessage).not.toHaveBeenCalled();
      expect(window.showInputBox).toHaveBeenCalled();
    });
  });

  describe('the server of a linked blueprint', () => {
    const uri = Uri.file('/workspace/AGENTS.md') as any;
    const link = { localPath: '/workspace/AGENTS.md', blueprintId: 'bp-1', lastChecksum: 'abc' };

    beforeEach(async () => {
      workspace.fs.readFile.mockResolvedValue(Buffer.from('# Mine'));
      await secrets.store('lynxprompt.token:https://lp.example.com', 'own-token');
      await api.setToken('token');
    });

    it('does not offer to update a blueprint of another server', async () => {
      linkMappings.set(uri.fsPath, { ...link, server: 'https://lp.example.com' });
      await pushConfig(api, linkMappings, uri);
      expect(window.showQuickPick).not.toHaveBeenCalled();
      expect(window.showInputBox).toHaveBeenCalled();
    });

    it('stops when the server changes before the update or its retry', async () => {
      linkMappings.set(uri.fsPath, { ...link, server: 'https://lynxprompt.com' });
      window.showQuickPick.mockResolvedValue({ action: 'update' });
      mockFetch.mockResolvedValue({ ok: false, status: 409, statusText: 'Conflict', json: async () => ({ error: 'changed' }) });
      window.showWarningMessage.mockImplementationOnce(async () => {
        setUrl('https://lp.example.com');
        await api.loadToken();
        return 'Overwrite';
      });
      await expect(pushConfig(api, linkMappings, uri)).rejects.toThrow('changed during this command');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('stops when the server changes before the create', async () => {
      window.showInputBox.mockResolvedValue('Name');
      window.showQuickPick.mockImplementationOnce(async () => {
        setUrl('https://lp.example.com');
        await api.loadToken();
        return { value: 'PRIVATE' };
      });
      await expect(pushConfig(api, linkMappings, uri)).rejects.toThrow('changed during this command');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('asks once which server a link from an earlier version is for', async () => {
      linkMappings.set(uri.fsPath, link);
      window.showWarningMessage.mockResolvedValueOnce('Yes');
      window.showQuickPick.mockResolvedValue({ action: 'update' });
      mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ blueprint: { id: 'bp-1', content_checksum: 'x' } }) });
      await pushConfig(api, linkMappings, uri);
      await pushConfig(api, linkMappings, uri);
      expect(window.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(window.showWarningMessage.mock.calls[0][0]).toContain('https://lynxprompt.com');
      expect(linkMappings.get(uri.fsPath)?.server).toBe('https://lynxprompt.com');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it.each([undefined, 'No'])('sends nothing through that link after the answer %s', async (answer) => {
      linkMappings.set(uri.fsPath, link);
      window.showWarningMessage.mockResolvedValueOnce(answer);
      await pushConfig(api, linkMappings, uri);
      expect(window.showWarningMessage).toHaveBeenCalledTimes(1);
      expect(window.showQuickPick).not.toHaveBeenCalled();
      expect(window.showInputBox).toHaveBeenCalledTimes(answer ? 1 : 0);
      expect(linkMappings.get(uri.fsPath)).toEqual(link);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
