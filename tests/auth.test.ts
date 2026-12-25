import { describe, it, expect, vi, beforeEach } from 'vitest';
import { window, env, createMockSecretStorage, workspace } from './__mocks__/vscode';
import { LynxPromptApi } from '../src/api';
import { performDeviceAuth } from '../src/auth';
import * as crypto from 'crypto';

// Mock global fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('performDeviceAuth', () => {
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

  // The auth module has a `sleep(2000)` call in its polling loop.
  // We override withProgress to simulate the polling flow without actually sleeping.

  it('opens browser with auth URL on init and returns true on completed', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          session_id: 'sess-1',
          auth_url: 'https://lynxprompt.com/auth?session=sess-1',
          expires_at: '2025-12-31',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'completed', token: 'new-token' }),
      });

    // Override withProgress to call task but with a cancellation token that
    // lets us control the polling. The key insight: we need setTimeout/sleep to resolve.
    // So we use real timers but mock withProgress to skip the actual sleep.
    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
        const progress = { report: vi.fn() };
        const cancellation = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
        // The task calls sleep() internally. We need to let it resolve.
        // By default, the real setTimeout will work fine since the poll
        // returns 'completed' on the first poll attempt.
        return task(progress, cancellation);
      }
    );

    const result = await performDeviceAuth(api);

    expect(result).toBe(true);
    expect(env.openExternal).toHaveBeenCalled();
    expect(api.token).toBe('new-token');
  }, 15000);

  it('polls with the verifier whose SHA-256 it sent as the code challenge', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ session_id: 'sess-1', auth_url: 'https://lynxprompt.com/auth', expires_at: '2099-01-01' }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'completed', token: 't' }) });
    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) =>
        task({ report: vi.fn() }, { isCancellationRequested: false, onCancellationRequested: vi.fn() })
    );

    await performDeviceAuth(api);

    const challenge = JSON.parse(mockFetch.mock.calls[0][1].body).code_challenge;
    const verifier = mockFetch.mock.calls[1][1].headers['X-CLI-Verifier'];
    expect(challenge).toBe(crypto.createHash('sha256').update(verifier).digest('base64url'));
  }, 15000);

  it('shows error if browser fails to open but still succeeds auth', async () => {
    env.openExternal.mockResolvedValueOnce(false);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          session_id: 'sess-1',
          auth_url: 'https://lynxprompt.com/auth',
          expires_at: '2025-12-31',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'completed', token: 'tk' }),
      });

    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
        const progress = { report: vi.fn() };
        const cancellation = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
        return task(progress, cancellation);
      }
    );

    const result = await performDeviceAuth(api);
    expect(result).toBe(true);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('Failed to open browser')
    );
  }, 15000);

  it('returns false when session expires', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          session_id: 'sess-1',
          auth_url: 'https://lynxprompt.com/auth',
          expires_at: '2025-12-31',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'expired' }),
      });

    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
        const progress = { report: vi.fn() };
        const cancellation = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
        return task(progress, cancellation);
      }
    );

    const result = await performDeviceAuth(api);
    expect(result).toBe(false);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('expired')
    );
  }, 15000);

  it('returns false when cancelled by user', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        session_id: 'sess-1',
        auth_url: 'https://lynxprompt.com/auth',
        expires_at: '2025-12-31',
      }),
    });

    // Cancellation token already set before the task runs
    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
        const progress = { report: vi.fn() };
        const cancellation = { isCancellationRequested: true, onCancellationRequested: vi.fn() };
        return task(progress, cancellation);
      }
    );

    const result = await performDeviceAuth(api);
    expect(result).toBe(false);
    expect(window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining('cancelled')
    );
  }, 15000);

  it('returns false and shows error on exception', async () => {
    mockFetch.mockRejectedValueOnce(new Error('Network error'));

    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
        const progress = { report: vi.fn() };
        const cancellation = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
        return task(progress, cancellation);
      }
    );

    const result = await performDeviceAuth(api);
    expect(result).toBe(false);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('Network error')
    );
  }, 15000);

  it('handles non-Error exception', async () => {
    mockFetch.mockRejectedValueOnce('string error');

    window.withProgress.mockImplementation(
      async (_opts: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
        const progress = { report: vi.fn() };
        const cancellation = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
        return task(progress, cancellation);
      }
    );

    const result = await performDeviceAuth(api);
    expect(result).toBe(false);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('Unknown error')
    );
  }, 15000);

  it.each([
    'https://elsewhere.example.com/auth/signin?cli_session=1',
    'https://lynxprompt.com.example.com/auth',
    'https://lynxprompt.com@example.com/auth',
    'https://name@lynxprompt.com/auth',
    'https://:word@lynxprompt.com/auth',
    'http://lynxprompt.com/auth',
    'https://lynxprompt.com:8443/auth',
    'blob:https://lynxprompt.com/auth',
    'vscode://some.extension/run',
    'file:///Applications',
    '/auth/signin',
    '',
  ])('opens only a sign-in page of the configured server, not %j', async (authUrl) => {
    env.openExternal.mockClear();
    mockFetch.mockReset().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ session_id: 's', auth_url: authUrl, expires_at: '2099-01-01' }),
    });

    expect(await performDeviceAuth(api)).toBe(false);

    expect(env.openExternal).not.toHaveBeenCalled();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining('not a plain page of that server')
    );
  });

  it('opens the address as it was parsed for the check', async () => {
    mockFetch
      .mockReset()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ session_id: 's', auth_url: 'https://lynxprompt.com\\@example.com/auth', expires_at: '2099-01-01' }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status: 'expired' }) });

    await performDeviceAuth(api);

    expect(env.openExternal.mock.calls[0][0].path).toBe('https://lynxprompt.com/@example.com/auth');
  }, 15000);

  it('stops when the configured server changes during sign-in', async () => {
    env.openExternal.mockImplementationOnce(async () => {
      workspace.getConfiguration.mockReturnValue({
        get: vi.fn().mockReturnValue('https://lp.example.com'),
        update: vi.fn(),
        has: vi.fn(),
        inspect: vi.fn(),
      });
      return true;
    });
    mockFetch.mockReset().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ session_id: 's', auth_url: 'https://lynxprompt.com/auth', expires_at: '2099-01-01', status: 'completed', token: 't' }),
    });

    expect(await performDeviceAuth(api)).toBe(false);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(secrets.store).not.toHaveBeenCalled();
  }, 15000);
});
