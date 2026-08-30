export type Language = 'en' | 'zh-CN' | 'zh-TW' | 'ja';
export type ThemeName = 'latte' | 'frappe' | 'macchiato' | 'mocha';

export interface CommitNode {
  hash: string;
  shortHash: string;
  author: string;
  relativeDate: string;
  date: string;
  subject: string;
  decorations: string;
  graph: string;
}

export interface FileChange {
  index: string;
  worktree: string;
  path: string;
  originalPath?: string;
}

export interface RemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface TagInfo {
  name: string;
  target: string;
  subject: string;
}

export interface RepositoryStatus {
  root: string;
  branch: string;
  upstream?: string;
  ahead: number;
  behind: number;
  files: FileChange[];
  commits: CommitNode[];
  branches: string[];
  remotes: RemoteInfo[];
  tags: TagInfo[];
}

export interface CommitDetail {
  hash: string;
  author: string;
  email: string;
  date: string;
  subject: string;
  body: string;
  stats: string;
}

export interface AppConfig {
  language: Language;
  theme: ThemeName;
  maxCommits: number;
}
