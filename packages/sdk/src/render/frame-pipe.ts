import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { createServer, type Server, type Socket } from "node:net";

// Raw frames from a child process, through a named pipe (POSIX FIFO on Linux/macOS, Windows named
// pipe on win32): the child writes, we read exact frames into buffers we own. The kernel's pipe is
// the only buffer between us, so a child that gets ahead simply waits, and nothing piles up in this
// process however long it goes without reading. (Bun's subprocess streams don't hold back like
// this: under 1.3.14 they read on into memory, gigabytes a minute; under 1.4.4 they can stop waking
// the reader with data waiting. See docs/render-performance.md.) Plain TypeScript: reads run on
// Bun's I/O threads.

interface PipeBackend {
  read(into: Uint8Array): Promise<boolean>;
  close(): Promise<void>;
}

class PosixPipe implements PipeBackend {
  constructor(private readonly handle: FileHandle, private readonly path: string) {}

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

interface PendingRead {
  readonly into: Uint8Array;
  filled: number;
  readonly resolve: (ok: boolean) => void;
}

let windowsPipeSeq = 0;

/** Windows named pipe (`\\.\pipe\...`) backed by a `node:net` server. The socket stays paused
 *  whenever no read is waiting, so the OS pipe buffer fills and the child blocks on write. */
class WindowsPipe implements PipeBackend {
  private socket: Socket | null = null;
  private readonly chunks: Array<Uint8Array> = [];
  private ended = false;
  private waiting: PendingRead | null = null;

  private constructor(private readonly server: Server) {}

  static async connect<P extends { readonly exited: Promise<number> }>(start: (pipe: string) => P): Promise<{ readonly backend: WindowsPipe; readonly proc: P }> {
    const pipeName = `\\\\.\\pipe\\tongue-frame-${process.pid}-${++windowsPipeSeq}-${randomUUID()}`;
    const server = createServer();
    const backend = new WindowsPipe(server);
    const connected = new Promise<void>((resolve, reject) => {
      server.once("connection", (socket) => {
        backend.attach(socket);
        resolve();
      });
      server.once("error", reject);
    });
    // Prevent an unhandled rejection if the server errors after the race has moved on.
    connected.catch(() => undefined);

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      server.once("error", onError);
      server.listen(pipeName, () => {
        server.off("error", onError);
        resolve();
      });
    });

    const proc = start(pipeName);
    const first = await Promise.race([connected.then(() => "connected"), proc.exited.then(() => "exited")]);
    if (first === "exited" && backend.socket === null) {
      // A fast single-frame decode can connect, fill the OS pipe buffer and exit before the
      // connection event reaches JS; give the event loop a brief turn to deliver it.
      await Promise.race([connected.catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, 20))]);
    }
    if (server.listening) server.close();
    if (backend.socket === null) backend.ended = true;
    return { backend, proc };
  }

  private attach(socket: Socket): void {
    this.socket = socket;
    socket.on("data", (chunk: Buffer | string) => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      if (bytes.length > 0) this.chunks.push(bytes);
      this.drain();
    });
    const finish = () => {
      this.ended = true;
      this.drain();
    };
    socket.on("end", finish);
    socket.on("close", finish);
    socket.on("error", finish);
    // Adding the "data" listener puts the socket into flowing mode; pause immediately until read().
    socket.pause();
  }

  private copyInto(into: Uint8Array, filled: number): number {
    while (filled < into.length && this.chunks.length > 0) {
      const head = this.chunks[0];
      if (!head) break;
      const need = into.length - filled;
      if (head.length <= need) {
        into.set(head, filled);
        filled += head.length;
        this.chunks.shift();
      } else {
        into.set(head.subarray(0, need), filled);
        filled += need;
        this.chunks[0] = head.subarray(need);
      }
    }
    return filled;
  }

  private drain(): void {
    if (!this.waiting) {
      this.socket?.pause();
      return;
    }
    this.waiting.filled = this.copyInto(this.waiting.into, this.waiting.filled);
    if (this.waiting.filled === this.waiting.into.length) {
      const done = this.waiting;
      this.waiting = null;
      this.socket?.pause();
      done.resolve(true);
    } else if (this.ended) {
      const done = this.waiting;
      this.waiting = null;
      done.resolve(false);
    }
  }

  read(into: Uint8Array): Promise<boolean> {
    const filled = this.copyInto(into, 0);
    if (filled === into.length) {
      this.socket?.pause();
      return Promise.resolve(true);
    }
    if (this.ended) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.waiting = { into, filled, resolve };
      this.socket?.resume();
    });
  }

  async close(): Promise<void> {
    this.ended = true;
    this.drain();
    this.socket?.destroy();
    if (this.server.listening) {
      await new Promise<void>((resolve) => this.server.close(() => resolve()));
    }
  }
}

export class FramePipe {
  private constructor(private readonly backend: PipeBackend) {}

  /** Makes a named pipe (FIFO at `path` on POSIX, `\\.\pipe\...` on Windows) for `start` to write
   *  to, starts it, and opens the reading end. A child that exits without ever opening the pipe (it
   *  couldn't read its input) completes immediately so reads return false and the child's exit says
   *  what went wrong. */
  static async connect<P extends { readonly exited: Promise<number> }>(path: string, start: (fifo: string) => P): Promise<{ readonly pipe: FramePipe; readonly proc: P }> {
    if (process.platform === "win32") {
      const { backend, proc } = await WindowsPipe.connect(start);
      return { pipe: new FramePipe(backend), proc };
    }
    const made = Bun.spawnSync(["mkfifo", "-m", "600", path], { stdout: "ignore", stderr: "pipe" });
    if (made.exitCode !== 0) throw new Error(`Couldn't make a FIFO at ${path}: ${made.stderr.toString().trim()}`);
    const proc = start(path);
    const opening = open(path, "r");
    const first = await Promise.race([opening.then(() => "opened"), proc.exited.then(() => "exited")]);
    if (first === "exited") await (await open(path, "w")).close();
    return { pipe: new FramePipe(new PosixPipe(await opening, path)), proc };
  }

  /** Fills `into` with the next bytes; false when the writer has gone before it was full. */
  read(into: Uint8Array): Promise<boolean> {
    return this.backend.read(into);
  }

  close(): Promise<void> {
    return this.backend.close();
  }
}
