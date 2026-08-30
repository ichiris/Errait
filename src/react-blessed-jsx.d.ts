import type { DetailedBlessedProps, TextElement } from 'react-blessed';

declare global {
  namespace JSX {
    interface IntrinsicElements {
      'blessed-text': DetailedBlessedProps<TextElement>;
    }
  }
}

export {};
