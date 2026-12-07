import type { Child } from "./markup.ts";

export function jsx<Props, Result extends Child>(component: (props: Props) => Result, props: Props): Result {
  return component(props);
}

export const jsxs = jsx;
export const jsxDEV = jsx;

export function Fragment({ children }: { readonly children?: Child }): Child {
  return children;
}

export namespace JSX {
  export type Element = Child;
  export interface ElementChildrenAttribute {
    children: unknown;
  }
}
