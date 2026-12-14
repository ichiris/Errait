import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitClient, inferCloneDirectory, parseLog, parseOperationProgress, parseRemotes, parseStatus, parseTags } from '../src/git';

const temporaryDirectories: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('Git parsers', () => {
  it('parses graph log records', () => {
    const output = '* \u001eabcdef\u001fabcdef\u001fAda\u001f2 hours ago\u001f2026-01-01\u001fInitial commit\u001fHEAD -> main';
    expect(parseLog(output)).toEqual([expect.objectContaining({ graph: '●', hash: 'abcdef', author: 'Ada', subject: 'Initial commit' })]);
  });

  it('parses modified, staged and untracked paths', () => {
    expect(parseStatus('M  staged.ts\n M changed.ts\n?? new.ts\nR  old.ts -> renamed.ts')).toEqual([
      { index: 'M', worktree: ' ', path: 'staged.ts' },
      { index: ' ', worktree: 'M', path: 'changed.ts' },
      { index: '?', worktree: '?', path: 'new.ts' },
      { index: 'R', worktree: ' ', path: 'renamed.ts', originalPath: 'old.ts' },
    ]);
    expect(parseStatus('?? 文件 name.txt\0R  renamed file.txt\0old file.txt\0')).toEqual([
      { index: '?', worktree: '?', path: '文件 name.txt' },
      { index: 'R', worktree: ' ', path: 'renamed file.txt', originalPath: 'old file.txt' },
    ]);
  });

  it('parses remotes and clone destination names', () => {
    expect(parseRemotes('origin  https://example.com/repo.git (fetch)\norigin  git@example.com:repo.git (push)')).toEqual([
      { name: 'origin', fetchUrl: 'https://example.com/repo.git', pushUrl: 'git@example.com:repo.git' },
    ]);
    expect(inferCloneDirectory('https://github.com/ichiris/errait.git')).toBe('errait');
    expect(inferCloneDirectory('git@github.com:ichiris/errait.git')).toBe('errait');
    expect(parseTags('v2.0.0\x1f1234567\x1fRelease 2\nv1.0.0\x1f7654321\x1fRelease 1')).toEqual([
      { name: 'v2.0.0', target: '1234567', subject: 'Release 2' },
      { name: 'v1.0.0', target: '7654321', subject: 'Release 1' },
    ]);
  });

  it('parses command progress output', () => {
    expect(parseOperationProgress('\u001b[32mReceiving objects: 42% (21/50)\u001b[0m\r')).toEqual({
      message: 'Receiving objects: 42% (21/50)',
      percent: 42,
    });
    expect(parseOperationProgress('Preparing package manager…')).toEqual({ message: 'Preparing package manager…' });
  });
});

describe('GitClient', () => {
  it('edits global and repository commit identities and restores inheritance when cleared', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-identity-'));
    temporaryDirectories.push(directory);
    vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(directory, 'global.gitconfig'));
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    const client = new GitClient(directory);

    expect(await client.readIdentity('global')).toEqual({ name: '', email: '' });
    await client.writeIdentity('global', 'name', '陈 Example');
    await client.writeIdentity('global', 'email', 'global@example.com');
    await client.initialize();
    expect(await client.readIdentity('local')).toEqual({ name: '', email: '' });

    await client.writeIdentity('local', 'name', '-Project Author');
    await client.writeIdentity('local', 'email', '123+author@users.noreply.github.com');
    expect(await client.readIdentity('local')).toEqual({ name: '-Project Author', email: '123+author@users.noreply.github.com' });
    expect(await client.readIdentity('global')).toEqual({ name: '陈 Example', email: 'global@example.com' });

    await client.writeIdentity('local', 'email', '');
    await client.writeIdentity('local', 'email', '');
    const effectiveEmail = execFileSync('git', ['config', '--get', 'user.email'], { cwd: directory, encoding: 'utf8' });
    expect(effectiveEmail.trim()).toBe('global@example.com');
  });

  it('discovers a repository and reads its topology', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-test-'));
    temporaryDirectories.push(directory);
    execFileSync('git', ['init', '-b', 'main'], { cwd: directory });
    execFileSync('git', ['config', 'user.name', 'Errait Test'], { cwd: directory });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: directory });
    fs.writeFileSync(path.join(directory, 'hello.txt'), 'hello\n');
    execFileSync('git', ['add', 'hello.txt'], { cwd: directory });
    execFileSync('git', ['commit', '-m', 'First commit'], { cwd: directory });

    const client = new GitClient(directory);
    expect(await client.discover()).toBe(true);
    const status = await client.status(20);
    expect(status.branch).toBe('main');
    expect(status.commits[0]).toMatchObject({ subject: 'First commit', author: 'Errait Test' });
    expect(status.files).toEqual([]);
    const detail = await client.commitDetail(status.commits[0].hash);
    expect(detail.subject).toBe('First commit');
  });

  it('manages local branches and remotes', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-manage-'));
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-remote-'));
    temporaryDirectories.push(directory, bare);
    execFileSync('git', ['init', '-b', 'main'], { cwd: directory });
    execFileSync('git', ['config', 'user.name', 'Errait Test'], { cwd: directory });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: directory });
    execFileSync('git', ['commit', '--allow-empty', '-m', 'Initial'], { cwd: directory });
    execFileSync('git', ['init', '--bare'], { cwd: bare });

    const client = new GitClient(directory);
    await client.discover();
    await client.createBranch('feature');
    await client.renameBranch('feature', 'renamed');
    await client.checkout('main');
    await client.deleteBranch('renamed');
    await client.addRemote('origin', bare);
    expect((await client.status(20)).remotes[0]).toMatchObject({ name: 'origin', fetchUrl: bare });
    await client.fetchRemote('origin');
    await client.setRemoteUrl('origin', bare);
    await client.removeRemote('origin');
    expect((await client.status(20)).remotes).toEqual([]);
  });

  it('shows diffs and stages or unstages individual files', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-status-'));
    temporaryDirectories.push(directory);
    execFileSync('git', ['init', '-b', 'main'], { cwd: directory });
    execFileSync('git', ['config', 'user.name', 'Errait Test'], { cwd: directory });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: directory });
    fs.writeFileSync(path.join(directory, 'tracked.txt'), 'first\n');
    execFileSync('git', ['add', 'tracked.txt'], { cwd: directory });
    execFileSync('git', ['commit', '-m', 'Initial'], { cwd: directory });
    fs.writeFileSync(path.join(directory, 'tracked.txt'), 'first\nsecond\n');
    fs.writeFileSync(path.join(directory, 'new.txt'), 'new file\n');

    const client = new GitClient(directory);
    await client.discover();
    let files = (await client.status(20)).files;
    const tracked = files.find((file) => file.path === 'tracked.txt')!;
    const untracked = files.find((file) => file.path === 'new.txt')!;
    expect(await client.fileDiff(tracked)).toContain('+second');
    expect(await client.fileDiff(tracked, 'unstaged')).toContain('+second');
    expect(await client.fileDiff(tracked, 'staged')).toBe('');
    expect(await client.fileDiff(untracked)).toContain('+new file');
    expect(await client.fileDiff(untracked, 'unstaged')).toContain('+new file');

    await client.stageFile(untracked);
    files = (await client.status(20)).files;
    expect(files.find((file) => file.path === 'new.txt')?.index).toBe('A');
    await client.unstageFile(files.find((file) => file.path === 'new.txt')!);
    files = (await client.status(20)).files;
    expect(files.find((file) => file.path === 'new.txt')?.index).toBe('?');

    await client.stageAll();
    await client.unstageAll();
    expect((await client.status(20)).files.every((file) => file.index === ' ' || file.index === '?')).toBe(true);
  });

  it('manages tags, comparisons, revert and reset history', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-history-'));
    temporaryDirectories.push(directory);
    execFileSync('git', ['init', '-b', 'main'], { cwd: directory });
    execFileSync('git', ['config', 'user.name', 'Errait Test'], { cwd: directory });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: directory });
    fs.writeFileSync(path.join(directory, 'history.txt'), 'one\n');
    execFileSync('git', ['add', 'history.txt'], { cwd: directory });
    execFileSync('git', ['commit', '-m', 'First'], { cwd: directory });
    const first = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(directory, 'history.txt'), 'one\ntwo\n');
    execFileSync('git', ['commit', '-am', 'Second'], { cwd: directory });
    const second = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' }).trim();

    const client = new GitClient(directory);
    await client.discover();
    expect(await client.commitPatch(second)).toContain('Second');
    expect(await client.compareCommits(first, second)).toContain('+two');
    fs.writeFileSync(path.join(directory, 'history.txt'), 'one\ntwo\nthree\n');
    expect(await client.compareWithWorktree(second)).toContain('+three');
    await client.resetToCommit(second, 'hard');

    await client.createTag('v1.0.0', first);
    expect((await client.status(20)).tags).toEqual([
      expect.objectContaining({ name: 'v1.0.0', subject: 'First' }),
    ]);
    await client.checkoutTag('v1.0.0');
    expect((await client.status(20)).branch).toBe('HEAD');
    await client.checkout('main');
    await client.deleteTag('v1.0.0');
    expect((await client.status(20)).tags).toEqual([]);

    await client.resetToCommit(first, 'soft');
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' }).trim()).toBe(first);
    await client.resetToCommit(second, 'hard');
    expect(fs.readFileSync(path.join(directory, 'history.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('one\ntwo\n');
    await client.revertCommit(second);
    expect(fs.readFileSync(path.join(directory, 'history.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('one\n');
  });

  it('clones and opens a repository', async () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-source-'));
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'errait-clone-'));
    temporaryDirectories.push(source, parent);
    execFileSync('git', ['init', '-b', 'main'], { cwd: source });
    execFileSync('git', ['config', 'user.name', 'Errait Test'], { cwd: source });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: source });
    execFileSync('git', ['commit', '--allow-empty', '-m', 'Clone me'], { cwd: source });

    const client = new GitClient(parent);
    const progress: string[] = [];
    await client.clone(source, 'copy', (update) => progress.push(update.message));
    expect(client.root).toBe(path.join(parent, 'copy'));
    expect((await client.status(20)).commits[0].subject).toBe('Clone me');
    expect(progress.some((message) => message.includes("Cloning into 'copy'"))).toBe(true);
  });
});
