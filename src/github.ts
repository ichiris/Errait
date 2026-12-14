import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { configPath } from './config';

const run = promisify(execFile);
const options = { encoding: 'utf8', timeout: 10_000, windowsHide: true } as const;
const githubUrl = 'https://github.com';
const cliVersion = '2.107.0';
// SHA-256 digests from the official GitHub CLI release.
const cliChecksums: Readonly<Record<string, string | undefined>> = {
  windows_amd64: 'c3614688f33174151507c695fecdcf6cb66455106a6c6bcd765d6b1ef71c2135',
  windows_arm64: '1c5eb26bb083ac483871170dfeefb535803b69a327bbebee9b0baa0ca83b3a20',
  linux_amd64: '3ff57ee1d323cf8ccb836f8fa4e59b9490aec0ebf596478e90f2ddd796bbb270',
  linux_arm64: '2aa49071b5cc4665ae6f3af7d513f874fa9a648daf0aa4107f0630444ffbca1f',
};

const isWindows = process.platform === 'win32';
const cliBinary = isWindows ? 'gh.exe' : 'gh';
const cliPlatform = `${isWindows ? 'windows' : process.platform}_${process.arch === 'x64' ? 'amd64' : process.arch}`;
const cliDirectory = (): string => path.join(path.dirname(configPath()), 'tools', 'github-cli');

export type GitHubCredentialHelper = 'manager' | 'manager-core';

export async function findGitHubCredentialHelper(cwd: string): Promise<GitHubCredentialHelper | undefined> {
  try {
    const { stdout } = await run('git', ['config', '--get-urlmatch', 'credential.helper', githubUrl], { ...options, cwd });
    const helper = stdout.trim();
    if (helper !== 'manager' && helper !== 'manager-core') return undefined;
    const { stdout: help } = await run('git', [`credential-${helper}`, 'github', 'login', '--help'], { ...options, cwd });
    if (!help.includes('--browser')) return undefined;
    return helper;
  } catch {
    return undefined;
  }
}

export async function listGitHubAccounts(helper: GitHubCredentialHelper, cwd: string): Promise<string[]> {
  const { stdout, stderr } = await run('git', [`credential-${helper}`, 'github', 'list', '--url', githubUrl], { ...options, cwd });
  // GCM versions have printed the list to either stream. Only display account names.
  const accounts = (stdout.trim() || stderr.trim()).split(/\r?\n/).map((line) => line.trim());
  return [...new Set(accounts.filter((name) => /^[a-z\d][a-z\d-]{0,38}$/i.test(name)))];
}

export async function connectGitHub(helper: GitHubCredentialHelper, cwd: string): Promise<void> {
  await run('git', [`credential-${helper}`, 'github', 'login', '--url', githubUrl, '--browser'], {
    ...options, cwd, timeout: 300_000,
  });
}

export const githubCommands = {
  login: ['auth', 'login', '--hostname', 'github.com', '--web', '--git-protocol', 'https'],
  switch: ['auth', 'switch', '--hostname', 'github.com'],
  logout: ['auth', 'logout', '--hostname', 'github.com'],
  setupGit: ['auth', 'setup-git', '--hostname', 'github.com'],
};

export type GitHubCommand = keyof typeof githubCommands;

export async function findGitHubCli(): Promise<string | undefined> {
  for (const executable of ['gh', path.join(cliDirectory(), cliBinary)]) {
    try {
      await run(executable, ['--version'], options);
      return executable;
    } catch {
      continue;
    }
  }
}

export function canInstallGitHubCli(): boolean {
  return Boolean(cliChecksums[cliPlatform]);
}

export async function installGitHubCli(): Promise<string> {
  const checksum = cliChecksums[cliPlatform];
  if (!checksum) throw new Error('Unsupported GitHub CLI platform');
  const archiveBase = `gh_${cliVersion}_${cliPlatform}`;
  const archiveName = `${archiveBase}.${isWindows ? 'zip' : 'tar.gz'}`;
  const directory = cliDirectory();
  await fs.mkdir(directory, { recursive: true });
  const staging = await fs.mkdtemp(path.join(directory, '.install-'));
  try {
    const response = await fetch(`https://github.com/cli/cli/releases/download/v${cliVersion}/${archiveName}`, {
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) throw new Error(`GitHub CLI download failed (HTTP ${response.status})`);
    const data = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(data).digest('hex') !== checksum) throw new Error('GitHub CLI checksum mismatch');
    const archive = path.join(staging, archiveName);
    await fs.writeFile(archive, data);
    const tar = isWindows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const member = isWindows ? 'bin/gh.exe' : `${archiveBase}/bin/gh`;
    await run(tar, ['-xf', archive, '-C', staging, member], options);
    const extracted = path.join(staging, member);
    await fs.chmod(extracted, 0o755);
    await run(extracted, ['--version'], options);
    const executable = path.join(directory, cliBinary);
    await fs.rename(extracted, executable);
    return executable;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

export async function readGitHubUser(executable: string): Promise<string> {
  const { stdout } = await run(executable, ['api', '--hostname', 'github.com', 'user', '--jq', '.login'], options);
  return stdout.trim();
}
