/**
 * The colours of a printed topographic map, where each ink has a meaning: black for names, brown for
 * contour lines, blue for water, green for woodland, red for main roads, purple for revisions made
 * after the survey.
 */
export const COLORS = ['black', 'brown', 'red', 'yellow', 'green', 'blue', 'purple'] as const;
export type ColorName = (typeof COLORS)[number];

export type ThemeName = 'day' | 'night';

export interface Swatch {
  /** Lines and lettering. */
  readonly ink: string;
  /** A pale fill, and the paper of a note. */
  readonly tint: string;
  /** Lettering on the pale fill. */
  readonly onTint: string;
}

export interface BoardTheme {
  readonly paper: string;
  readonly grid: string;
  readonly swatches: Readonly<Record<ColorName, Swatch>>;
}

export const THEMES: Readonly<Record<ThemeName, BoardTheme>> = {
  day: {
    paper: '#f6f8f5',
    grid: '#c9d2ca',
    swatches: {
      black: { ink: '#1d2a26', tint: '#e3e8e3', onTint: '#1d2a26' },
      brown: { ink: '#a65f2b', tint: '#f3dcc4', onTint: '#5a3012' },
      red: { ink: '#c93a32', tint: '#f9d3cc', onTint: '#6d1a16' },
      yellow: { ink: '#b98a00', tint: '#fbe795', onTint: '#4d3a00' },
      green: { ink: '#3b8252', tint: '#cfe8c9', onTint: '#1b4227' },
      blue: { ink: '#2673b0', tint: '#cbe3f4', onTint: '#123c5e' },
      purple: { ink: '#7a4aa8', tint: '#e4d6f3', onTint: '#40225c' },
    },
  },
  night: {
    paper: '#111a18',
    grid: '#2b3a36',
    swatches: {
      black: { ink: '#dfe8e2', tint: '#2a3733', onTint: '#e7eee9' },
      brown: { ink: '#dc9a63', tint: '#4e3420', onTint: '#fbe3cd' },
      red: { ink: '#f2776c', tint: '#5a2826', onTint: '#ffdcd7' },
      yellow: { ink: '#e6bd45', tint: '#54451a', onTint: '#fdeeb5' },
      green: { ink: '#78c08c', tint: '#234630', onTint: '#d6f2da' },
      blue: { ink: '#6fb4e8', tint: '#1d405a', onTint: '#d5ebfb' },
      purple: { ink: '#b891e0', tint: '#402c57', onTint: '#eddffb' },
    },
  },
};
