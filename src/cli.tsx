#!/usr/bin/env node
import React from 'react';
import path from 'node:path';
import blessed from 'neo-blessed';
import { createBlessedRenderer } from 'react-blessed';
import { App } from './app';
import { loadConfig } from './config';
import { GitClient } from './git';
import { translate } from './i18n';
import { promoteThemeColors, resolveTerminal, supportsTrueColor } from './terminal';
import { getTheme } from './theme';
import type { ThemeName } from './types';

const VERSION = '0.0.5-alpha';
const render = createBlessedRenderer(blessed);

const config = loadConfig();
let activeTheme = getTheme(config.theme);

function usage(): string {
  return [
    `Errait ${VERSION}`,
    '',
    translate(config.language, 'cliUsage'),
    '',
    translate(config.language, 'cliOptions'),
    translate(config.language, 'cliHelp'),
    translate(config.language, 'cliVersion'),
  ].join('\n');
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(`${usage()}\n`);
  process.exit(0);
}
if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  process.stderr.write(`${translate(config.language, 'cliTtyRequired')}\n`);
  process.exit(1);
}

const directory = path.resolve(args.find((arg) => !arg.startsWith('-')) || process.cwd());
const trueColor = supportsTrueColor(process.env);
const screen = blessed.screen({
  terminal: resolveTerminal(process.env.TERM),
  autoPadding: true,
  smartCSR: true,
  useBCE: true,
  fullUnicode: true,
  title: `Errait ${VERSION}`,
  dockBorders: true,
  style: { fg: activeTheme.text, bg: activeTheme.crust },
});

// neo-blessed draws line borders with square corners. Keep its layout and
// border docking, but round the four terminal glyphs at the final output step.
(screen.tput as typeof screen.tput & { brokenACS: boolean }).brokenACS = true;
const output = screen.program.output as NodeJS.WriteStream;
const writeOutput = output.write.bind(output);
output.write = ((chunk: string | Uint8Array, ...args: unknown[]): boolean => {
  let rendered = typeof chunk === 'string'
    ? chunk.replace(/┌/g, '╭').replace(/┐/g, '╮').replace(/└/g, '╰').replace(/┘/g, '╯')
    : chunk;
  if (trueColor && typeof rendered === 'string') rendered = promoteThemeColors(rendered, activeTheme);
  return writeOutput(rendered, ...(args as [BufferEncoding]));
}) as NodeJS.WriteStream['write'];
screen.program.hideCursor();

const quit = (): void => {
  screen.program.showCursor();
  screen.destroy();
  process.exit(0);
};

const applyTheme = (name: ThemeName): void => {
  activeTheme = getTheme(name);
};

render(<App screen={screen} client={new GitClient(directory)} initialConfig={config} onThemeChange={applyTheme} onQuit={quit} />, screen);
screen.render();
