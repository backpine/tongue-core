import { realpathSync } from "node:fs";
import { open, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { decodeSceneFile, encodeScene, validateScene } from "./scene.ts";
import type { Scene } from "./scene.ts";

export async function readScene(path: string) {
  const target = await realpath(path);
  const scene = validateScene(decodeSceneFile(await Bun.file(target).text()));
  return { scene, base: dirname(target) };
}

export async function createScene(path: string, scene: Scene) {
  await writeFile(path, encodeScene(scene) + "\n", { flag: "wx" });
}

export async function editScene(path: string, update: (scene: Scene) => Scene, dryRun: boolean) {
  if (dryRun) return update((await readScene(path)).scene);

  const target = await realpath(path);
  const lockPath = `${target}.lock`;
  const lock = await open(lockPath, "wx").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new Error(`Scene is locked: ${path}`);
    }
    throw error;
  });
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  try {
    const scene = update((await readScene(target)).scene);
    await writeFile(temporary, encodeScene(scene) + "\n", { flag: "wx", mode: (await stat(target)).mode });
    await rename(temporary, target);
    return scene;
  } finally {
    try {
      await rm(temporary, { force: true });
    } finally {
      await lock.close();
      await rm(lockPath, { force: true });
    }
  }
}

export function sceneRelativeAsset(scene: string, asset: string) {
  return relative(dirname(realpathSync(scene)), resolve(asset));
}
