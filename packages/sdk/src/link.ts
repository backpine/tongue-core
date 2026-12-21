import { constants, copyFile, link, symlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Effect, FileSystem, PlatformError, Schedule } from "effect";
import { isRecord } from "./guards.ts";

// Project types, build assets and cached media. Resolve SDK paths against the working
// directory before linking so a relative media cache still works from inside a build.

/** The file operations a file link may use, in the order it tries them. */
export interface FileLinkOps {
  readonly symlink: (target: string, path: string) => Promise<void>;
  readonly link: (target: string, path: string) => Promise<void>;
  readonly copyFile: (target: string, path: string, mode: number) => Promise<void>;
}

const nodeOps: FileLinkOps = { symlink, link, copyFile };

const codeOf = (error: unknown): string | undefined => isRecord(error) && typeof error["code"] === "string" ? error["code"] : undefined;
const hardLinkUnavailable = new Set(["EXDEV", "EPERM", "EACCES", "EMLINK", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EINVAL"]);

/** Puts the file `target` at `path`: a symbolic link, or on Windows, when symbolic links are not
 *  allowed, a hard link, or a copy when a hard link fails too (another volume, say). Callers treat
 *  the result as read-only, so all three serve. */
export const linkFileAsync = async (target: string, path: string, options: { readonly platform?: NodeJS.Platform; readonly ops?: FileLinkOps } = {}): Promise<void> => {
  const ops = options.ops ?? nodeOps;
  const source = resolve(target);
  try {
    await ops.symlink(source, path);
    return;
  } catch (error) {
    if ((options.platform ?? process.platform) !== "win32" || codeOf(error) !== "EPERM") throw error;
  }
  try {
    await ops.link(source, path);
  } catch (error) {
    if (!hardLinkUnavailable.has(codeOf(error) ?? "")) throw error;
    // Preserve link creation's no-overwrite guarantee even if a competing writer wins.
    await ops.copyFile(source, path, constants.COPYFILE_EXCL);
  }
};

const TAGS: Readonly<Record<string, PlatformError.SystemErrorTag>> = {
  EACCES: "PermissionDenied", EPERM: "PermissionDenied", EEXIST: "AlreadyExists", ENOENT: "NotFound", EBUSY: "Busy",
  EISDIR: "BadResource", ENOTDIR: "BadResource", ELOOP: "BadResource",
};

const platformError = (method: string, path: string) => (cause: unknown): PlatformError.PlatformError => PlatformError.systemError({
  _tag: TAGS[codeOf(cause) ?? ""] ?? "Unknown",
  module: "FileSystem",
  method,
  pathOrDescriptor: path,
  description: cause instanceof Error ? cause.message : String(cause),
  cause,
});

// Windows may return a namespaced drive or network path when reading a link.
export const windowsLinkPath = (path: string) =>
  path.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");

/** Local NTFS junctions need no symlink privileges. Network shares still need directory symlinks. */
export const linkDir = Effect.fn("linkDir")(function* (target: string, path: string) {
  const source = resolve(target);
  if (process.platform !== "win32") return yield* (yield* FileSystem.FileSystem).symlink(source, path);
  const type = windowsLinkPath(source).startsWith("\\\\") ? "dir" : "junction";
  yield* Effect.tryPromise({ try: () => symlink(source, path, type), catch: platformError("linkDir", path) });
});

/** {@link linkFileAsync} as an Effect, failing like the FileSystem service does. */
export const linkFile = Effect.fn("linkFile")(function* (target: string, path: string) {
  if (process.platform !== "win32") return yield* (yield* FileSystem.FileSystem).symlink(resolve(target), path);
  yield* Effect.tryPromise({ try: () => linkFileAsync(target, path), catch: platformError("linkFile", path) });
});

/** Where the link at `path` points, absolute and without Windows' `\\?\` prefix, so it compares
 *  equal to the path it was made from however the platform reports it; null if `path` is no link. */
export const linkTarget = Effect.fn("linkTarget")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const target = yield* fs.readLink(path).pipe(Effect.orElseSucceed(() => null));
  if (target === null) return null;
  return resolve(dirname(path), process.platform === "win32" ? windowsLinkPath(target) : target);
});

/** `fs.rename`, retried briefly on Windows. There, renaming a file or folder that was just
 *  written fails with EPERM or EBUSY while another process (an antivirus scan, a worker that is
 *  still exiting) holds a handle to it; the handle closes within moments. Elsewhere it is a plain rename. */
export const renameSettled = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  if (process.platform !== "win32") return yield* fs.rename(from, to);
  return yield* fs.rename(from, to).pipe(Effect.retry({
    while: (error) => error.reason._tag === "PermissionDenied" || error.reason._tag === "Busy",
    schedule: Schedule.exponential("25 millis"), times: 8,
  }));
});
