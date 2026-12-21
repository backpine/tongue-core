import { copyFile, link, readlink, symlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Effect, PlatformError } from "effect";
import { isRecord } from "./guards.ts";

// Links the SDK makes on disk (a project's editor types, a build's assets folder, imported and
// snapshotted media files), made so they also work on Windows without Developer Mode or an
// administrator: there a symbolic link fails with EPERM. Not a general file system layer: only
// what the SDK's links need.

/** The file operations a file link may use, in the order it tries them. */
export interface FileLinkOps {
  readonly symlink: (target: string, path: string) => Promise<void>;
  readonly link: (target: string, path: string) => Promise<void>;
  readonly copyFile: (target: string, path: string) => Promise<void>;
}

const nodeOps: FileLinkOps = { symlink: (target, path) => symlink(target, path), link, copyFile };

const codeOf = (error: unknown): string | undefined => isRecord(error) && typeof error["code"] === "string" ? error["code"] : undefined;

/** Links a directory at `path` to `target`. On Windows this is an NTFS junction, which needs no
 *  privileges, reads back with readlink like a symbolic link, and is removed without touching its
 *  target. Junctions reach local volumes only, not network shares. Elsewhere Node ignores the
 *  junction type and makes a symbolic link. */
export const linkDirAsync = (target: string, path: string): Promise<void> => symlink(target, path, "junction");

/** Puts the file `target` at `path`: a symbolic link, or on Windows, when symbolic links are not
 *  allowed, a hard link, or a copy when a hard link fails too (another volume, say). Callers treat
 *  the result as read-only, so all three serve. */
export const linkFileAsync = async (target: string, path: string, options: { readonly platform?: NodeJS.Platform; readonly ops?: FileLinkOps } = {}): Promise<void> => {
  const ops = options.ops ?? nodeOps;
  try {
    await ops.symlink(target, path);
    return;
  } catch (error) {
    if ((options.platform ?? process.platform) !== "win32" || codeOf(error) !== "EPERM") throw error;
  }
  try {
    await ops.link(target, path);
  } catch {
    await ops.copyFile(target, path);
  }
};

const TAGS: Readonly<Record<string, PlatformError.SystemErrorTag>> = {
  EACCES: "PermissionDenied", EPERM: "PermissionDenied", EEXIST: "AlreadyExists", ENOENT: "NotFound", EBUSY: "Busy",
};

const platformError = (method: string, path: string) => (cause: unknown): PlatformError.PlatformError => PlatformError.systemError({
  _tag: TAGS[codeOf(cause) ?? ""] ?? "Unknown",
  module: "FileSystem",
  method,
  pathOrDescriptor: path,
  description: cause instanceof Error ? cause.message : String(cause),
  cause,
});

/** {@link linkDirAsync} as an Effect, failing like the FileSystem service does. */
export const linkDir = (target: string, path: string): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.tryPromise({ try: () => linkDirAsync(target, path), catch: platformError("linkDir", path) });

/** {@link linkFileAsync} as an Effect, failing like the FileSystem service does. */
export const linkFile = (target: string, path: string): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.tryPromise({ try: () => linkFileAsync(target, path), catch: platformError("linkFile", path) });

/** Where the link at `path` points, absolute and without Windows' `\\?\` prefix, so it compares
 *  equal to the path it was made from however the platform reports it; null if `path` is no link. */
export const linkTarget = (path: string): Effect.Effect<string | null> => Effect.tryPromise(() => readlink(path)).pipe(
  Effect.map((target) => resolve(dirname(path), target.replace(/^\\\\\?\\/, ""))),
  Effect.orElseSucceed(() => null),
);
