import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { App } from '../src/app';
import { defaultConfig } from '../src/config';
import { connectGitHub, connectGitHubCli, listGitHubAccounts, readGitHubUser } from '../src/github';

vi.mock('../src/github', () => ({
  connectGitHub: vi.fn(),
  connectGitHubCli: vi.fn(),
  listGitHubAccounts: vi.fn(),
  readGitHubUser: vi.fn(),
}));

function createApp() {
  const app = new App({ initialConfig: defaultConfig, client: { cwd: '/repo' } } as ComponentProps<typeof App>);
  const access = app as unknown as {
    handleKey: (character: string, key: { name: string }) => void;
    runGitHub: (command: 'login', executable?: string) => Promise<void>;
    signInWithCredentialManager: () => Promise<void>;
  };
  vi.spyOn(app, 'setState').mockImplementation((update) => {
    const patch = typeof update === 'function' ? update(app.state, app.props) : update;
    if (patch) Object.assign(app.state, patch);
  });
  return { app, access, escape: () => access.handleKey('', { name: 'escape' }) };
}

describe('GitHub browser authorization', () => {
  it('aborts the GCM login and ignores its cancellation error after Esc', async () => {
    const { app, access, escape } = createApp();
    app.setState({ githubHelper: 'manager' });
    let loginSignal!: AbortSignal;
    vi.mocked(connectGitHub).mockImplementation((_helper, _cwd, signal) => {
      loginSignal = signal;
      return new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });

    const pending = access.signInWithCredentialManager();
    expect(app.state.modal).toMatchObject({ type: 'progress', cancelHint: 'githubCancelSignIn' });
    escape();
    await pending;

    expect(loginSignal.aborted).toBe(true);
    expect(app.state.busy).toBeUndefined();
    expect(app.state.modal).toEqual({ type: 'github' });
    expect(listGitHubAccounts).not.toHaveBeenCalled();
  });

  it('keeps the CLI account menu open if an abandoned login completes late', async () => {
    const { app, access, escape } = createApp();
    let finishLogin!: () => void;
    let loginSignal!: AbortSignal;
    vi.mocked(connectGitHubCli).mockImplementation((_executable, signal, showAuthorization) => {
      loginSignal = signal;
      showAuthorization('https://github.com/login/device', 'ABCD-1234');
      return new Promise<void>((resolve) => { finishLogin = resolve; });
    });

    const pending = access.runGitHub('login', 'gh');
    expect(app.state.modal).toMatchObject({ type: 'progress', lines: expect.arrayContaining(['One-time code: ABCD-1234']) });
    escape();
    finishLogin();
    await pending;

    expect(loginSignal.aborted).toBe(true);
    expect(app.state.busy).toBeUndefined();
    expect(app.state.modal).toEqual({ type: 'github' });
    expect(readGitHubUser).not.toHaveBeenCalled();
  });
});
