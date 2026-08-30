import { describe, expect, it } from 'vitest';
import { defaultConfig, normalizeConfig } from '../src/config';

describe('normalizeConfig', () => {
  it('defaults to English without consulting the system locale', () => {
    expect(defaultConfig.language).toBe('en');
    expect(defaultConfig.theme).toBe('mocha');
  });

  it('uses safe defaults for malformed data', () => {
    expect(normalizeConfig(null)).toEqual(defaultConfig);
    expect(normalizeConfig({ language: 'fr', maxCommits: -1 })).toEqual(defaultConfig);
  });

  it('accepts valid persisted settings', () => {
    expect(normalizeConfig({ language: 'en', theme: 'latte', maxCommits: 200 })).toEqual({ language: 'en', theme: 'latte', maxCommits: 200 });
    expect(normalizeConfig({ language: 'ja', theme: 'macchiato', maxCommits: 100 })).toEqual({ language: 'ja', theme: 'macchiato', maxCommits: 100 });
  });
});
