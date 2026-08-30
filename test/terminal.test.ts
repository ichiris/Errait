import { describe, expect, it } from 'vitest';
import { promoteThemeColors, resolveTerminal, supportsTrueColor } from '../src/terminal';
import { themes } from '../src/theme';

describe('terminal color support', () => {
  it('upgrades low-color terminal names while preserving 256-color and dumb terminals', () => {
    expect(resolveTerminal(undefined)).toBe('xterm-256color');
    expect(resolveTerminal('xterm')).toBe('xterm-256color');
    expect(resolveTerminal('screen-256color')).toBe('screen-256color');
    expect(resolveTerminal('dumb')).toBe('dumb');
  });

  it('recognizes Windows Terminal and common true-color terminals', () => {
    expect(supportsTrueColor({ WT_SESSION: '1' })).toBe(true);
    expect(supportsTrueColor({ COLORTERM: 'truecolor' })).toBe(true);
    expect(supportsTrueColor({ TERMINAL_EMULATOR: 'JetBrains-JediTerm' })).toBe(true);
    expect(supportsTrueColor({ TERM: 'xterm' })).toBe(false);
  });

  it('promotes combined foreground and background sequences to exact Mocha RGB', () => {
    expect(promoteThemeColors('\x1b[48;5;234;38;5;189mtext')).toBe('\x1b[48;2;30;30;46;38;2;205;214;244mtext');
    expect(promoteThemeColors('\x1b[1;38;5;111mselected')).toBe('\x1b[1;38;2;137;180;250mselected');
  });

  it('promotes colors from each selectable palette', () => {
    expect(promoteThemeColors('\x1b[48;5;255;38;5;239mlatte', themes.latte))
      .toBe('\x1b[48;2;239;241;245;38;2;76;79;105mlatte');
    expect(promoteThemeColors('\x1b[48;5;236;38;5;252mfrappe', themes.frappe))
      .toBe('\x1b[48;2;48;52;70;38;2;198;208;245mfrappe');
    expect(promoteThemeColors('\x1b[48;5;235;38;5;189mmacchiato', themes.macchiato))
      .toBe('\x1b[48;2;36;39;58;38;2;202;211;245mmacchiato');
  });
});
