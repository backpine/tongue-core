export type ModelAsset = { readonly kind: "model"; readonly id: string };
export type EnvironmentAsset = { readonly kind: "environment"; readonly id: string };

export function model(id: string): ModelAsset {
  return { kind: "model", id };
}

export function environment(id: string): EnvironmentAsset {
  return { kind: "environment", id };
}

export function safeId(id: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new Error("Invalid identifier: " + id);
  return id;
}

const revision = "e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea";

function sample(name: string, credit: string, license: string) {
  const path = "KhronosGroup/glTF-Sample-Assets";
  const directory = "Models/" + name;
  return {
    url: "https://raw.githubusercontent.com/" + path + "/" + revision + "/" + directory + "/glTF-Binary/" + name + ".glb",
    page: "https://github.com/" + path + "/blob/" + revision + "/" + directory + "/README.md",
    credit,
    license,
  };
}

function hdri(name: string, credit: string) {
  return {
    url: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/" + name + "_1k.hdr",
    page: "https://polyhaven.com/a/" + name,
    credit,
    license: "CC0 1.0",
  };
}

export const sources = {
  models: {
    "matrix-support": {
      url: "https://idea.backpine.com/files/2335570c-a22d-420f-af1a-e7288e2a6ab7/content",
      page: "https://idea.backpine.com/files/6fc2a12e-f806-4c15-869a-01f2c4c97e7d/content",
      credit: "Backpine, from the original Matrix Support product photography",
      license: "Project asset",
      sha256: "cd95e2ec23cabdf3c1f554d929d2c9deeeb6c7f4402bd9786e44aec677713f05",
      local: new URL("../../../../backpine-youtube/matrix-support-asset-prep/deliverables/matrix-support-bottle.glb", import.meta.url),
    },
    "chronograph": sample("ChronographWatch", "graphiccompressor and Eric Chadwick", "CC BY 4.0; marks retain their own terms"),
    "velvet-chair": sample("SheenChair", "Wayfair, LLC and Eric Chadwick", "CC0 1.0"),
    "toy-coupe": sample("ToyCar", "Guido Odendahl and Eric Chadwick", "CC0 1.0"),
    "iridescent-lamp": sample("IridescenceLamp", "Wayfair, LLC and Eric Chadwick", "CC BY 4.0"),
    "hurricane": sample("GlassHurricaneCandleHolder", "Wayfair, LLC and Eric Chadwick", "CC BY 4.0; marks retain their own terms"),
  },
  environments: {
    "softbox": hdri("studio_small_09", "Sergej Majboroda"),
    "dawn": hdri("kiara_1_dawn", "Greg Zaal"),
    "workshop": hdri("artist_workshop", "Poly Haven"),
  },
};
