import { describe, it, expect, vi, beforeEach } from 'vitest';
import { window, commands, createMockSecretStorage, workspace } from '../__mocks__/vscode';
import { LynxPromptApi } from '../../src/api';
import { signOut } from '../../src/commands/signOut';

// Mock fetch
vi.stubGlobal('fetch', vi.fn());

describe('signOut', () => {
  let secrets: ReturnType<typeof createMockSecretStorage>;
  let api: LynxPromptApi;

  beforeEach(() => {
    vi.clearAllMocks();
    secrets = createMockSecretStorage();
    api = new LynxPromptApi(secrets as any);
    workspace.getConfiguration.mockReturnValue({
      get: vi.fn().mockReturnValue('https://lynxprompt.com'),
      update: vi.fn(),
      has: vi.fn(),
      inspect: vi.fn(),
    });
  });

  it('shows message when not authenticated', async () => {
    await signOut(api);

    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'You are not signed in to LynxPrompt.'
    );
    expect(secrets.delete).not.toHaveBeenCalled();
  });

  it('does nothing when user cancels confirmation', async () => {
    await api.setToken('token');

    window.showWarningMessage.mockResolvedValueOnce(undefined);

    await signOut(api);

    expect(secrets.delete).not.toHaveBeenCalled();
  });

  it('clears token and updates context on confirm', async () => {
    await api.setToken('token');

    window.showWarningMessage.mockResolvedValueOnce('Sign Out');

    await signOut(api);

    expect(secrets.delete).toHaveBeenCalledWith('lynxprompt.token:https://lynxprompt.com');
    expect(commands.executeCommand).toHaveBeenCalledWith(
      'setContext',
      'lynxprompt.authenticated',
      false
    );
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      'Signed out of LynxPrompt.'
    );
  });

  it('revokes the token on the server before deleting it locally', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    vi.stubGlobal('fetch', mockFetch);
    await api.setToken('token');
    window.showWarningMessage.mockResolvedValueOnce('Sign Out');

    await signOut(api);

    expect(mockFetch).toHaveBeenCalledWith(
      'https://lynxprompt.com/api/cli-auth/revoke',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      })
    );
    expect(secrets.delete).toHaveBeenCalledWith('lynxprompt.token:https://lynxprompt.com');
  });

  it('refreshes blueprints after signing out', async () => {
    await api.setToken('token');

    window.showWarningMessage.mockResolvedValueOnce('Sign Out');

    await signOut(api);

    expect(commands.executeCommand).toHaveBeenCalledWith(
      'lynxprompt.refreshBlueprints'
    );
  });

  it('shows modal confirmation dialog', async () => {
    await api.setToken('token');

    window.showWarningMessage.mockResolvedValueOnce(undefined);

    await signOut(api);

    expect(window.showWarningMessage).toHaveBeenCalledWith(
      'Sign out of LynxPrompt?',
      { modal: true },
      'Sign Out'
    );
  });

  it('ends the sign-in it revoked, also when the server changes meanwhile', async () => {
    await secrets.store('lynxprompt.token:https://lp.example.com', 'own-token');
    await api.setToken('token');
    vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(async () => {
      workspace.getConfiguration.mockReturnValue({
        get: vi.fn().mockReturnValue('https://lp.example.com'),
        update: vi.fn(),
        has: vi.fn(),
        inspect: vi.fn(),
      });
      await api.loadToken();
      return { ok: true, status: 200, json: async () => ({}) };
    }));
    window.showWarningMessage.mockResolvedValueOnce('Sign Out');

    await signOut(api);

    expect(await secrets.get('lynxprompt.token:https://lynxprompt.com')).toBeUndefined();
    expect(await secrets.get('lynxprompt.token:https://lp.example.com')).toBe('own-token');
    expect(commands.executeCommand).toHaveBeenCalledWith('setContext', 'lynxprompt.authenticated', true);
  });
});
