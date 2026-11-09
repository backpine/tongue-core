import type { AssetFile } from "@tongue-core/project";
import type { MediaOriginal } from "@tongue-core/project/media";

export interface ImportReport {
  readonly imported: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<string>;
  /** Media lengths in seconds, by `kind:name`. */
  readonly durations: ReadonlyMap<string, number>;
  readonly remoteFiles?: ReadonlyArray<AssetFile>;
  readonly originals?: ReadonlyArray<MediaOriginal>;
}
