import type blessed from 'blessed';

export interface TextEditState {
  value: string;
  cursor: number;
}

export interface TextEditKey {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
}

function previousCharacter(value: string, cursor: number): number {
  if (cursor <= 0) return 0;
  const last = value.charCodeAt(cursor - 1);
  if (last >= 0xdc00 && last <= 0xdfff && cursor > 1) {
    const first = value.charCodeAt(cursor - 2);
    if (first >= 0xd800 && first <= 0xdbff) return cursor - 2;
  }
  return cursor - 1;
}

function nextCharacter(value: string, cursor: number): number {
  if (cursor >= value.length) return value.length;
  const first = value.charCodeAt(cursor);
  if (first >= 0xd800 && first <= 0xdbff && cursor + 1 < value.length) {
    const last = value.charCodeAt(cursor + 1);
    if (last >= 0xdc00 && last <= 0xdfff) return cursor + 2;
  }
  return cursor + 1;
}

export function editText(state: TextEditState, ch: string | undefined, key: TextEditKey): TextEditState {
  const cursor = Math.max(0, Math.min(state.value.length, state.cursor));
  if (key.name === 'left') return { ...state, cursor: previousCharacter(state.value, cursor) };
  if (key.name === 'right') return { ...state, cursor: nextCharacter(state.value, cursor) };
  if (key.name === 'home' || (key.ctrl && key.name === 'a')) return { ...state, cursor: 0 };
  if (key.name === 'end' || (key.ctrl && key.name === 'e')) return { ...state, cursor: state.value.length };
  if (key.name === 'backspace') {
    const start = previousCharacter(state.value, cursor);
    return { value: state.value.slice(0, start) + state.value.slice(cursor), cursor: start };
  }
  if (key.name === 'delete') {
    const end = nextCharacter(state.value, cursor);
    return { value: state.value.slice(0, cursor) + state.value.slice(end), cursor };
  }
  if (!ch || key.ctrl || key.meta || /^[\x00-\x1f\x7f]$/.test(ch)) return { ...state, cursor };
  return { value: state.value.slice(0, cursor) + ch + state.value.slice(cursor), cursor: cursor + ch.length };
}

interface CursorTextbox {
  _erraitCursorEnabled?: boolean;
  _erraitCursor?: number;
  _erraitViewStart?: number;
  _value?: string;
  _done?: (error: unknown, value: string | null) => void;
  _listener?: (ch: string | undefined, key: TextEditKey) => void;
  _updateCursor?: (get?: boolean) => void;
  _getCoords?: () => { xi: number; xl: number; yi: number } | undefined;
  value: string;
  secret?: boolean;
  censor?: boolean;
  screen: {
    tabc: string;
    focused: unknown;
    render(): void;
    program: { cup(y: number, x: number): unknown };
  };
  setValue(value?: string): void;
  setContent(value: string): void;
  iwidth: number;
  ileft: number;
  itop: number;
  lpos?: { xi: number; xl: number; yi: number };
  strWidth(value: string): number;
}

/** Adds cursor-aware editing to neo-blessed's append-only Textbox widget. */
export function enableTextboxCursor(element: blessed.Widgets.TextboxElement): void {
  const textbox = element as unknown as CursorTextbox;
  if (textbox._erraitCursorEnabled) return;
  textbox._erraitCursorEnabled = true;
  textbox._erraitCursor = textbox.value.length;
  textbox._erraitViewStart = 0;

  const visibleValue = (): { text: string; beforeCursor: string } => {
    const coords = textbox._getCoords?.() || textbox.lpos;
    const width = Math.max(1, coords ? coords.xl - coords.xi - textbox.iwidth : 20);
    const cursor = Math.max(0, Math.min(textbox.value.length, textbox._erraitCursor || 0));
    let start = Math.max(0, Math.min(cursor, textbox._erraitViewStart || 0));
    while (start < cursor && textbox.strWidth(textbox.value.slice(start, cursor)) >= width) {
      start = nextCharacter(textbox.value, start);
    }
    let end = start;
    while (end < textbox.value.length) {
      const next = nextCharacter(textbox.value, end);
      if (textbox.strWidth(textbox.value.slice(start, next)) > width) break;
      end = next;
    }
    textbox._erraitViewStart = start;
    const display = textbox.censor ? '*'.repeat(Array.from(textbox.value.slice(start, end)).length) : textbox.value.slice(start, end);
    const before = textbox.censor ? '*'.repeat(Array.from(textbox.value.slice(start, cursor)).length) : textbox.value.slice(start, cursor);
    return { text: display.replace(/\t/g, textbox.screen.tabc), beforeCursor: before.replace(/\t/g, textbox.screen.tabc) };
  };

  textbox.setValue = (value?: string): void => {
    if (value != null) {
      textbox.value = value.replace(/\n/g, '');
      textbox._erraitCursor = textbox.value.length;
      textbox._erraitViewStart = 0;
    }
    textbox._value = textbox.value;
    textbox.setContent(textbox.secret ? '' : visibleValue().text);
    textbox._updateCursor?.();
  };

  textbox._updateCursor = (get?: boolean): void => {
    if (textbox.screen.focused !== textbox) return;
    const coords = get ? textbox.lpos : textbox._getCoords?.();
    if (!coords) return;
    const before = visibleValue().beforeCursor;
    const x = Math.min(coords.xl - 1, coords.xi + textbox.ileft + textbox.strWidth(before));
    textbox.screen.program.cup(coords.yi + textbox.itop, x);
  };

  textbox._listener = (ch: string | undefined, key: TextEditKey): void => {
    if (key.name === 'return') return;
    if (key.name === 'enter') {
      textbox._done?.(null, textbox.value);
      return;
    }
    if (key.name === 'escape') {
      textbox._done?.(null, null);
      return;
    }
    const next = editText({ value: textbox.value, cursor: textbox._erraitCursor || 0 }, ch, key);
    textbox.value = next.value;
    textbox._erraitCursor = next.cursor;
    textbox._value = undefined;
    textbox.screen.render();
  };
}
