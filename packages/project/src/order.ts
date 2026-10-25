// One order for everything a build sorts (paths, ids), so the same project gives the same bytes.

/** Compares strings by their UTF-16 code units, like Array.prototype.sort does by default. */
export const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
