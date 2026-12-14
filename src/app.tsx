import React from 'react';
import type blessed from 'blessed';
import { saveConfig } from './config';
import { GitClient, type IdentityField, type IdentityScope, type OperationProgress } from './git';
import { canInstallGitHubCli, connectGitHub, connectGitHubCli, findGitHubCli, findGitHubCredentialHelper, githubCommands, installGitHubCli, listGitHubAccounts, readGitHubUser, type GitHubCommand, type GitHubCredentialHelper } from './github';
import { translate, type MessageKey } from './i18n';
import { visibleWindow } from './layout';
import { getTheme, panelStyle, type Theme } from './theme';
import { enableTextboxCursor } from './textbox';
import type { AppConfig, CommitDetail, CommitNode, FileChange, Language, RepositoryStatus, TagInfo, ThemeName } from './types';

type Area = 'graph' | 'actions' | 'detail';
type TextInputModal = 'commit' | 'newBranch' | 'renameBranch' | 'cloneUrl' | 'cloneDestination' | 'remoteName' | 'remoteUrl' | 'setRemoteUrl' | 'tagName' | 'identityName' | 'identityEmail';
type AccountMenu = 'accounts' | 'identity' | 'github';
type Modal = null
  | { type: TextInputModal; initialValue?: string }
  | { type: AccountMenu }
  | { type: 'confirm'; message: MessageKey; values?: Record<string, string | number>; action: () => Promise<void>; returnTo?: AccountMenu }
  | { type: 'branches' | 'branchActions' | 'remotes' | 'remoteActions' | 'changes' | 'commitActions' | 'resetModes' | 'tags' | 'tagActions' | 'settings' | 'languages' | 'themes' | 'gitInstall' }
  | { type: 'progress'; title: MessageKey; lines: string[]; percent?: number; cancelHint?: MessageKey }
  | { type: 'message'; title: MessageKey; text: string; returnTo?: 'changes' | AccountMenu };

const areas: Area[] = ['graph', 'actions', 'detail'];
const textInputModals = new Set<TextInputModal>(['commit', 'newBranch', 'renameBranch', 'cloneUrl', 'cloneDestination', 'remoteName', 'remoteUrl', 'setRemoteUrl', 'tagName', 'identityName', 'identityEmail']);
const languageOptions: Array<{ language: Language; label: MessageKey }> = [
  { language: 'en', label: 'languageEnglish' },
  { language: 'zh-CN', label: 'languageSimplifiedChinese' },
  { language: 'zh-TW', label: 'languageTraditionalChinese' },
  { language: 'ja', label: 'languageJapanese' },
];
const themeOptions: Array<{ theme: ThemeName; label: MessageKey }> = [
  { theme: 'latte', label: 'themeLatte' },
  { theme: 'frappe', label: 'themeFrappe' },
  { theme: 'macchiato', label: 'themeMacchiato' },
  { theme: 'mocha', label: 'themeMocha' },
];

interface Props {
  screen: blessed.Widgets.Screen;
  client: GitClient;
  initialConfig: AppConfig;
  onThemeChange: (theme: ThemeName) => void;
  onQuit: () => void;
}

interface State {
  config: AppConfig;
  repository?: RepositoryStatus;
  detail?: CommitDetail;
  repositoryDetected: boolean;
  gitAvailable: boolean;
  loading: boolean;
  busy?: MessageKey;
  flash?: string;
  area: Area;
  commitIndex: number;
  actionIndex: number;
  modal: Modal;
  modalIndex: number;
  comparisonBase?: CommitNode;
  changeSide: 'unstaged' | 'staged';
  unstagedIndex: number;
  stagedIndex: number;
  detailMaximized: boolean;
  identityScope: IdentityScope;
  identity: Record<IdentityField, string>;
  githubUser?: string;
  githubCli?: string;
  githubHelper?: GitHubCredentialHelper;
  githubAccounts?: string[];
}

export class App extends React.Component<Props, State> {
  state: State = {
    config: this.props.initialConfig,
    repositoryDetected: true,
    gitAvailable: true,
    loading: true,
    area: 'graph',
    commitIndex: 0,
    actionIndex: 0,
    modal: null,
    modalIndex: 0,
    changeSide: 'unstaged',
    unstagedIndex: 0,
    stagedIndex: 0,
    detailMaximized: false,
    identityScope: 'global',
    identity: { name: '', email: '' },
  };

  private input?: blessed.Widgets.TextboxElement;
  private detailPanel?: blessed.Widgets.ScrollableTextElement;
  private messagePanel?: blessed.Widgets.ScrollableTextElement;
  private detailRequest = 0;
  private flashTimer?: ReturnType<typeof setTimeout>;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private pendingCloneUrl = '';
  private pendingRemoteName = '';
  private selectedBranch = '';
  private selectedRemote = '';
  private selectedCommit?: CommitNode;
  private selectedTag?: TagInfo;
  private selectedTagIndex = 0;
  private pendingTagTarget = 'HEAD';
  private githubAuthorization?: AbortController;

  componentDidMount(): void {
    this.props.screen.on('keypress', this.handleKey);
    this.props.screen.on('resize', this.handleResize);
    void this.refresh(false);
  }

  componentDidUpdate(_: Props, previous: State): void {
    const modal = this.state.modal;
    if (modal !== previous.modal && modal && textInputModals.has(modal.type as TextInputModal)) {
      setTimeout(() => {
        if (this.state.modal !== modal) return;
        this.input?.setValue('initialValue' in modal ? modal.initialValue ?? '' : '');
        this.input?.focus();
        this.props.screen.render();
      }, 0);
    }
    if (this.state.modal !== previous.modal && this.state.modal?.type === 'message') {
      this.messagePanel?.setScroll(0);
    }
  }

  componentWillUnmount(): void {
    this.githubAuthorization?.abort();
    this.props.screen.off('keypress', this.handleKey);
    this.props.screen.off('resize', this.handleResize);
    if (this.flashTimer) clearTimeout(this.flashTimer);
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
  }

  private get theme(): Theme {
    return getTheme(this.state.config.theme);
  }

  private handleResize = (): void => {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = undefined;
      this.props.screen.realloc();
      this.forceUpdate(() => this.props.screen.render());
    }, 30);
  };

  private clearFlashTimer(): void {
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = undefined;
  }

  private showFlash(message: string): void {
    this.clearFlashTimer();
    this.setState({ flash: message });
    this.flashTimer = setTimeout(() => {
      this.flashTimer = undefined;
      this.setState({ flash: undefined });
    }, 2000);
  }

  private startProgress(action: MessageKey): void {
    this.clearFlashTimer();
    this.setState({
      busy: action,
      flash: undefined,
      modal: { type: 'progress', title: action, lines: [this.t('busy', { action: this.t(action) })] },
    });
  }

  private updateProgress(title: MessageKey, progress: OperationProgress): void {
    this.setState((state) => {
      const current = state.modal?.type === 'progress' && state.modal.title === title
        ? state.modal
        : { type: 'progress' as const, title, lines: [] };
      const lines = progress.message && current.lines[current.lines.length - 1] !== progress.message
        ? [...current.lines, progress.message].slice(-6)
        : current.lines;
      return { modal: { type: 'progress', title, lines, percent: progress.percent ?? current.percent } };
    });
  }

  private t = (key: MessageKey, values?: Record<string, string | number>): string =>
    translate(this.state.config.language, key, values);

  private actions(): MessageKey[] {
    if (!this.state.gitAvailable) return ['actionInstallGit', 'actionSettings', 'actionQuit'];
    if (!this.state.repositoryDetected) return ['actionInit', 'actionClone', 'actionAccounts', 'actionSettings', 'actionQuit'];
    const actions: MessageKey[] = ['actionRefresh', 'actionStatus', 'actionStageAll'];
    if (this.state.repository?.files.some((file) => file.index !== ' ' && file.index !== '?')) actions.push('actionUnstageAll');
    return [...actions, 'actionCommit', 'actionPull', 'actionPush', 'actionFetch', 'actionBranches', 'actionTags', 'actionRemotes', 'actionAccounts', 'actionSettings', 'actionQuit'];
  }

  private unstagedFiles(repository = this.state.repository): FileChange[] {
    return (repository?.files || []).filter((file) => file.index === '?' || file.worktree !== ' ');
  }

  private stagedFiles(repository = this.state.repository): FileChange[] {
    return (repository?.files || []).filter((file) => file.index !== ' ' && file.index !== '?');
  }

  private activeChange(): FileChange | undefined {
    return this.state.changeSide === 'unstaged'
      ? this.unstagedFiles()[this.state.unstagedIndex]
      : this.stagedFiles()[this.state.stagedIndex];
  }

  private commitActions(): MessageKey[] {
    const actions: MessageKey[] = ['commitView', 'commitCompareWorktree'];
    if (this.state.comparisonBase && this.state.comparisonBase.hash !== this.selectedCommit?.hash) actions.push('commitCompareBase');
    return [...actions, 'commitSetCompareBase', 'commitCreateTag', 'commitRevert', 'commitReset'];
  }

  private refresh = async (announce = true): Promise<void> => {
    this.clearFlashTimer();
    this.setState({ loading: true, flash: undefined });
    try {
      const gitAvailable = await this.props.client.isAvailable();
      if (!gitAvailable) {
        this.setState({ gitAvailable: false, repositoryDetected: false, repository: undefined, detail: undefined, loading: false, area: 'actions', actionIndex: 0 });
        return;
      }
      const detected = await this.props.client.discover();
      if (!detected) {
        this.setState({ gitAvailable: true, repositoryDetected: false, repository: undefined, detail: undefined, loading: false, area: 'actions', actionIndex: 0 });
        return;
      }
      const repository = await this.props.client.status(this.state.config.maxCommits);
      const commitIndex = Math.min(this.state.commitIndex, Math.max(0, repository.commits.length - 1));
      this.setState({ gitAvailable: true, repositoryDetected: true, repository, loading: false, commitIndex }, () => {
        if (announce) this.showFlash(this.t('successRefresh'));
      });
      void this.loadDetail(repository.commits[commitIndex]);
    } catch (error) {
      this.showError(error);
      this.setState({ loading: false });
    }
  };

  private async loadDetail(commit = this.state.repository?.commits[this.state.commitIndex]): Promise<void> {
    const request = ++this.detailRequest;
    if (!commit) {
      this.setState({ detail: undefined });
      return;
    }
    try {
      const detail = await this.props.client.commitDetail(commit.hash);
      if (request === this.detailRequest) {
        this.detailPanel?.setScroll(0);
        this.setState({ detail });
      }
    } catch {
      if (request === this.detailRequest) this.setState({ detail: undefined });
    }
  }

  private showError(error: unknown): void {
    const text = error instanceof Error ? error.message : String(error);
    this.setState({ busy: undefined, modal: { type: 'message', title: 'errorTitle', text } });
  }

  private run = async (action: MessageKey, operation: () => Promise<unknown>, success: MessageKey, values?: Record<string, string | number>): Promise<void> => {
    this.clearFlashTimer();
    this.setState({ busy: action, modal: null, flash: undefined });
    try {
      await operation();
      const detected = await this.props.client.discover();
      const repository = detected ? await this.props.client.status(this.state.config.maxCommits) : undefined;
      this.setState({ busy: undefined, repositoryDetected: detected, repository, commitIndex: 0 }, () => {
        this.showFlash(this.t(success, values));
      });
      if (repository?.commits[0]) void this.loadDetail(repository.commits[0]);
    } catch (error) {
      this.showError(error);
    }
  };

  private runWithProgress = async (
    action: MessageKey,
    operation: (onProgress: (progress: OperationProgress) => void) => Promise<unknown>,
    success: MessageKey,
  ): Promise<void> => {
    this.startProgress(action);
    try {
      await operation((progress) => this.updateProgress(action, progress));
      const detected = await this.props.client.discover();
      const repository = detected ? await this.props.client.status(this.state.config.maxCommits) : undefined;
      this.setState({ busy: undefined, modal: null, repositoryDetected: detected, repository, commitIndex: 0 }, () => {
        this.showFlash(this.t(success));
      });
      if (repository?.commits[0]) void this.loadDetail(repository.commits[0]);
    } catch (error) {
      this.showError(error);
    }
  };

  private openChanges = async (): Promise<void> => {
    this.setState({ busy: 'actionStatus' });
    try {
      const repository = await this.props.client.status(this.state.config.maxCommits);
      this.setState({
        busy: undefined,
        repository,
        modalIndex: 0,
        changeSide: this.unstagedFiles(repository).length ? 'unstaged' : 'staged',
        unstagedIndex: 0,
        stagedIndex: 0,
        modal: repository.files.length
          ? { type: 'changes' }
          : { type: 'message', title: 'changesTitle', text: this.t('noChanges') },
      });
    } catch (error) {
      this.showError(error);
    }
  };

  private activateAction(): void {
    const action = this.actions()[this.state.actionIndex];
    switch (action) {
      case 'actionRefresh': void this.refresh(); break;
      case 'actionStatus': void this.openChanges(); break;
      case 'actionStageAll': void this.run(action, () => this.props.client.stageAll(), 'successStage'); break;
      case 'actionUnstageAll': void this.run(action, () => this.props.client.unstageAll(), 'successUnstageAll'); break;
      case 'actionCommit': this.setState({ modal: { type: 'commit' } }); break;
      case 'actionPull': this.confirm('confirmPull', () => this.run(action, () => this.props.client.pull(), 'successPull')); break;
      case 'actionPush': this.confirm('confirmPush', () => this.run(action, () => this.props.client.push(), 'successPush')); break;
      case 'actionFetch': void this.run(action, () => this.props.client.fetchAll(), 'successFetch'); break;
      case 'actionBranches': this.setState({ modal: { type: 'branches' }, modalIndex: 0 }); break;
      case 'actionTags': this.setState({ modal: { type: 'tags' }, modalIndex: 0 }); break;
      case 'actionRemotes': this.setState({ modal: { type: 'remotes' }, modalIndex: 0 }); break;
      case 'actionClone': this.setState({ modal: { type: 'cloneUrl' } }); break;
      case 'actionAccounts': this.setState({ modal: { type: 'accounts' }, modalIndex: 0 }); break;
      case 'actionSettings': this.setState({ modal: { type: 'settings' }, modalIndex: 0 }); break;
      case 'actionInit': this.confirm('confirmInit', () => this.run(action, () => this.props.client.initialize(), 'successInit')); break;
      case 'actionInstallGit': this.setState({ modal: { type: 'gitInstall' }, modalIndex: 0 }); break;
      case 'actionQuit': this.confirm('confirmQuit', async () => this.props.onQuit()); break;
    }
  }

  private confirm(message: MessageKey, action: () => Promise<void>, values?: Record<string, string | number>): void {
    this.setState({ modal: { type: 'confirm', message, values, action } });
  }

  private handleKey = (_character: string, key: blessed.Widgets.Events.IKeyEventArg): void => {
    if (this.githubAuthorization && (key.name === 'escape' || key.full === 'C-c')) {
      const authorization = this.githubAuthorization;
      this.githubAuthorization = undefined;
      authorization.abort();
      if (key.full === 'C-c') this.props.onQuit();
      else this.setState({ busy: undefined, modal: { type: 'github' }, modalIndex: 0 });
      return;
    }
    if (key.full === 'C-c') {
      this.props.onQuit();
      return;
    }
    if (this.state.busy) return;
    if (this.state.modal) {
      this.handleModalKey(key);
      return;
    }
    if (this.state.detailMaximized) {
      if (key.name === 'escape' || key.name === 'enter') this.setState({ detailMaximized: false });
      else if (key.name === 'up' || key.name === 'down') {
        this.detailPanel?.scroll(key.name === 'up' ? -1 : 1);
        this.props.screen.render();
      }
      return;
    }
    if (key.name === 'escape') {
      this.confirm('confirmQuit', async () => this.props.onQuit());
      return;
    }
    if (key.name === 'left' || key.name === 'right') {
      const current = areas.indexOf(this.state.area);
      const delta = key.name === 'left' ? -1 : 1;
      this.setState({ area: areas[(current + delta + areas.length) % areas.length] });
      return;
    }
    if (key.name === 'up' || key.name === 'down') {
      const delta = key.name === 'up' ? -1 : 1;
      if (this.state.area === 'graph') {
        const count = this.state.repository?.commits.length || 0;
        if (count) {
          const commitIndex = Math.max(0, Math.min(count - 1, this.state.commitIndex + delta));
          this.setState({ commitIndex }, () => void this.loadDetail());
        }
      } else if (this.state.area === 'actions') {
        const actionIndex = Math.max(0, Math.min(this.actions().length - 1, this.state.actionIndex + delta));
        this.setState({ actionIndex });
      } else {
        this.detailPanel?.scroll(delta);
        this.props.screen.render();
      }
      return;
    }
    if (key.name === 'enter') {
      if (this.state.area === 'actions') this.activateAction();
      else if (this.state.area === 'graph') this.openCommitActions();
      else this.setState({ detailMaximized: !this.state.detailMaximized }, () => {
        this.detailPanel?.setScroll(0);
      });
    }
  };

  private openCommitActions(): void {
    const commit = this.state.repository?.commits[this.state.commitIndex];
    if (!commit) return;
    this.selectedCommit = commit;
    this.setState({ modal: { type: 'commitActions' }, modalIndex: 0 });
  }

  private handleModalKey(key: blessed.Widgets.Events.IKeyEventArg): void {
    const modal = this.state.modal;
    if (!modal) return;
    if (textInputModals.has(modal.type as TextInputModal)) {
      if (key.name === 'escape') {
        this.input?.cancel();
        const inIdentity = modal.type === 'identityName' || modal.type === 'identityEmail';
        this.setState({ modal: inIdentity ? { type: 'identity' } : null });
      }
      return;
    }
    if (modal.type === 'changes') {
      this.handleChangesKey(key);
      return;
    }
    if (modal.type === 'message') {
      if (key.name === 'up' || key.name === 'down') {
        this.messagePanel?.scroll(key.name === 'up' ? -1 : 1);
        this.props.screen.render();
      } else if (key.name === 'enter' || key.name === 'escape') {
        const nextModal: Modal = modal.returnTo ? { type: modal.returnTo } : null;
        this.setState({ modal: nextModal }, () => {
          this.props.screen.realloc();
          this.props.screen.render();
        });
      }
      return;
    }
    if (key.name === 'escape') {
      if (modal.type === 'identity' || modal.type === 'github') this.setState({ modal: { type: 'accounts' }, modalIndex: 0 });
      else if (modal.type === 'confirm' && modal.returnTo) this.setState({ modal: { type: modal.returnTo } });
      else if (modal.type === 'branchActions') this.setState({ modal: { type: 'branches' }, modalIndex: 0 });
      else if (modal.type === 'remoteActions') this.setState({ modal: { type: 'remotes' }, modalIndex: 0 });
      else if (modal.type === 'tagActions') this.setState({ modal: { type: 'tags' }, modalIndex: this.selectedTagIndex + 2 });
      else if (modal.type === 'resetModes') this.setState({ modal: { type: 'commitActions' }, modalIndex: this.commitActions().length - 1 });
      else if (modal.type === 'languages') this.setState({ modal: { type: 'settings' }, modalIndex: 0 });
      else if (modal.type === 'themes') this.setState({ modal: { type: 'settings' }, modalIndex: 1 });
      else this.setState({ modal: null });
      return;
    }
    if (modal.type === 'confirm') {
      if (key.name === 'enter') void modal.action();
      return;
    }
    const accountItems = this.accountItems(modal.type);
    const count = accountItems ? accountItems.length
      : modal.type === 'branches' ? (this.state.repository?.branches.length || 0) + 1
      : modal.type === 'remotes' ? (this.state.repository?.remotes.length || 0) + 1
      : modal.type === 'commitActions' ? this.commitActions().length
      : modal.type === 'resetModes' ? 3
      : modal.type === 'tags' ? (this.state.repository?.tags.length || 0) + 2
      : modal.type === 'tagActions' ? 4
      : modal.type === 'settings' || modal.type === 'languages' || modal.type === 'themes' ? 4
      : modal.type === 'gitInstall' ? 2
      : modal.type === 'branchActions' || modal.type === 'remoteActions' ? 3
      : 0;
    if (key.name === 'up' || key.name === 'down') {
      const delta = key.name === 'up' ? -1 : 1;
      this.setState({ modalIndex: Math.max(0, Math.min(count - 1, this.state.modalIndex + delta)) });
    } else if (key.name === 'enter') {
      if (accountItems) accountItems[this.state.modalIndex]?.activate();
      else if (modal.type === 'branches') this.activateBranch();
      else if (modal.type === 'branchActions') this.activateBranchAction();
      else if (modal.type === 'remotes') this.activateRemote();
      else if (modal.type === 'remoteActions') this.activateRemoteAction();
      else if (modal.type === 'commitActions') this.activateCommitAction();
      else if (modal.type === 'resetModes') this.activateResetMode();
      else if (modal.type === 'tags') this.activateTag();
      else if (modal.type === 'tagActions') this.activateTagAction();
      else if (modal.type === 'languages') this.activateLanguage();
      else if (modal.type === 'themes') this.activateTheme();
      else if (modal.type === 'gitInstall') this.activateGitInstall();
      else this.activateSetting();
    }
  }

  private handleChangesKey(key: blessed.Widgets.Events.IKeyEventArg): void {
    if (key.name === 'escape') {
      this.setState({ modal: null });
      return;
    }
    if (key.name === 'left' || key.name === 'right') {
      this.setState({ changeSide: key.name === 'left' ? 'unstaged' : 'staged' });
      return;
    }
    if (key.name === 'up' || key.name === 'down') {
      const side = this.state.changeSide;
      const files = side === 'unstaged' ? this.unstagedFiles() : this.stagedFiles();
      const field = side === 'unstaged' ? 'unstagedIndex' : 'stagedIndex';
      const current = this.state[field];
      const next = Math.max(0, Math.min(Math.max(0, files.length - 1), current + (key.name === 'up' ? -1 : 1)));
      this.setState({ [field]: next } as Pick<State, typeof field>);
      return;
    }
    const file = this.activeChange();
    if (!file) return;
    if (key.name === 'enter') {
      void this.viewFileDiff(file, this.state.changeSide);
    } else if (key.name === 'space') {
      void this.moveActiveChange(file, this.state.changeSide);
    }
  }

  private async moveActiveChange(file: FileChange, side: 'staged' | 'unstaged'): Promise<void> {
    this.setState({ busy: 'actionStatus' });
    try {
      if (side === 'unstaged') await this.props.client.stageFile(file);
      else await this.props.client.unstageFile(file);
      const repository = await this.props.client.status(this.state.config.maxCommits);
      const unstaged = this.unstagedFiles(repository);
      const staged = this.stagedFiles(repository);
      this.setState({
        busy: undefined,
        repository,
        changeSide: side === 'unstaged' && !unstaged.length ? 'staged' : side === 'staged' && !staged.length ? 'unstaged' : side,
        unstagedIndex: Math.min(this.state.unstagedIndex, Math.max(0, unstaged.length - 1)),
        stagedIndex: Math.min(this.state.stagedIndex, Math.max(0, staged.length - 1)),
      }, () => this.showFlash(this.t(side === 'unstaged' ? 'successStageFile' : 'successUnstageFile', { file: file.path })));
    } catch (error) {
      this.showError(error);
    }
  }

  private activateBranch(): void {
    if (this.state.modalIndex === 0) {
      this.setState({ modal: { type: 'newBranch' } });
      return;
    }
    const branch = this.state.repository?.branches[this.state.modalIndex - 1];
    if (branch) {
      this.selectedBranch = branch;
      this.setState({ modal: { type: 'branchActions' }, modalIndex: 0 });
    }
  }

  private activateBranchAction(): void {
    const branch = this.selectedBranch;
    if (!branch) return;
    if (this.state.modalIndex === 0) {
      void this.run('actionBranches', () => this.props.client.checkout(branch), 'successCheckout', { branch });
    } else if (this.state.modalIndex === 1) {
      this.setState({ modal: { type: 'renameBranch' } });
    } else {
      this.confirm('confirmDeleteBranch', () => this.run('actionBranches', () => this.props.client.deleteBranch(branch), 'successDeleteBranch', { branch }), { branch });
    }
  }

  private activateRemote(): void {
    if (this.state.modalIndex === 0) {
      this.setState({ modal: { type: 'remoteName' } });
      return;
    }
    const remote = this.state.repository?.remotes[this.state.modalIndex - 1];
    if (remote) {
      this.selectedRemote = remote.name;
      this.setState({ modal: { type: 'remoteActions' }, modalIndex: 0 });
    }
  }

  private activateRemoteAction(): void {
    const remote = this.selectedRemote;
    if (!remote) return;
    if (this.state.modalIndex === 0) {
      void this.run('actionFetch', () => this.props.client.fetchRemote(remote), 'successFetch');
    } else if (this.state.modalIndex === 1) {
      this.setState({ modal: { type: 'setRemoteUrl' } });
    } else {
      this.confirm('confirmRemoveRemote', () => this.run('actionRemotes', () => this.props.client.removeRemote(remote), 'successRemoveRemote', { remote }), { remote });
    }
  }

  private async viewFileDiff(file: FileChange, scope: 'staged' | 'unstaged'): Promise<void> {
    this.setState({ busy: 'actionStatus' });
    try {
      const text = await this.props.client.fileDiff(file, scope);
      this.setState({ busy: undefined, modal: { type: 'message', title: 'diffTitle', text: text || this.t('noDiff'), returnTo: 'changes' } }, () => {
        this.props.screen.realloc();
        this.messagePanel?.setScroll(0);
        this.props.screen.render();
      });
    } catch (error) {
      this.showError(error);
    }
  }

  private activateGitInstall(): void {
    if (this.state.modalIndex === 0) {
      void this.installGit();
    } else {
      this.setState({ modal: { type: 'message', title: 'gitInstallTitle', text: this.t('gitManualInstructions', { command: this.props.client.gitInstallCommand() }) } });
    }
  }

  private async installGit(): Promise<void> {
    this.startProgress('actionInstallGit');
    try {
      await this.props.client.installGitAutomatically((progress) => this.updateProgress('actionInstallGit', progress));
      const available = await this.props.client.isAvailable();
      this.setState({
        busy: undefined,
        gitAvailable: available,
        modal: available ? null : { type: 'message', title: 'gitInstallTitle', text: this.t('gitInstallRestart') },
      }, () => {
        if (available) void this.refresh(false);
      });
    } catch (error) {
      this.showError(error);
    }
  }

  private async showGitOutput(action: MessageKey, title: MessageKey, operation: () => Promise<string>, empty: MessageKey): Promise<void> {
    this.setState({ busy: action });
    try {
      const text = await operation();
      this.setState({ busy: undefined, modal: { type: 'message', title, text: text || this.t(empty) } });
    } catch (error) {
      this.showError(error);
    }
  }

  private activateCommitAction(): void {
    const commit = this.selectedCommit;
    const action = this.commitActions()[this.state.modalIndex];
    if (!commit || !action) return;
    switch (action) {
      case 'commitView':
        void this.showGitOutput(action, 'commitViewTitle', () => this.props.client.commitPatch(commit.hash), 'noDiff');
        break;
      case 'commitCompareWorktree':
        void this.showGitOutput(action, 'compareTitle', () => this.props.client.compareWithWorktree(commit.hash), 'noDifferences');
        break;
      case 'commitCompareBase': {
        const base = this.state.comparisonBase;
        if (base) void this.showGitOutput(action, 'compareTitle', () => this.props.client.compareCommits(base.hash, commit.hash), 'noDifferences');
        break;
      }
      case 'commitSetCompareBase':
        this.setState({ comparisonBase: commit, modal: null }, () => {
          this.showFlash(this.t('comparisonBaseSet', { commit: commit.shortHash }));
        });
        break;
      case 'commitCreateTag':
        this.pendingTagTarget = commit.hash;
        this.setState({ modal: { type: 'tagName' } });
        break;
      case 'commitRevert':
        this.confirm('confirmRevert', () => this.run(action, () => this.props.client.revertCommit(commit.hash), 'successRevert', { commit: commit.shortHash }), { commit: commit.shortHash });
        break;
      case 'commitReset':
        this.setState({ modal: { type: 'resetModes' }, modalIndex: 0 });
        break;
    }
  }

  private activateResetMode(): void {
    const commit = this.selectedCommit;
    if (!commit) return;
    const modes = ['soft', 'mixed', 'hard'] as const;
    const mode = modes[this.state.modalIndex];
    const confirmKey: MessageKey = mode === 'hard' ? 'confirmResetHard' : mode === 'mixed' ? 'confirmResetMixed' : 'confirmResetSoft';
    this.confirm(confirmKey, () => this.run('commitReset', () => this.props.client.resetToCommit(commit.hash, mode), 'successReset', {
      commit: commit.shortHash,
      mode: mode.toUpperCase(),
    }), { commit: commit.shortHash });
  }

  private activateTag(): void {
    if (this.state.modalIndex === 0) {
      this.pendingTagTarget = 'HEAD';
      this.setState({ modal: { type: 'tagName' } });
      return;
    }
    if (this.state.modalIndex === 1) {
      this.confirm('confirmPushTags', () => this.run('actionTags', () => this.props.client.pushTags(), 'successPushTags'));
      return;
    }
    const tagIndex = this.state.modalIndex - 2;
    const tag = this.state.repository?.tags[tagIndex];
    if (!tag) return;
    this.selectedTag = tag;
    this.selectedTagIndex = tagIndex;
    this.setState({ modal: { type: 'tagActions' }, modalIndex: 0 });
  }

  private activateTagAction(): void {
    const tag = this.selectedTag;
    if (!tag) return;
    if (this.state.modalIndex === 0) {
      void this.showGitOutput('actionTags', 'commitViewTitle', () => this.props.client.commitPatch(tag.name), 'noDiff');
    } else if (this.state.modalIndex === 1) {
      void this.showGitOutput('actionTags', 'compareTitle', () => this.props.client.compareWithWorktree(tag.name), 'noDifferences');
    } else if (this.state.modalIndex === 2) {
      this.confirm('confirmCheckoutTag', () => this.run('actionTags', () => this.props.client.checkoutTag(tag.name), 'successCheckoutTag', { tag: tag.name }), { tag: tag.name });
    } else {
      this.confirm('confirmDeleteTag', () => this.run('actionTags', () => this.props.client.deleteTag(tag.name), 'successDeleteTag', { tag: tag.name }), { tag: tag.name });
    }
  }

  private activateLanguage(): void {
    const option = languageOptions[this.state.modalIndex];
    if (!option) return;
    const config: AppConfig = { ...this.state.config, language: option.language };
    saveConfig(config);
    this.setState({ config, modal: { type: 'settings' }, modalIndex: 0 }, () => {
      this.showFlash(translate(config.language, 'languageChanged'));
    });
  }

  private activateTheme(): void {
    const option = themeOptions[this.state.modalIndex];
    if (!option) return;
    const config: AppConfig = { ...this.state.config, theme: option.theme };
    saveConfig(config);
    this.props.onThemeChange(option.theme);
    this.setState({ config, modal: { type: 'settings' }, modalIndex: 1 }, () => {
      this.props.screen.realloc();
      this.showFlash(this.t('themeChanged'));
    });
  }

  private accountItems(menu: string): Array<{ label: string; activate: () => void }> | undefined {
    switch (menu) {
      case 'accounts': {
        const items = [{ label: this.t('identityGlobal'), activate: () => void this.openIdentity('global') }];
        if (this.state.repositoryDetected) {
          items.push({ label: this.t('identityLocal'), activate: () => void this.openIdentity('local') });
        }
        items.push({ label: this.t('githubAccount'), activate: () => void this.openGitHub() });
        return items;
      }
      case 'identity':
        return (['name', 'email'] as const).map((field) => ({
          label: this.t(field === 'name' ? 'identityNameValue' : 'identityEmailValue', {
            value: this.state.identity[field] || this.t(this.state.identityScope === 'local' ? 'identityInherited' : 'identityUnset'),
          }),
          activate: () => this.setState({ modal: {
            type: field === 'name' ? 'identityName' : 'identityEmail', initialValue: this.state.identity[field],
          } }),
        }));
      case 'github': {
        const helper = this.state.githubHelper;
        if (helper) {
          return [
            { label: this.t('githubSignIn'), activate: () => void this.signInWithCredentialManager() },
            { label: this.t('githubSavedAccounts'), activate: () => void this.refreshCredentialManager(helper, true) },
            { label: this.t('githubUseCli'), activate: () => void this.openGitHubCli() },
          ];
        }
        if (!this.state.githubCli) {
          return [{ label: this.t('githubInstallAndSignIn'), activate: () => void this.installAndConnectGitHub() }];
        }
        return [
          { label: this.t('githubSignIn'), activate: () => void this.runGitHub('login') },
          { label: this.t('githubSwitch'), activate: () => void this.runGitHub('switch') },
          { label: this.t('githubSetup'), activate: () => this.confirmGitHub('setupGit', 'githubConfirmSetup') },
          { label: this.t('githubSignOut'), activate: () => this.confirmGitHub('logout', 'githubConfirmSignOut') },
        ];
      }
    }
  }

  private showAccountMessage(returnTo: AccountMenu, title: MessageKey, text: string): void {
    this.setState({ busy: undefined, modal: { type: 'message', title, text, returnTo } });
  }

  private async openIdentity(scope: IdentityScope): Promise<void> {
    this.setState({ busy: 'actionAccounts' });
    try {
      const identity = await this.props.client.readIdentity(scope);
      this.setState({ busy: undefined, identityScope: scope, identity, modal: { type: 'identity' }, modalIndex: 0 });
    } catch (error) {
      this.showAccountMessage('accounts', 'errorTitle', String(error));
    }
  }

  private async saveIdentity(field: IdentityField, value: string): Promise<void> {
    if (/[\x00-\x1f\x7f<>]/.test(value) || (field === 'email' && value && !/^[^\s@]+@[^\s@]+$/.test(value))) {
      this.showAccountMessage('identity', 'errorTitle', this.t(field === 'email' ? 'identityInvalidEmail' : 'identityInvalidName'));
      return;
    }
    this.setState({ busy: 'actionAccounts' });
    try {
      await this.props.client.writeIdentity(this.state.identityScope, field, value);
      this.setState(({ identity }) => ({ busy: undefined, identity: { ...identity, [field]: value }, modal: { type: 'identity' } }),
        () => this.showFlash(this.t('identitySaved')));
    } catch (error) {
      this.showAccountMessage('identity', 'errorTitle', String(error));
    }
  }

  private async openGitHub(): Promise<void> {
    this.setState({ busy: 'githubAccount' });
    const helper = await findGitHubCredentialHelper(this.githubDirectory());
    if (helper) {
      await this.refreshCredentialManager(helper);
      return;
    }
    await this.openGitHubCli();
  }

  private githubDirectory(): string {
    return this.props.client.root || this.props.client.cwd;
  }

  private async refreshCredentialManager(helper: GitHubCredentialHelper, showAccounts = false, signal?: AbortSignal): Promise<void> {
    this.setState({ busy: 'githubAccount' });
    const accounts = await listGitHubAccounts(helper, this.githubDirectory(), signal).catch(() => undefined);
    if (signal?.aborted) return;
    const text = accounts?.length ? accounts.map((name) => `@${name}`).join('\n')
      : this.t(accounts ? 'githubNoSavedAccounts' : 'githubCannotReadAccounts');
    const modal: Modal = showAccounts
      ? { type: 'message', title: 'githubSavedAccounts', text, returnTo: 'github' }
      : { type: 'github' };
    this.setState({ busy: undefined, githubHelper: helper, githubAccounts: accounts, modal, modalIndex: 0 });
  }

  private async authorizeGitHub(operation: (controller: AbortController) => Promise<void>): Promise<void> {
    const controller = new AbortController();
    this.githubAuthorization = controller;
    this.clearFlashTimer();
    this.setState({ busy: 'githubAccount', flash: undefined, modal: {
      type: 'progress', title: 'githubAccount', lines: [this.t('githubWaitingForBrowser')], cancelHint: 'githubCancelSignIn',
    } });
    try {
      await operation(controller);
    } catch {
      if (!controller.signal.aborted) this.showAccountMessage('github', 'errorTitle', this.t('githubBrowserFailed'));
    } finally {
      if (this.githubAuthorization === controller) this.githubAuthorization = undefined;
    }
  }

  private async signInWithCredentialManager(): Promise<void> {
    const helper = this.state.githubHelper;
    if (!helper) return;
    await this.authorizeGitHub(async ({ signal }) => {
      await connectGitHub(helper, this.githubDirectory(), signal);
      if (!signal.aborted) await this.refreshCredentialManager(helper, true, signal);
    });
  }

  private async openGitHubCli(): Promise<void> {
    this.setState({ busy: 'githubAccount' });
    const executable = await findGitHubCli();
    if (executable) {
      await this.refreshGitHub(executable);
      return;
    }
    if (!canInstallGitHubCli()) {
      this.showAccountMessage(this.state.githubHelper ? 'github' : 'accounts', 'githubAccount', this.t('githubMissingCli'));
      return;
    }
    this.setState({ busy: undefined, githubHelper: undefined, githubCli: undefined, githubUser: undefined, modal: { type: 'github' }, modalIndex: 0 });
  }

  private async installAndConnectGitHub(): Promise<void> {
    this.startProgress('githubInstallCli');
    let executable: string;
    try {
      executable = await installGitHubCli();
    } catch (error) {
      this.showAccountMessage('github', 'errorTitle', `${this.t('githubInstallFailed')}\n\n${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    // A user who already authorized another installation can continue with that account.
    if (await this.refreshGitHub(executable)) {
      this.confirmGitHub('setupGit', 'githubConfirmSetup');
    } else {
      await this.runGitHub('login', executable);
    }
  }

  private async refreshGitHub(executable: string, signal?: AbortSignal): Promise<string | undefined> {
    const githubUser = await readGitHubUser(executable, signal).catch(() => undefined);
    if (signal?.aborted) return undefined;
    this.setState({ busy: undefined, githubHelper: undefined, githubCli: executable, githubUser, modal: { type: 'github' }, modalIndex: 0 });
    return githubUser;
  }

  private confirmGitHub(command: GitHubCommand, message: MessageKey): void {
    this.setState({ modal: { type: 'confirm', message, action: () => this.runGitHub(command), returnTo: 'github' } });
  }

  private async runGitHub(command: GitHubCommand, executable = this.state.githubCli): Promise<void> {
    if (!executable) return;
    if (command === 'login') {
      await this.authorizeGitHub(async ({ signal }) => {
        await connectGitHubCli(executable, signal, (url, code) => {
          if (signal.aborted) return;
          const lines = [this.t('githubWaitingForBrowser'), url];
          if (code) lines.push(this.t('githubDeviceCode', { code }));
          this.setState({ modal: { type: 'progress', title: 'githubAccount', lines, cancelHint: 'githubCancelSignIn' } });
        });
        if (signal.aborted) return;
        if (await this.refreshGitHub(executable, signal)) this.confirmGitHub('setupGit', 'githubConfirmSetup');
      });
      return;
    }
    this.setState({ busy: 'githubAccount', modal: { type: 'github' } });
    try {
      await new Promise<void>((resolve, reject) => {
        // Account-switching and logout can prompt the user to select an account.
        const child = this.props.screen.spawn(executable, githubCommands[command], { stdio: 'inherit' });
        // Keep neo-blessed from exiting Errait when Ctrl+C cancels the child command.
        const cancel = (): void => { child.kill(); };
        process.on('SIGINT', cancel);
        child.once('close', () => process.off('SIGINT', cancel));
        child.once('error', reject);
        child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(this.t('githubCommandFailed'))));
      });
    } catch {
      const githubUser = await readGitHubUser(executable).catch(() => undefined);
      this.setState({ githubCli: executable, githubUser });
      this.showAccountMessage('github', 'errorTitle', this.t('githubCommandFailed'));
      return;
    }
    await this.refreshGitHub(executable);
  }

  private activateSetting(): void {
    if (this.state.modalIndex === 0) {
      const modalIndex = Math.max(0, languageOptions.findIndex((option) => option.language === this.state.config.language));
      this.setState({ modal: { type: 'languages' }, modalIndex });
    } else if (this.state.modalIndex === 1) {
      const modalIndex = Math.max(0, themeOptions.findIndex((option) => option.theme === this.state.config.theme));
      this.setState({ modal: { type: 'themes' }, modalIndex });
    } else if (this.state.modalIndex === 2) {
      const options = [50, 100, 200, 500];
      const current = options.indexOf(this.state.config.maxCommits);
      const config = { ...this.state.config, maxCommits: options[(current + 1) % options.length] };
      saveConfig(config);
      this.setState({ config }, () => void this.refresh(false));
    } else {
      this.setState({ modal: { type: 'message', title: 'settingAbout', text: this.t('aboutText') } });
    }
  }

  private submitText = (value: string): void => {
    const modal = this.state.modal;
    const text = value.trim();
    if (!modal) return;
    const invalid = (message: MessageKey): void => this.setState({ modal: { type: 'message', title: 'errorTitle', text: this.t(message) } });
    switch (modal.type) {
      case 'identityName':
      case 'identityEmail':
        void this.saveIdentity(modal.type === 'identityName' ? 'name' : 'email', text);
        break;
      case 'commit':
        if (!text) return invalid('commitEmpty');
        void this.run('actionCommit', () => this.props.client.commit(text), 'successCommit');
        break;
      case 'newBranch':
        if (!text) return invalid('branchEmpty');
        void this.run('actionBranches', () => this.props.client.createBranch(text), 'successBranch', { branch: text });
        break;
      case 'renameBranch':
        if (!text) return invalid('branchEmpty');
        void this.run('actionBranches', () => this.props.client.renameBranch(this.selectedBranch, text), 'successRenameBranch', { branch: text });
        break;
      case 'cloneUrl':
        if (!text) return invalid('cloneUrlEmpty');
        this.pendingCloneUrl = text;
        this.setState({ modal: { type: 'cloneDestination' } });
        break;
      case 'cloneDestination':
        void this.runWithProgress(
          'actionClone',
          (onProgress) => this.props.client.clone(this.pendingCloneUrl, text || undefined, onProgress),
          'successClone',
        );
        break;
      case 'remoteName':
        if (!text) return invalid('remoteNameEmpty');
        this.pendingRemoteName = text;
        this.setState({ modal: { type: 'remoteUrl' } });
        break;
      case 'remoteUrl':
        if (!text) return invalid('remoteUrlEmpty');
        void this.run('actionRemotes', () => this.props.client.addRemote(this.pendingRemoteName, text), 'successAddRemote', { remote: this.pendingRemoteName });
        break;
      case 'setRemoteUrl':
        if (!text) return invalid('remoteUrlEmpty');
        void this.run('actionRemotes', () => this.props.client.setRemoteUrl(this.selectedRemote, text), 'successSetRemote', { remote: this.selectedRemote });
        break;
      case 'tagName':
        if (!text) return invalid('tagNameEmpty');
        void this.run('actionTags', () => this.props.client.createTag(text, this.pendingTagTarget), 'successCreateTag', { tag: text });
        break;
    }
  };

  private renderGraph(): React.ReactNode {
    const { repository, commitIndex } = this.state;
    const theme = this.theme;
    if (this.state.loading) return <blessed-text top={1} left={2} content={this.t('loading')} style={{ fg: theme.yellow, bg: theme.base }} />;
    if (!this.state.gitAvailable) return <blessed-text top={1} left={2} right={2} content={this.t('gitNotInstalled')} style={{ fg: theme.peach, bg: theme.base }} />;
    if (!this.state.repositoryDetected) return <blessed-text top={1} left={2} content={this.t('notRepository')} style={{ fg: theme.peach, bg: theme.base }} />;
    if (!repository?.commits.length) return <blessed-text top={1} left={2} content={this.t('noCommits')} style={{ fg: theme.overlay1, bg: theme.base }} />;

    const visibleRows = Math.max(1, this.layout().graphHeight - 2);
    const { start, end } = visibleWindow(repository.commits.length, commitIndex, visibleRows);
    return repository.commits.slice(start, end).map((node, offset) => {
      const index = start + offset;
      const selected = this.state.area === 'graph' && index === commitIndex;
      const decoration = node.decorations ? `  ${node.decorations}` : '';
      const comparison = this.state.comparisonBase?.hash === node.hash ? `  [${this.t('comparisonBaseMarker')}]` : '';
      const content = `${selected ? '>' : ' '} ${node.graph.padEnd(10)} ${node.shortHash}  ${node.subject}${decoration}${comparison}  · ${node.author}, ${node.relativeDate}`;
      return <blessed-text key={node.hash} top={offset} left={1} right={1} height={1} content={content} style={{
        fg: selected ? theme.mauve : (node.decorations ? theme.lavender : theme.text),
        bg: theme.base,
        bold: selected,
      }} />;
    });
  }

  private renderActions(): React.ReactNode {
    const actions = this.actions();
    const theme = this.theme;
    const visibleRows = Math.max(1, this.layout().lowerHeight - 2);
    const { start, end } = visibleWindow(actions.length, this.state.actionIndex, visibleRows);
    return actions.slice(start, end).map((action, offset) => {
      const index = start + offset;
      const selected = this.state.area === 'actions' && index === this.state.actionIndex;
      const marker = selected ? '>' : offset === 0 && start > 0 ? '↑' : offset === end - start - 1 && end < actions.length ? '↓' : ' ';
      return <blessed-text key={action} top={offset} left={1} right={1} height={1} content={`${marker} ${this.t(action)}`} style={{
        fg: selected ? theme.blue : theme.text,
        bg: theme.base,
        bold: selected,
      }} />;
    });
  }

  private fileState(file: FileChange): string {
    if (file.index === '?') return this.t('untracked');
    const states: string[] = [];
    if (file.index !== ' ') states.push(this.t('staged'));
    if (file.worktree !== ' ') states.push(this.t('unstaged'));
    return states.join(' + ') || this.t('unchanged');
  }

  private formatFile(file: FileChange): string {
    const renamed = file.originalPath ? `${file.originalPath} → ${file.path}` : file.path;
    return `${file.index}${file.worktree} ${renamed} (${this.fileState(file)})`;
  }

  private fileSummary(limit = 8): string {
    const files = this.state.repository?.files || [];
    if (!files.length) return this.t('clean');
    const lines = files.slice(0, limit).map((file) => this.formatFile(file));
    if (files.length > limit) lines.push(this.t('moreFiles', { count: files.length - limit }));
    return lines.join('\n');
  }

  private detailText(): string {
    const detail = this.state.detail;
    const worktree = `${this.t('worktreeTitle')}\n${this.fileSummary()}`;
    if (!detail) return `${worktree}\n\n${this.t('detailSelect')}`;
    return [
      worktree,
      '',
      this.t('selectedCommitTitle'),
      `${this.t('commit')}: ${detail.hash}`,
      `${this.t('author')}: ${detail.author} <${detail.email}>`,
      `${this.t('date')}: ${detail.date}`,
      '', detail.subject, detail.body, detail.stats,
    ].filter((value, index, values) => value !== '' || values[index - 1] !== '').join('\n');
  }

  private inputMessages(type: TextInputModal): { title: MessageKey; placeholder: MessageKey } {
    switch (type) {
      case 'commit': return { title: 'commitPrompt', placeholder: 'commitPlaceholder' };
      case 'newBranch': return { title: 'branchPrompt', placeholder: 'branchPlaceholder' };
      case 'renameBranch': return { title: 'renameBranchPrompt', placeholder: 'renameBranchPlaceholder' };
      case 'cloneUrl': return { title: 'cloneUrlPrompt', placeholder: 'cloneUrlPlaceholder' };
      case 'cloneDestination': return { title: 'cloneDestinationPrompt', placeholder: 'cloneDestinationPlaceholder' };
      case 'remoteName': return { title: 'remoteNamePrompt', placeholder: 'remoteNamePlaceholder' };
      case 'remoteUrl':
      case 'setRemoteUrl': return { title: 'remoteUrlPrompt', placeholder: 'remoteUrlPlaceholder' };
      case 'tagName': return { title: 'tagNamePrompt', placeholder: 'tagNamePlaceholder' };
      case 'identityName': return { title: 'identityNamePrompt', placeholder: 'identityInputHint' };
      case 'identityEmail': return { title: 'identityEmailPrompt', placeholder: 'identityInputHint' };
    }
  }

  private layout(): { graphHeight: number; lowerHeight: number; actionWidth: string; detailLeft: string } {
    const screenHeight = typeof this.props.screen.height === 'number' ? this.props.screen.height : Number(this.props.screen.height) || 24;
    const screenWidth = typeof this.props.screen.width === 'number' ? this.props.screen.width : Number(this.props.screen.width) || 80;
    const usableHeight = Math.max(6, screenHeight - 2);
    let lowerHeight = Math.max(6, Math.round(usableHeight * 0.4));
    let graphHeight = usableHeight - lowerHeight;
    if (graphHeight < 5) {
      graphHeight = 5;
      lowerHeight = Math.max(3, usableHeight - graphHeight);
    }
    const actionWidth = screenWidth < 90 ? '45%' : '36%';
    return { graphHeight, lowerHeight, actionWidth, detailLeft: actionWidth };
  }

  private renderChangeColumn(side: 'unstaged' | 'staged', left: string, width: string): React.ReactNode {
    const theme = this.theme;
    const files = side === 'unstaged' ? this.unstagedFiles() : this.stagedFiles();
    const index = side === 'unstaged' ? this.state.unstagedIndex : this.state.stagedIndex;
    const active = this.state.changeSide === side;
    const screenHeight = typeof this.props.screen.height === 'number' ? this.props.screen.height : Number(this.props.screen.height) || 24;
    const rows = Math.max(1, screenHeight - 7);
    const { start, end } = visibleWindow(files.length, index, rows);
    return <box key={side} top={0} bottom={2} left={left} width={width} border={{ type: 'line' }}
      label={this.t(side === 'unstaged' ? 'unstagedChangesTitle' : 'stagedChangesTitle')}
      style={{ ...panelStyle(theme), border: { fg: active ? theme.teal : theme.surface2, bg: theme.base } }}>
      {!files.length && <blessed-text top={1} left={2} right={2} content={this.t(side === 'unstaged' ? 'noUnstagedChanges' : 'noStagedChanges')} style={{ fg: theme.overlay1, bg: theme.base }} />}
      {files.slice(start, end).map((file, offset) => {
        const itemIndex = start + offset;
        const selected = active && itemIndex === index;
        const marker = selected ? '>' : offset === 0 && start > 0 ? '↑' : offset === end - start - 1 && end < files.length ? '↓' : ' ';
        const renamed = file.originalPath ? `${file.originalPath} → ${file.path}` : file.path;
        const code = side === 'unstaged' ? (file.index === '?' ? '?' : file.worktree) : file.index;
        return <blessed-text key={`${side}-${file.path}`} top={offset} left={1} right={1} height={1}
          content={`${marker} ${code} ${renamed}`} style={{ fg: selected ? theme.teal : theme.text, bg: theme.base, bold: selected }} />;
      })}
    </box>;
  }

  private renderChangesModal(): React.ReactNode {
    const theme = this.theme;
    return <box key="changes-modal" top={0} bottom={2} left={0} right={0} border={{ type: 'line' }} label={this.t('changesTitle')}
      style={{ ...panelStyle(theme), border: { fg: theme.mauve, bg: theme.base } }}>
      {this.renderChangeColumn('unstaged', '0%', '50%')}
      {this.renderChangeColumn('staged', '50%', '50%')}
      <blessed-text bottom={0} left={1} right={1} height={1} content={this.t('changesHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
    </box>;
  }

  private renderModal(): React.ReactNode {
    const modal = this.state.modal;
    if (!modal) return null;
    if (modal.type === 'changes') return this.renderChangesModal();
    const theme = this.theme;
    const common = { left: 'center' as const, top: 'center' as const, width: '70%', height: 9, border: { type: 'line' as const }, shadow: true, style: { ...panelStyle(theme), border: { fg: theme.mauve, bg: theme.base } } };
    if (textInputModals.has(modal.type as TextInputModal)) {
      const messages = this.inputMessages(modal.type as TextInputModal);
      const inputEvents = { onSubmit: this.submitText } as Record<string, unknown>;
      return <box key={`input-${modal.type}`} {...common} label={this.t(messages.title)}>
        <blessed-text top={1} left={2} content={this.t(messages.placeholder)} style={{ fg: theme.subtext0, bg: theme.base }} />
        <blessed-text top={3} left={2} width={2} content="> " style={{ fg: theme.mauve, bg: theme.base, bold: true }} />
        <textbox {...inputEvents} ref={(node: blessed.Widgets.TextboxElement) => {
          this.input = node;
          if (node) enableTextboxCursor(node);
        }} top={3} left={4} right={2} height={1} inputOnFocus keys mouse={false}
          style={{ fg: theme.text, bg: theme.base }} />
        <blessed-text bottom={0} left={2} content={this.t('confirmHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
    }
    if (modal.type === 'progress') {
      const barWidth = 32;
      const filled = modal.percent === undefined ? 0 : Math.round((modal.percent / 100) * barWidth);
      const bar = modal.percent === undefined
        ? ''
        : `[${'#'.repeat(filled)}${'-'.repeat(barWidth - filled)}] ${modal.percent}%`;
      return <box key="progress-modal" {...common} height={12} label={this.t(modal.title)}>
        <scrollabletext top={1} left={2} right={2} bottom={3} content={modal.lines.join('\n')} scrollable
          style={{ fg: theme.text, bg: theme.base }} />
        {bar && <blessed-text bottom={1} left={2} content={bar} style={{ fg: theme.teal, bg: theme.base, bold: true }} />}
        <blessed-text bottom={0} left={2} content={this.t(modal.cancelHint ?? 'progressHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
    }
    if (modal.type === 'confirm') {
      return <box key="confirm-modal" {...common} label={this.t('confirmTitle')}>
        <blessed-text top={1} left={2} right={2} content={this.t(modal.message, modal.values)} style={{ fg: theme.yellow, bg: theme.base }} />
        <blessed-text bottom={1} left={2} content={this.t('confirmHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
    }
    if (modal.type === 'message') {
      const overChanges = modal.returnTo === 'changes';
      const messageLayout = overChanges
        ? {
            top: 1,
            bottom: 3,
            left: 'center' as const,
            width: '94%' as const,
            border: { type: 'line' as const },
            shadow: true,
            style: { ...panelStyle(theme), border: { fg: theme.mauve, bg: theme.base } },
          }
        : { ...common, height: 12 };
      const message = <box key={overChanges ? 'file-diff-modal' : 'message-modal'} {...messageLayout} label={this.t(modal.title)}>
        <scrollabletext ref={(node: blessed.Widgets.ScrollableTextElement | null) => { this.messagePanel = node || undefined; }}
          top={overChanges ? 0 : 1} left={2} right={2} bottom={overChanges ? 1 : 2} content={modal.text} scrollable style={{ fg: theme.text, bg: theme.base }} />
        <blessed-text bottom={0} left={2} content={this.t('messageScrollHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
      return overChanges
        ? <React.Fragment key="changes-with-file-diff">{this.renderChangesModal()}{message}</React.Fragment>
        : message;
    }
    let title: MessageKey = 'settingsTitle';
    let items: string[] = [];
    const accountItems = this.accountItems(modal.type);
    if (accountItems) {
      title = modal.type === 'identity' ? (this.state.identityScope === 'global' ? 'identityGlobal' : 'identityLocal')
        : modal.type === 'github' ? 'githubAccount' : 'actionAccounts';
      items = accountItems.map((item) => item.label);
    } else if (modal.type === 'branches') {
      title = 'branchesTitle';
      items = [this.t('createBranch'), ...(this.state.repository?.branches || []).map((branch) => `${branch}${branch === this.state.repository?.branch ? ` ${this.t('currentBranch')}` : ''}`)];
    } else if (modal.type === 'branchActions') {
      title = 'branchActionsTitle';
      items = [this.t('branchSwitch'), this.t('branchRename'), this.t('branchDelete')];
    } else if (modal.type === 'remotes') {
      title = 'remotesTitle';
      items = [this.t('addRemote'), ...(this.state.repository?.remotes || []).map((remote) => `${remote.name}  ${remote.fetchUrl}`)];
    } else if (modal.type === 'remoteActions') {
      title = 'remoteActionsTitle';
      items = [this.t('remoteFetch'), this.t('remoteSetUrl'), this.t('remoteRemove')];
    } else if (modal.type === 'commitActions') {
      title = 'commitActionsTitle';
      items = this.commitActions().map((action) => this.t(action));
    } else if (modal.type === 'resetModes') {
      title = 'resetModesTitle';
      items = [this.t('resetSoft'), this.t('resetMixed'), this.t('resetHard')];
    } else if (modal.type === 'tags') {
      title = 'tagsTitle';
      items = [
        this.t('createTagAtHead'),
        this.t('pushAllTags'),
        ...(this.state.repository?.tags || []).map((tag) => `${tag.name}  ${tag.target}  ${tag.subject}`),
      ];
    } else if (modal.type === 'tagActions') {
      title = 'tagActionsTitle';
      items = [this.t('tagViewCommit'), this.t('tagCompareWorktree'), this.t('tagCheckout'), this.t('tagDelete')];
    } else if (modal.type === 'languages') {
      title = 'languagesTitle';
      items = languageOptions.map((option) => this.t(option.label));
    } else if (modal.type === 'themes') {
      title = 'themesTitle';
      items = themeOptions.map((option) => this.t(option.label));
    } else if (modal.type === 'gitInstall') {
      title = 'gitInstallTitle';
      items = [this.t('gitInstallAutomatic'), this.t('gitInstallManual')];
    } else {
      const language = languageOptions.find((option) => option.language === this.state.config.language) || languageOptions[0];
      const selectedTheme = themeOptions.find((option) => option.theme === this.state.config.theme) || themeOptions[3];
      items = [
        this.t('settingLanguage', { language: this.t(language.label) }),
        this.t('settingTheme', { theme: this.t(selectedTheme.label) }),
        this.t('settingCommitCount', { count: this.state.config.maxCommits }),
        this.t('settingAbout'),
      ];
    }
    const screenHeight = typeof this.props.screen.height === 'number' ? this.props.screen.height : Number(this.props.screen.height) || 24;
    const modalHeight = Math.max(6, Math.min(18, items.length + 5, screenHeight - 2));
    const { start, end } = visibleWindow(items.length, this.state.modalIndex, modalHeight - 4);
    return <box key={`menu-${modal.type}`} {...common} height={modalHeight} label={` ${this.t(title).trim()} `}>
      {modal.type === 'github' && <blessed-text top={0} left={2} right={2} height={1}
        content={this.state.githubHelper
          ? (this.state.githubAccounts ? this.t('githubSavedCount', { count: this.state.githubAccounts.length }) : this.t('githubCannotReadAccounts'))
          : (this.state.githubUser ? this.t('githubActive', { user: this.state.githubUser })
            : this.t(this.state.githubCli ? 'githubUnverified' : 'githubCliNotInstalled'))}
        style={{ fg: theme.overlay1, bg: theme.base }} />}
      {items.slice(start, end).map((item, offset) => {
        const index = start + offset;
        const selected = index === this.state.modalIndex;
        const marker = selected ? '>' : offset === 0 && start > 0 ? '↑' : offset === end - start - 1 && end < items.length ? '↓' : ' ';
        return <blessed-text key={`${index}-${item}`} top={offset + 1} left={2} right={2} height={1} content={`${marker} ${item}`} style={{
          fg: selected ? theme.teal : theme.text,
          bg: theme.base,
          bold: selected,
        }} />;
      })}
      <blessed-text bottom={0} left={2} content={this.t('confirmHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
    </box>;
  }

  render(): React.ReactNode {
    const theme = this.theme;
    const repo = this.state.repository;
    const branch = repo?.branch || this.t('detached');
    const fileText = repo?.files.length ? this.t('changedFiles', { count: repo.files.length }) : this.t('clean');
    const syncText = this.t('sync', { ahead: repo?.ahead || 0, behind: repo?.behind || 0 });
    const repositoryStatus = this.state.gitAvailable
      ? this.t('statusLine', { files: fileText, sync: syncText })
      : this.t('gitUnavailableStatus');
    const activity = this.state.busy ? this.t('busy', { action: this.t(this.state.busy) }) : this.state.flash || repositoryStatus;
    const directory = repo?.root || this.props.client.root || this.props.client.cwd;
    const status = `${directory}  |  ${activity}`;
    const layout = this.layout();
    return <box key={this.state.config.theme} width="100%" height="100%" style={{ fg: theme.text, bg: theme.crust }}>
      {this.state.detailMaximized ? <box top={0} left={0} right={0} bottom={2} border={{ type: 'line' }} label={this.t('detailTitle')}
        style={{ ...panelStyle(theme), border: { fg: theme.green, bg: theme.base } }}>
        <scrollabletext ref={(node: blessed.Widgets.ScrollableTextElement | null) => { this.detailPanel = node || undefined; }}
          top={0} left={1} right={1} bottom={0} content={this.detailText()} scrollable
          style={{ fg: theme.subtext1, bg: theme.base }} />
      </box> : <>
        <box top={0} left={0} width="100%" height={layout.graphHeight} border={{ type: 'line' }} label={this.t('graphTitle', { branch })}
          style={{ ...panelStyle(theme), border: { fg: this.state.area === 'graph' ? theme.mauve : theme.surface2, bg: theme.base } }}>
          {this.renderGraph()}
        </box>
        <box top={layout.graphHeight} left={0} width={layout.actionWidth} height={layout.lowerHeight} border={{ type: 'line' }} label={this.t('actionsTitle')}
          style={{ ...panelStyle(theme), border: { fg: this.state.area === 'actions' ? theme.blue : theme.surface2, bg: theme.base } }}>
          {this.renderActions()}
        </box>
        <box top={layout.graphHeight} left={layout.detailLeft} right={0} height={layout.lowerHeight} border={{ type: 'line' }} label={this.t('detailTitle')}
          style={{ ...panelStyle(theme), border: { fg: this.state.area === 'detail' ? theme.green : theme.surface2, bg: theme.base } }}>
          <scrollabletext ref={(node: blessed.Widgets.ScrollableTextElement | null) => { this.detailPanel = node || undefined; }}
            top={0} left={1} right={1} bottom={0} content={this.detailText()} scrollable
            style={{ fg: theme.subtext1, bg: theme.base }} />
        </box>
      </>}
      <blessed-text bottom={1} left={1} right={1} height={1} content={status} style={{ fg: this.state.busy ? theme.yellow : theme.green, bg: theme.crust }} />
      <blessed-text bottom={0} left={1} right={1} height={1} content={this.t(this.state.detailMaximized ? 'detailMaxHint' : 'navHint')} style={{ fg: theme.overlay1, bg: theme.crust }} />
      {this.renderModal()}
    </box>;
  }
}
