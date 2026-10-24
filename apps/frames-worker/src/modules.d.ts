// Modules the build hands the Worker (scripts/build.ts; Wrangler's default rules load them).

/** The raster, precompiled at upload: a Worker may not compile WebAssembly from bytes. */
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}

/** Bundled JavaScript carried as text, to hand to Dynamic Workers. */
declare module "*.txt" {
  const source: string;
  export default source;
}

/** Raw bytes (the raster's WebAssembly, for Dynamic Workers to import as a module). */
declare module "*.bin" {
  const bytes: ArrayBuffer;
  export default bytes;
}

/** The engine compiles its embedded raster where a runtime allows it. Workers have the function
 *  but refuse to run it, so the runner always hands `Raster.create` the precompiled module above. */
declare namespace WebAssembly {
  function compile(bytes: BufferSource): Promise<Module>;
}
