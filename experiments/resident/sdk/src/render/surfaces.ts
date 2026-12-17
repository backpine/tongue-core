// One set of counters per worker. The coordinator validates each report
// before adding it to the totals. No native handles cross the process boundary.
export function emptySurfaceStats() {
  return {
    decoded: 0,
    alphaDecoded: 0,
    alphaImports: 0,
    seeks: 0,
    cacheHits: 0,
    holds: 0,
    resized: 0,
    imports: 0,
    outputs: 0,
    skipped: 0,
    rewinds: 0,
    starts: 0,
  };
}
export type SurfaceStats = ReturnType<typeof emptySurfaceStats>;

export function accumulate(sum: SurfaceStats, piece: Readonly<SurfaceStats>) {
  sum.decoded += piece.decoded;
  sum.alphaDecoded += piece.alphaDecoded;
  sum.alphaImports += piece.alphaImports;
  sum.seeks += piece.seeks;
  sum.cacheHits += piece.cacheHits;
  sum.holds += piece.holds;
  sum.resized += piece.resized;
  sum.starts += piece.starts;
  sum.imports += piece.imports;
  sum.outputs += piece.outputs;
  sum.skipped += piece.skipped;
  sum.rewinds += piece.rewinds;
}
