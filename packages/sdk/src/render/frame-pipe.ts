import { rmSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";

// Raw frames from a child process, through a FIFO: the child writes, we read exact frames into
// buffers we own. The kernel's pipe is the only buffer between us, so a child that gets ahead simply
// waits, and nothing piles up in this process however long it goes without reading. (Bun's
// subprocess streams don't hold back like this: under 1.3.14 they read on into memory, gigabytes a
// minute; under 1.4.4 they can stop waking the reader with data waiting. See
// docs/render-performance.md.) Plain TypeScript: reads run on Bun's I/O threads.

export class FramePipe {
  private constructor(private readonly handle: FileHandle, private readonly path: string) {}

  /** Makes a FIFO at `path` for `start` to write to, starts it, and opens the reading end. A child
   *  that exits without ever opening the FIFO (it couldn't read its input) would leave the open
   *  waiting forever, so then we open the writing end ourselves and close it: the open completes
   *  and reads end at once, and the child's exit says what went wrong. */
  static async connect<P extends { readonly exited: Promise<number> }>(path: string, start: (fifo: string) => P): Promise<{ readonly pipe: FramePipe; readonly proc: P }> {
    const made = Bun.spawnSync(["mkfifo", "-m", "600", path], { stdout: "ignore", stderr: "pipe" });
    if (made.exitCode !== 0) throw new Error(`Couldn't make a FIFO at ${path}: ${made.stderr.toString().trim()}`);
    const proc = start(path);
    const opening = open(path, "r");
    const first = await Promise.race([opening.then(() => "opened"), proc.exited.then(() => "exited")]);
    if (first === "exited") await (await open(path, "w")).close();
    return { pipe: new FramePipe(await opening, path), proc };
  }

  /** Fills `into` with the next bytes; false when the writer has gone before it was full. */
  async read(into: Uint8Array): Promise<boolean> {
    let filled = 0;
    while (filled < into.length) {
      const { bytesRead } = await this.handle.read(into, filled, into.length - filled, null);
      if (bytesRead === 0) return false;
      filled += bytesRead;
    }
    return true;
  }

  async close(): Promise<void> {
    await this.handle.close().catch(() => undefined);
    rmSync(this.path, { force: true });
  }
}
