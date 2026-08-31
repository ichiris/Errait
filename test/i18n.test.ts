import { describe, expect, it } from 'vitest';
import { translate } from '../src/i18n';

describe('translate', () => {
  it('returns every supported language', () => {
    expect(translate('zh-CN', 'actionCommit')).toBe('创建提交');
    expect(translate('en', 'actionCommit')).toBe('Create commit');
    expect(translate('zh-TW', 'actionCommit')).toBe('建立提交');
    expect(translate('ja', 'actionCommit')).toBe('コミットを作成');
    expect(translate('en', 'actionStatus')).toBe('Working tree status');
    expect(translate('en', 'actionQuit')).toBe('Quit Errait');
    expect(translate('en', 'directoryStatus', { directory: '/repo', status: 'clean' })).toBe('/repo  |  clean');
    expect(translate('ja', 'actionTags')).toBe('タグを管理');
  });

  it('interpolates named values', () => {
    expect(translate('en', 'sync', { ahead: 2, behind: 1 })).toBe('2 ahead · 1 behind');
  });

  it('keeps the missing Git notice concise in every language', () => {
    expect(translate('zh-CN', 'gitNotInstalled')).toBe('未检测到 Git。');
    expect(translate('en', 'gitNotInstalled')).toBe('Git was not found.');
    expect(translate('zh-TW', 'gitNotInstalled')).toBe('未偵測到 Git。');
    expect(translate('ja', 'gitNotInstalled')).toBe('Git が見つかりません。');
  });
});
