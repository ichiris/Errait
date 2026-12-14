import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CommitDetail, CommitNode, FileChange, RemoteInfo, RepositoryStatus, TagInfo } from './types';

const execFileAsync = promisify(execFile);
const maxCommandOutput = 10 * 1024 * 1024;

export interface OperationProgress {
  message: string;
  percent?: number;
}

export function parseOperationProgress(output: string): OperationProgress | undefined {
  const clean = output
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[^\S\r\n]+/g, ' ');
  const message = clean.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean).pop();
  if (!message) return undefined;
  const match = /(\d{1,3})(?:\.\d+)?%/.exec(message);
  const percent = match ? Math.max(0, Math.min(100, Number(match[1]))) : undefined;
  return { message: message.slice(-500), ...(percent === undefined ? {} : { percent }) };
}

function executeWithProgress(
  command: string,
  args: string[],
  cwd: string,
  onProgress?: (progress: OperationProgress) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const collect = (target: 'stdout' | 'stderr', chunk: Buffer | string): void => {
      const text = chunk.toString();
      if (target === 'stdout') stdout = (stdout + text).slice(-maxCommandOutput);
      else stderr = (stderr + text).slice(-maxCommandOutput);
      const progress = parseOperationProgress(text);
      if (progress) onProgress?.(progress);
    };
    child.stdout?.on('data', (chunk: Buffer) => collect('stdout', chunk));
    child.stderr?.on('data', (chunk: Buffer) => collect('stderr', chunk));
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      reject(new GitError(error.message));
    });
    child.once('close', (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) resolve(stdout.trimEnd());
      else {
        const message = (stderr || stdout || `${command} exited with code ${code ?? 'unknown'}.`).trim();
        reject(new GitError(message, stderr));
      }
    });
  });
}

export class GitError extends Error {
  constructor(message: string, public readonly stderr = '', public readonly exitCode?: number) {
    super(message);
    this.name = 'GitError';
  }
}

export type IdentityScope = 'global' | 'local';
export type IdentityField = 'name' | 'email';

function friendlyGraph(graph: string): string {
  return graph
    .replace(/\*/g, '●')
    .replace(/\|/g, '│')
    .replace(/\\/g, '╲')
    .replace(/\//g, '╱')
    .replace(/-/g, '─');
}

export function parseLog(output: string): CommitNode[] {
  const commits: CommitNode[] = [];
  for (const line of output.split(/\r?\n/)) {
    const marker = line.indexOf('\x1e');
    if (marker < 0) continue;
    const fields = line.slice(marker + 1).split('\x1f');
    if (fields.length < 7) continue;
    commits.push({
      graph: friendlyGraph(line.slice(0, marker).trimEnd()),
      hash: fields[0],
      shortHash: fields[1],
      author: fields[2],
      relativeDate: fields[3],
      date: fields[4],
      subject: fields[5],
      decorations: fields[6],
    });
  }
  return commits;
}

export function parseStatus(output: string): FileChange[] {
  if (output.includes('\0')) {
    const entries = output.split('\0');
    const files: FileChange[] = [];
    for (let position = 0; position < entries.length; position += 1) {
      const entry = entries[position];
      if (!entry) continue;
      const index = entry[0] || ' ';
      const worktree = entry[1] || ' ';
      const filePath = entry.slice(3);
      const renamed = index === 'R' || index === 'C' || worktree === 'R' || worktree === 'C';
      const originalPath = renamed ? entries[position + 1] : undefined;
      if (renamed) position += 1;
      files.push({ index, worktree, path: filePath, ...(originalPath ? { originalPath } : {}) });
    }
    return files;
  }
  return output.split(/\r?\n/).filter(Boolean).map((line) => {
    const index = line[0] || ' ';
    const worktree = line[1] || ' ';
    let filePath = line.slice(3);
    const renameMarker = filePath.indexOf(' -> ');
    const originalPath = renameMarker >= 0 ? filePath.slice(0, renameMarker) : undefined;
    if (renameMarker >= 0) filePath = filePath.slice(renameMarker + 4);
    return { index, worktree, path: filePath, ...(originalPath ? { originalPath } : {}) };
  });
}

export function parseRemotes(output: string): RemoteInfo[] {
  const remotes = new Map<string, RemoteInfo>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^(\S+)\s+(.+)\s+\((fetch|push)\)$/.exec(line);
    if (!match) continue;
    const [, name, url, kind] = match;
    const current = remotes.get(name) || { name, fetchUrl: '', pushUrl: '' };
    if (kind === 'fetch') current.fetchUrl = url;
    else current.pushUrl = url;
    remotes.set(name, current);
  }
  return [...remotes.values()];
}

export function parseTags(output: string): TagInfo[] {
  return output.split(/\r?\n/).filter(Boolean).map((line) => {
    const [name = '', target = '', subject = ''] = line.split(line.includes('\0') ? '\0' : '\x1f');
    return { name, target, subject };
  }).filter((tag) => Boolean(tag.name));
}

export function inferCloneDirectory(url: string): string {
  const clean = url.trim().replace(/[?#].*$/, '').replace(/[\\/]+$/, '');
  const segment = clean.split(/[\\/:]/).filter(Boolean).pop() || '';
  return segment.replace(/\.git$/i, '');
}

export class GitClient {
  public root?: string;

  constructor(public cwd: string) {}

  private async run(args: string[], allowFailure = false): Promise<string> {
    try {
      const result = await execFileAsync('git', args, {
        cwd: this.root || this.cwd,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: maxCommandOutput,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      });
      return result.stdout.trimEnd();
    } catch (error) {
      const problem = error as { code?: string | number; message: string; stderr?: string; stdout?: string };
      if (allowFailure) return (problem.stdout || '').trimEnd();
      const message = (problem.stderr || problem.stdout || problem.message).trim();
      throw new GitError(message || 'Git command failed.', problem.stderr || '', typeof problem.code === 'number' ? problem.code : undefined);
    }
  }

  async readIdentity(scope: IdentityScope): Promise<Record<IdentityField, string>> {
    const read = async (field: IdentityField): Promise<string> => {
      try {
        return await this.run(['config', `--${scope}`, '--get', `user.${field}`]);
      } catch (error) {
        if (error instanceof GitError && error.exitCode === 1) return '';
        throw error;
      }
    };
    const [name, email] = await Promise.all([read('name'), read('email')]);
    return { name, email };
  }

  async writeIdentity(scope: IdentityScope, field: IdentityField, value: string): Promise<void> {
    const args = ['config', `--${scope}`];
    const key = `user.${field}`;
    if (value) {
      await this.run([...args, '--replace-all', '--', key, value]);
      return;
    }
    try {
      await this.run([...args, '--unset-all', key]);
    } catch (error) {
      if (!(error instanceof GitError && error.exitCode === 5)) throw error;
    }
  }

  async isAvailable(): Promise<boolean> {
    try {
      await execFileAsync('git', ['--version'], { cwd: this.cwd, encoding: 'utf8', windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }

  gitInstallCommand(): string {
    if (process.platform === 'win32') return 'winget install --id Git.Git -e --source winget';
    return 'sudo apt-get update && sudo apt-get install -y git';
  }

  async installGitAutomatically(onProgress?: (progress: OperationProgress) => void): Promise<void> {
    if (process.platform === 'win32') {
      onProgress?.({ message: 'Starting Windows Package Manager…' });
      await executeWithProgress('winget', [
        'install', '--id', 'Git.Git', '-e', '--source', 'winget',
        '--accept-package-agreements', '--accept-source-agreements',
      ], this.cwd, onProgress);
      return;
    }
    if (process.platform !== 'linux') throw new GitError('Automatic Git installation is only supported on Windows and Linux.');
    const candidates = [
      { command: 'apt-get', args: ['install', '-y', 'git'] },
      { command: 'dnf', args: ['install', '-y', 'git'] },
      { command: 'pacman', args: ['-S', '--noconfirm', 'git'] },
      { command: 'zypper', args: ['--non-interactive', 'install', 'git'] },
      { command: 'apk', args: ['add', 'git'] },
    ];
    for (const candidate of candidates) {
      try {
        await execFileAsync(candidate.command, ['--version'], { encoding: 'utf8', windowsHide: true });
      } catch {
        continue;
      }
      const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
      const command = isRoot ? candidate.command : 'sudo';
      const args = isRoot ? candidate.args : ['-n', candidate.command, ...candidate.args];
      try {
        onProgress?.({ message: `Starting ${candidate.command}…` });
        await executeWithProgress(command, args, this.cwd, onProgress);
        return;
      } catch (error) {
        const problem = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
        throw new GitError((problem.stderr || problem.stdout || problem.message).trim());
      }
    }
    throw new GitError('No supported package manager was found. Install Git manually and restart Errait.');
  }

  async discover(): Promise<boolean> {
    const root = await this.run(['rev-parse', '--show-toplevel'], true);
    this.root = root ? path.resolve(root) : undefined;
    return Boolean(this.root);
  }

  async initialize(): Promise<void> {
    await this.run(['init', '-b', 'main']);
    await this.discover();
  }

  async status(maxCommits: number): Promise<RepositoryStatus> {
    if (!this.root && !(await this.discover())) throw new GitError('Not a Git repository.');
    const [branchRaw, upstream, porcelain, log, branchList, remoteList, tagList, syncRaw] = await Promise.all([
      this.run(['branch', '--show-current'], true),
      this.run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], true),
      this.run(['status', '--porcelain=v1', '-z', '--untracked-files=all']),
      this.run([
        'log', '--graph', '--all', '--date=short', `--max-count=${maxCommits}`,
        '--pretty=format:%x1e%H%x1f%h%x1f%an%x1f%ar%x1f%ad%x1f%s%x1f%D',
      ], true),
      this.run(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads/']),
      this.run(['remote', '-v'], true),
      this.run(['for-each-ref', '--sort=-creatordate', '--format=%(refname:short)%00%(objectname:short)%00%(subject)', 'refs/tags/'], true),
      this.run(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], true),
    ]);
    const sync = syncRaw.split(/\s+/).map(Number);
    return {
      root: this.root!,
      branch: branchRaw || 'HEAD',
      upstream: upstream || undefined,
      ahead: Number.isFinite(sync[0]) ? sync[0] : 0,
      behind: Number.isFinite(sync[1]) ? sync[1] : 0,
      files: parseStatus(porcelain),
      commits: parseLog(log),
      branches: branchList.split(/\r?\n/).filter(Boolean),
      remotes: parseRemotes(remoteList),
      tags: parseTags(tagList),
    };
  }

  async commitDetail(hash: string): Promise<CommitDetail> {
    const output = await this.run([
      'show', '--no-color', '--date=iso-strict', '--stat=44',
      '--format=%H%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%b%x1e', hash,
    ]);
    const marker = output.indexOf('\x1e');
    const fields = output.slice(0, marker).split('\x1f');
    return {
      hash: fields[0] || hash,
      author: fields[1] || '',
      email: fields[2] || '',
      date: fields[3] || '',
      subject: fields[4] || '',
      body: fields[5]?.trim() || '',
      stats: marker >= 0 ? output.slice(marker + 1).trim() : '',
    };
  }

  stageAll(): Promise<string> { return this.run(['add', '--all']); }
  stageFile(file: FileChange): Promise<string> {
    const paths = file.originalPath ? [file.originalPath, file.path] : [file.path];
    return this.run(['add', '--all', '--', ...paths]);
  }
  async unstageAll(): Promise<string> {
    const hasHead = Boolean(await this.run(['rev-parse', '--verify', 'HEAD'], true));
    return hasHead ? this.run(['restore', '--staged', '--', '.']) : this.run(['read-tree', '--empty']);
  }
  async unstageFile(file: FileChange): Promise<string> {
    const paths = file.originalPath ? [file.originalPath, file.path] : [file.path];
    const hasHead = Boolean(await this.run(['rev-parse', '--verify', 'HEAD'], true));
    return hasHead
      ? this.run(['restore', '--staged', '--', ...paths])
      : this.run(['rm', '--cached', '--force', '--ignore-unmatch', '--', ...paths]);
  }
  async fileDiff(file: FileChange, scope?: 'staged' | 'unstaged'): Promise<string> {
    const paths = file.originalPath ? [file.originalPath, file.path] : [file.path];
    const sections: string[] = [];
    if (scope !== 'unstaged' && file.index !== ' ' && file.index !== '?') {
      const staged = await this.run(['diff', '--cached', '--no-color', '--', ...paths], true);
      if (staged) sections.push(staged);
    }
    if (scope !== 'staged' && file.index === '?') {
      const untracked = await this.run(['diff', '--no-index', '--no-color', '--', '/dev/null', file.path], true);
      if (untracked) sections.push(untracked);
    } else if (scope !== 'staged' && file.worktree !== ' ') {
      const unstaged = await this.run(['diff', '--no-color', '--', ...paths], true);
      if (unstaged) sections.push(unstaged);
    }
    return sections.join('\n\n');
  }
  commitPatch(hash: string): Promise<string> {
    return this.run(['show', '--no-color', '--date=iso-strict', '--stat', '--patch', '--format=fuller', hash]);
  }
  compareCommits(base: string, target: string): Promise<string> {
    return this.run(['diff', '--no-color', '--stat', '--patch', base, target]);
  }
  compareWithWorktree(hash: string): Promise<string> {
    return this.run(['diff', '--no-color', '--stat', '--patch', hash, '--']);
  }
  revertCommit(hash: string): Promise<string> { return this.run(['revert', '--no-edit', hash]); }
  resetToCommit(hash: string, mode: 'soft' | 'mixed' | 'hard'): Promise<string> {
    return this.run(['reset', `--${mode}`, hash]);
  }
  createTag(name: string, target = 'HEAD'): Promise<string> { return this.run(['tag', name, target]); }
  deleteTag(name: string): Promise<string> { return this.run(['tag', '--delete', name]); }
  checkoutTag(name: string): Promise<string> { return this.run(['switch', '--detach', name]); }
  pushTags(): Promise<string> { return this.run(['push', '--tags']); }
  commit(message: string): Promise<string> { return this.run(['commit', '-m', message]); }
  pull(): Promise<string> { return this.run(['pull']); }
  async push(): Promise<string> {
    const upstream = await this.run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], true);
    if (upstream) return this.run(['push']);
    const branch = await this.run(['branch', '--show-current']);
    const remoteNames = (await this.run(['remote'], true)).split(/\r?\n/).filter(Boolean);
    const remote = remoteNames.includes('origin') ? 'origin' : remoteNames[0];
    if (!remote) return this.run(['push']);
    return this.run(['push', '--set-upstream', remote, branch]);
  }
  checkout(branch: string): Promise<string> { return this.run(['switch', branch]); }
  createBranch(branch: string): Promise<string> { return this.run(['switch', '-c', branch]); }
  renameBranch(branch: string, newName: string): Promise<string> { return this.run(['branch', '-m', branch, newName]); }
  deleteBranch(branch: string): Promise<string> { return this.run(['branch', '-d', branch]); }
  fetchAll(): Promise<string> { return this.run(['fetch', '--all', '--prune']); }
  fetchRemote(name: string): Promise<string> { return this.run(['fetch', '--prune', name]); }
  addRemote(name: string, url: string): Promise<string> { return this.run(['remote', 'add', name, url]); }
  setRemoteUrl(name: string, url: string): Promise<string> { return this.run(['remote', 'set-url', name, url]); }
  removeRemote(name: string): Promise<string> { return this.run(['remote', 'remove', name]); }

  async clone(url: string, destination?: string, onProgress?: (progress: OperationProgress) => void): Promise<string> {
    const targetName = destination?.trim() || inferCloneDirectory(url);
    if (!targetName) throw new GitError('Unable to determine the clone destination.');
    const args = ['clone', '--progress', '--', url];
    if (destination?.trim()) args.push(destination.trim());
    onProgress?.({ message: `Cloning into '${targetName}'…`, percent: 0 });
    const result = await executeWithProgress('git', args, this.root || this.cwd, onProgress);
    this.cwd = path.resolve(this.cwd, targetName);
    this.root = undefined;
    if (!(await this.discover())) throw new GitError('The cloned repository could not be opened.');
    return result;
  }
}
