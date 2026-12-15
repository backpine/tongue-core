// Narrowing parsed JSON in the plain-TypeScript modules (the render processes and their protocol).
// Effect code uses `Predicate.isObject` and Schema instead.

export const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
