import { describe, expect, it } from 'vitest';
import { visibleWindow } from '../src/layout';

describe('visibleWindow', () => {
  it('returns every row when the panel is large enough', () => {
    expect(visibleWindow(3, 2, 5)).toEqual({ start: 0, end: 3 });
  });

  it('keeps the selected row visible in a small panel', () => {
    expect(visibleWindow(8, 0, 3)).toEqual({ start: 0, end: 3 });
    expect(visibleWindow(8, 4, 3)).toEqual({ start: 3, end: 6 });
    expect(visibleWindow(8, 7, 3)).toEqual({ start: 5, end: 8 });
  });

  it('still exposes one selected row at the minimum height', () => {
    expect(visibleWindow(8, 6, 0)).toEqual({ start: 6, end: 7 });
  });
});
