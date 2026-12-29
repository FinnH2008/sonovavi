/// <reference types="vite/client" />
import 'react';

declare module 'react' {
  // Eigene CSS-Variablen in `style` erlauben.
  interface CSSProperties {
    [name: `--${string}`]: string | number | undefined;
  }
}
