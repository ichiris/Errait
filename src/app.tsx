import React from 'react';
import type blessed from 'blessed';
import { saveConfig } from './config';
import { GitClient } from './git';
import { translate, type MessageKey } from './i18n';
import { visibleWindow } from './layout';
import { getTheme, panelStyle, type Theme } from './theme';
import type { AppConfig, CommitDetail, CommitNode, FileChange, Language, RepositoryStatus, TagInfo, ThemeName } from './types';

type Area = 'graph' | 'actions' | 'detail';
type TextInputModal = 'commit' | 'newBranch' | 'renameBranch' | 'cloneUrl' | 'cloneDestination' | 'remoteName' | 'remoteUrl' | 'setRemoteUrl' | 'tagName';
type Modal = null
  | { type: TextInputModal }
  | { type: 'confirm'; message: MessageKey; values?: Record<string, string | number>; action: () => Promise<void> }
  | { type: 'branches' | 'branchActions' | 'remotes' | 'remoteActions' | 'changes' | 'changeActions' | 'commitActions' | 'resetModes' | 'tags' | 'tagActions' | 'settings' | 'languages' | 'themes' }
  | { type: 'message'; title: MessageKey; text: string };

const areas: Area[] = ['graph', 'actions', 'detail'];
const textInputModals = new Set<TextInputModal>(['commit', 'newBranch', 'renameBranch', 'cloneUrl', 'cloneDestination', 'remoteName', 'remoteUrl', 'setRemoteUrl', 'tagName']);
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
  loading: boolean;
  busy?: MessageKey;
  flash?: string;
  area: Area;
  commitIndex: number;
  actionIndex: number;
  modal: Modal;
  modalIndex: number;
  comparisonBase?: CommitNode;
}

export class App extends React.Component<Props, State> {
  state: State = {
    config: this.props.initialConfig,
    repositoryDetected: true,
    loading: true,
    area: 'graph',
    commitIndex: 0,
    actionIndex: 0,
    modal: null,
    modalIndex: 0,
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
  private selectedFile?: FileChange;
  private selectedFileIndex = 0;
  private selectedCommit?: CommitNode;
  private selectedTag?: TagInfo;
  private selectedTagIndex = 0;
  private pendingTagTarget = 'HEAD';

  componentDidMount(): void {
    this.props.screen.on('keypress', this.handleKey);
    this.props.screen.on('resize', this.handleResize);
    void this.refresh(false);
  }

  componentDidUpdate(_: Props, previous: State): void {
    if (this.state.modal !== previous.modal && this.state.modal && textInputModals.has(this.state.modal.type as TextInputModal)) {
      setTimeout(() => {
        this.input?.setValue('');
        this.input?.focus();
        this.props.screen.render();
      }, 0);
    }
    if (this.state.modal !== previous.modal && this.state.modal?.type === 'message') {
      this.messagePanel?.setScroll(0);
    }
  }

  componentWillUnmount(): void {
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

  private t = (key: MessageKey, values?: Record<string, string | number>): string =>
    translate(this.state.config.language, key, values);

  private actions(): MessageKey[] {
    if (!this.state.repositoryDetected) return ['actionInit', 'actionClone', 'actionSettings', 'actionQuit'];
    const actions: MessageKey[] = ['actionRefresh', 'actionStatus', 'actionStageAll'];
    if (this.state.repository?.files.some((file) => file.index !== ' ' && file.index !== '?')) actions.push('actionUnstageAll');
    return [...actions, 'actionCommit', 'actionPull', 'actionPush', 'actionFetch', 'actionBranches', 'actionTags', 'actionRemotes', 'actionSettings', 'actionQuit'];
  }

  private changeActions(file = this.selectedFile): MessageKey[] {
    if (!file) return [];
    const actions: MessageKey[] = ['changeViewDiff'];
    if (file.index === '?' || file.worktree !== ' ') actions.push('changeStageFile');
    if (file.index !== ' ' && file.index !== '?') actions.push('changeUnstageFile');
    return actions;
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
      const detected = await this.props.client.discover();
      if (!detected) {
        this.setState({ repositoryDetected: false, repository: undefined, detail: undefined, loading: false, area: 'actions' });
        return;
      }
      const repository = await this.props.client.status(this.state.config.maxCommits);
      const commitIndex = Math.min(this.state.commitIndex, Math.max(0, repository.commits.length - 1));
      this.setState({ repositoryDetected: true, repository, loading: false, commitIndex }, () => {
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

  private openChanges = async (): Promise<void> => {
    this.setState({ busy: 'actionStatus' });
    try {
      const repository = await this.props.client.status(this.state.config.maxCommits);
      this.setState({
        busy: undefined,
        repository,
        modalIndex: 0,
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
      case 'actionSettings': this.setState({ modal: { type: 'settings' }, modalIndex: 0 }); break;
      case 'actionInit': this.confirm('confirmInit', () => this.run(action, () => this.props.client.initialize(), 'successInit')); break;
      case 'actionQuit': this.confirm('confirmQuit', async () => this.props.onQuit()); break;
    }
  }

  private confirm(message: MessageKey, action: () => Promise<void>, values?: Record<string, string | number>): void {
    this.setState({ modal: { type: 'confirm', message, values, action } });
  }

  private handleKey = (_character: string, key: blessed.Widgets.Events.IKeyEventArg): void => {
    if (key.full === 'C-c') {
      this.props.onQuit();
      return;
    }
    if (this.state.busy) return;
    if (this.state.modal) {
      this.handleModalKey(key);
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
        this.setState({ modal: null });
      }
      return;
    }
    if (key.name === 'escape') {
      if (modal.type === 'branchActions') this.setState({ modal: { type: 'branches' }, modalIndex: 0 });
      else if (modal.type === 'remoteActions') this.setState({ modal: { type: 'remotes' }, modalIndex: 0 });
      else if (modal.type === 'changeActions') this.setState({ modal: { type: 'changes' }, modalIndex: this.selectedFileIndex });
      else if (modal.type === 'tagActions') this.setState({ modal: { type: 'tags' }, modalIndex: this.selectedTagIndex + 2 });
      else if (modal.type === 'resetModes') this.setState({ modal: { type: 'commitActions' }, modalIndex: this.commitActions().length - 1 });
      else if (modal.type === 'languages') this.setState({ modal: { type: 'settings' }, modalIndex: 0 });
      else if (modal.type === 'themes') this.setState({ modal: { type: 'settings' }, modalIndex: 1 });
      else this.setState({ modal: null });
      return;
    }
    if (modal.type === 'message') {
      if (key.name === 'up' || key.name === 'down') {
        this.messagePanel?.scroll(key.name === 'up' ? -1 : 1);
        this.props.screen.render();
      } else if (key.name === 'enter') {
        this.setState({ modal: null });
      }
      return;
    }
    if (modal.type === 'confirm') {
      if (key.name === 'enter') void modal.action();
      return;
    }
    const count = modal.type === 'branches' ? (this.state.repository?.branches.length || 0) + 1
      : modal.type === 'remotes' ? (this.state.repository?.remotes.length || 0) + 1
      : modal.type === 'changes' ? (this.state.repository?.files.length || 0)
      : modal.type === 'changeActions' ? this.changeActions().length
      : modal.type === 'commitActions' ? this.commitActions().length
      : modal.type === 'resetModes' ? 3
      : modal.type === 'tags' ? (this.state.repository?.tags.length || 0) + 2
      : modal.type === 'tagActions' ? 4
      : modal.type === 'settings' || modal.type === 'languages' || modal.type === 'themes' ? 4
      : modal.type === 'branchActions' || modal.type === 'remoteActions' ? 3
      : 0;
    if (key.name === 'up' || key.name === 'down') {
      const delta = key.name === 'up' ? -1 : 1;
      this.setState({ modalIndex: Math.max(0, Math.min(count - 1, this.state.modalIndex + delta)) });
    } else if (key.name === 'enter') {
      if (modal.type === 'branches') this.activateBranch();
      else if (modal.type === 'branchActions') this.activateBranchAction();
      else if (modal.type === 'remotes') this.activateRemote();
      else if (modal.type === 'remoteActions') this.activateRemoteAction();
      else if (modal.type === 'changes') this.activateChange();
      else if (modal.type === 'changeActions') this.activateChangeAction();
      else if (modal.type === 'commitActions') this.activateCommitAction();
      else if (modal.type === 'resetModes') this.activateResetMode();
      else if (modal.type === 'tags') this.activateTag();
      else if (modal.type === 'tagActions') this.activateTagAction();
      else if (modal.type === 'languages') this.activateLanguage();
      else if (modal.type === 'themes') this.activateTheme();
      else this.activateSetting();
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

  private activateChange(): void {
    const file = this.state.repository?.files[this.state.modalIndex];
    if (!file) return;
    this.selectedFile = file;
    this.selectedFileIndex = this.state.modalIndex;
    this.setState({ modal: { type: 'changeActions' }, modalIndex: 0 });
  }

  private activateChangeAction(): void {
    const file = this.selectedFile;
    const action = this.changeActions()[this.state.modalIndex];
    if (!file || !action) return;
    if (action === 'changeViewDiff') {
      void this.viewFileDiff(file);
    } else if (action === 'changeStageFile') {
      void this.run('actionStatus', () => this.props.client.stageFile(file), 'successStageFile', { file: file.path });
    } else if (action === 'changeUnstageFile') {
      void this.run('actionStatus', () => this.props.client.unstageFile(file), 'successUnstageFile', { file: file.path });
    }
  }

  private async viewFileDiff(file: FileChange): Promise<void> {
    this.setState({ busy: 'actionStatus' });
    try {
      const text = await this.props.client.fileDiff(file);
      this.setState({ busy: undefined, modal: { type: 'message', title: 'diffTitle', text: text || this.t('noDiff') } });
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
        void this.run('actionClone', () => this.props.client.clone(this.pendingCloneUrl, text || undefined), 'successClone');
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
    if (!this.state.repositoryDetected) return <blessed-text top={1} left={2} content={this.t('notRepository')} style={{ fg: theme.peach, bg: theme.base }} />;
    if (!repository?.commits.length) return <blessed-text top={1} left={2} content={this.t('noCommits')} style={{ fg: theme.overlay1, bg: theme.base }} />;

    const screenHeight = typeof this.props.screen.height === 'number' ? this.props.screen.height : Number(this.props.screen.height) || 24;
    const visibleRows = Math.max(3, screenHeight - Math.floor(screenHeight * 0.34) - 4);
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
    const screenHeight = typeof this.props.screen.height === 'number' ? this.props.screen.height : Number(this.props.screen.height) || 24;
    const visibleRows = Math.max(1, Math.floor(screenHeight * 0.34) - 4);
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
    }
  }

  private renderModal(): React.ReactNode {
    const modal = this.state.modal;
    if (!modal) return null;
    const theme = this.theme;
    const common = { left: 'center' as const, top: 'center' as const, width: '70%', height: 9, border: { type: 'line' as const }, shadow: true, style: { ...panelStyle(theme), border: { fg: theme.mauve, bg: theme.base } } };
    if (textInputModals.has(modal.type as TextInputModal)) {
      const messages = this.inputMessages(modal.type as TextInputModal);
      const inputEvents = { onSubmit: this.submitText } as Record<string, unknown>;
      return <box {...common} label={this.t(messages.title)}>
        <blessed-text top={1} left={2} content={this.t(messages.placeholder)} style={{ fg: theme.subtext0, bg: theme.base }} />
        <blessed-text top={3} left={2} width={2} content="> " style={{ fg: theme.mauve, bg: theme.base, bold: true }} />
        <textbox {...inputEvents} ref={(node: blessed.Widgets.TextboxElement) => { this.input = node; }} top={3} left={4} right={2} height={1} inputOnFocus keys mouse={false}
          style={{ fg: theme.text, bg: theme.base }} />
        <blessed-text bottom={0} left={2} content={this.t('confirmHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
    }
    if (modal.type === 'confirm') {
      return <box {...common} label={this.t('confirmTitle')}>
        <blessed-text top={1} left={2} right={2} content={this.t(modal.message, modal.values)} style={{ fg: theme.yellow, bg: theme.base }} />
        <blessed-text bottom={1} left={2} content={this.t('confirmHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
    }
    if (modal.type === 'message') {
      return <box {...common} height={12} label={this.t(modal.title)}>
        <scrollabletext ref={(node: blessed.Widgets.ScrollableTextElement | null) => { this.messagePanel = node || undefined; }}
          top={1} left={2} right={2} bottom={2} content={modal.text} scrollable style={{ fg: theme.text, bg: theme.base }} />
        <blessed-text bottom={0} left={2} content={this.t('messageScrollHint')} style={{ fg: theme.overlay1, bg: theme.base }} />
      </box>;
    }
    let title: MessageKey = 'settingsTitle';
    let items: string[] = [];
    if (modal.type === 'branches') {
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
    } else if (modal.type === 'changes') {
      title = 'changesTitle';
      items = (this.state.repository?.files || []).map((file) => this.formatFile(file));
    } else if (modal.type === 'changeActions') {
      title = 'changeActionsTitle';
      items = this.changeActions().map((action) => this.t(action));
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
    return <box {...common} height={modalHeight} label={this.t(title)}>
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
    const repositoryStatus = this.t('statusLine', { files: fileText, sync: syncText });
    const activity = this.state.busy ? this.t('busy', { action: this.t(this.state.busy) }) : this.state.flash || repositoryStatus;
    const directory = repo?.root || this.props.client.root || this.props.client.cwd;
    const status = this.t('directoryStatus', { directory, status: activity });
    return <box key={this.state.config.theme} width="100%" height="100%" style={{ fg: theme.text, bg: theme.crust }}>
      <box top={0} left={0} width="100%" height="66%" border={{ type: 'line' }} label={this.t('graphTitle', { branch })}
        style={{ ...panelStyle(theme), border: { fg: this.state.area === 'graph' ? theme.mauve : theme.surface2, bg: theme.base } }}>
        {this.renderGraph()}
      </box>
      <box top="66%" left={0} width="36%" bottom={2} border={{ type: 'line' }} label={this.t('actionsTitle')}
        style={{ ...panelStyle(theme), border: { fg: this.state.area === 'actions' ? theme.blue : theme.surface2, bg: theme.base } }}>
        {this.renderActions()}
      </box>
      <box top="66%" left="36%" right={0} bottom={2} border={{ type: 'line' }} label={this.t('detailTitle')}
        style={{ ...panelStyle(theme), border: { fg: this.state.area === 'detail' ? theme.green : theme.surface2, bg: theme.base } }}>
        <scrollabletext ref={(node: blessed.Widgets.ScrollableTextElement | null) => { this.detailPanel = node || undefined; }}
          top={0} left={1} right={1} bottom={0} content={this.detailText()} scrollable
          style={{ fg: theme.subtext1, bg: theme.base }} />
      </box>
      <blessed-text bottom={1} left={1} right={1} height={1} content={status} style={{ fg: this.state.busy ? theme.yellow : theme.green, bg: theme.crust }} />
      <blessed-text bottom={0} left={1} right={1} height={1} content={this.t('navHint')} style={{ fg: theme.overlay1, bg: theme.crust }} />
      {this.renderModal()}
    </box>;
  }
}
