import { execFileSync } from "node:child_process";
import { freemem } from "node:os";
import { availableMemory } from "@tongue-core/sdk/renderer";

// SDK rc.15 reports only the macOS free list. Account for reclaimable
// file-backed pages on the native path even with that SDK installed.
export function appleMemory() {
  try {
    const stats = execFileSync("/usr/bin/vm_stat", { encoding: "utf8", timeout: 1000 });
    const page = Number(/page size of (\d+)/.exec(stats)?.[1]);
    const inactive = Number(/Pages inactive:\s+(\d+)/.exec(stats)?.[1]);
    const files = Number(/File-backed pages:\s+(\d+)/.exec(stats)?.[1]);
    const bytes = freemem() + page * Math.min(files, inactive);
    if (Number.isFinite(bytes) && bytes > 0) return Math.floor(bytes / 1048576);
  } catch { /* The SDK still provides a conservative free-list estimate. */ }
  return availableMemory();
}
