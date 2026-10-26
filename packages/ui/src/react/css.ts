import "react";

// CSS custom properties in React's style objects ({ "--clip-start": 120 }): the primitives position
// everything with them, and so can a studio styling them.

declare module "react" {
  interface CSSProperties {
    [property: `--${string}`]: string | number | undefined;
  }
}
