import { themes, type Theme } from './theme';

type Rgb = readonly [number, number, number];

const ansi16: Rgb[] = [
  [0, 0, 0], [205, 0, 0], [0, 205, 0], [205, 205, 0],
  [0, 0, 238], [205, 0, 205], [0, 205, 205], [229, 229, 229],
  [127, 127, 127], [255, 0, 0], [0, 255, 0], [255, 255, 0],
  [92, 92, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255],
];

const xtermPalette: Rgb[] = [...ansi16];
const cube = [0, 95, 135, 175, 215, 255];
for (const red of cube) {
  for (const green of cube) {
    for (const blue of cube) xtermPalette.push([red, green, blue]);
  }
}
for (let index = 0; index < 24; index += 1) {
  const value = 8 + index * 10;
  xtermPalette.push([value, value, value]);
}

function parseHex(hex: string): Rgb {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function nearestXtermIndex(rgb: Rgb): number {
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  xtermPalette.forEach((candidate, index) => {
    // Match neo-blessed's weighted RGB distance exactly, otherwise the
    // promoted index can point at a neighboring Catppuccin color.
    const distance = (30 * (candidate[0] - rgb[0])) ** 2
      + (59 * (candidate[1] - rgb[1])) ** 2
      + (11 * (candidate[2] - rgb[2])) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
}

function themeRgbByXtermIndex(theme: Theme): ReadonlyMap<number, Rgb> {
  // Background colors come first so collisions in the 256-color approximation
  // cannot replace a panel background with a nearby accent.
  const orderedColors = [
    theme.base, theme.crust, theme.mantle, theme.surface0, theme.surface1, theme.surface2,
    theme.text, theme.subtext1, theme.subtext0, theme.overlay2, theme.overlay1, theme.overlay0,
    theme.mauve, theme.blue, theme.teal, theme.green, theme.yellow, theme.peach, theme.red,
    theme.lavender, theme.sky, theme.sapphire, theme.pink, theme.flamingo, theme.rosewater, theme.maroon,
  ];
  const result = new Map<number, Rgb>();
  orderedColors.forEach((color) => {
    const rgb = parseHex(color);
    const index = nearestXtermIndex(rgb);
    if (!result.has(index)) result.set(index, rgb);
  });
  return result;
}

export function resolveTerminal(term?: string): string {
  if (term?.toLowerCase() === 'dumb') return 'dumb';
  return term && /256color/i.test(term) ? term : 'xterm-256color';
}

export function supportsTrueColor(environment: NodeJS.ProcessEnv): boolean {
  const signature = [environment.COLORTERM, environment.TERM_PROGRAM, environment.TERMINAL_EMULATOR].filter(Boolean).join(' ');
  return Boolean(environment.WT_SESSION) || /truecolor|24bit|iterm|wezterm|vscode|jediterm/i.test(signature);
}

/** Promotes neo-blessed's nearest xterm colors back to exact palette RGB values. */
export function promoteThemeColors(output: string, theme: Theme = themes.mocha): string {
  const rgbByIndex = themeRgbByXtermIndex(theme);
  return output.replace(/\x1b\[([\d;]*)m/g, (escape, parameters: string) => {
    const values = parameters.split(';').map(Number);
    const promoted: number[] = [];
    for (let index = 0; index < values.length; index += 1) {
      const channel = values[index];
      const colorIndex = values[index + 2];
      const rgb = (channel === 38 || channel === 48) && values[index + 1] === 5
        ? rgbByIndex.get(colorIndex)
        : undefined;
      if (rgb) {
        promoted.push(channel, 2, ...rgb);
        index += 2;
      } else {
        promoted.push(channel);
      }
    }
    return `\x1b[${promoted.join(';')}m`;
  });
}
