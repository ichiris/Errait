export interface VisibleWindow {
  start: number;
  end: number;
}

/** Keeps a selected row visible and centered when space permits. */
export function visibleWindow(total: number, selected: number, capacity: number): VisibleWindow {
  const size = Math.max(0, Math.floor(total));
  const rows = Math.max(1, Math.floor(capacity));
  if (size <= rows) return { start: 0, end: size };

  const current = Math.max(0, Math.min(size - 1, Math.floor(selected)));
  const start = Math.max(0, Math.min(size - rows, current - Math.floor(rows / 2)));
  return { start, end: start + rows };
}
