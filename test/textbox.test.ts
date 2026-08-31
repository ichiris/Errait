import { describe, expect, it } from 'vitest';
import { editText } from '../src/textbox';

describe('editText', () => {
  it('moves the cursor and inserts text at its position', () => {
    let state = { value: 'helo', cursor: 4 };
    state = editText(state, undefined, { name: 'left' });
    state = editText(state, 'l', { name: 'l' });
    expect(state).toEqual({ value: 'hello', cursor: 4 });
  });

  it('supports home, end, backspace and delete', () => {
    expect(editText({ value: 'abc', cursor: 2 }, undefined, { name: 'backspace' })).toEqual({ value: 'ac', cursor: 1 });
    expect(editText({ value: 'abc', cursor: 1 }, undefined, { name: 'delete' })).toEqual({ value: 'ac', cursor: 1 });
    expect(editText({ value: 'abc', cursor: 2 }, undefined, { name: 'home' }).cursor).toBe(0);
    expect(editText({ value: 'abc', cursor: 1 }, undefined, { name: 'end' }).cursor).toBe(3);
  });

  it('does not split Unicode surrogate pairs', () => {
    const left = editText({ value: 'a😀b', cursor: 3 }, undefined, { name: 'left' });
    expect(left.cursor).toBe(1);
    expect(editText(left, undefined, { name: 'delete' })).toEqual({ value: 'ab', cursor: 1 });
  });
});
