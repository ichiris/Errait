import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppConfig, Language, ThemeName } from './types';

export const defaultConfig: AppConfig = { language: 'en', theme: 'mocha', maxCommits: 100 };

export function configPath(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'errait', 'config.json');
}

export function normalizeConfig(value: unknown): AppConfig {
  if (!value || typeof value !== 'object') return { ...defaultConfig };
  const raw = value as Partial<AppConfig>;
  const language: Language = raw.language === 'zh-CN' || raw.language === 'zh-TW' || raw.language === 'ja' ? raw.language : 'en';
  const theme: ThemeName = raw.theme === 'latte' || raw.theme === 'frappe' || raw.theme === 'macchiato' || raw.theme === 'mocha'
    ? raw.theme
    : defaultConfig.theme;
  const maxCommits = typeof raw.maxCommits === 'number' && raw.maxCommits >= 20 && raw.maxCommits <= 500
    ? Math.round(raw.maxCommits)
    : defaultConfig.maxCommits;
  return { language, theme, maxCommits };
}

export function loadConfig(): AppConfig {
  try {
    return normalizeConfig(JSON.parse(fs.readFileSync(configPath(), 'utf8')));
  } catch {
    return { ...defaultConfig };
  }
}

export function saveConfig(config: AppConfig): void {
  const target = configPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(normalizeConfig(config), null, 2)}\n`, 'utf8');
}
