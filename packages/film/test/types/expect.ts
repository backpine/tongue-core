// Helpers for type tests: these files are only type-checked (by tsc in `bun run verify`), never run.

/** Compiles only when `value` is a T. */
export const expectType = <T>(_value: T): void => {};

/** True when A and B are the same type. */
export type Equals<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false;

/** Compiles only when the condition is true: `assert<Equals<A, B>>()`. */
export const assert = <_Condition extends true>(): void => {};
