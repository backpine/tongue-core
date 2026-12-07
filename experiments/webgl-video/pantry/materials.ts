export function scan(name: string, diffuseSize = "4k") {
  const base = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/";
  return {
    diffuse: base + diffuseSize + "/" + name + "/" + name + "_diff_" + diffuseSize + ".jpg",
    normal: base + "2k/" + name + "/" + name + "_nor_gl_2k.jpg",
    roughness: base + "2k/" + name + "/" + name + "_rough_2k.jpg",
    source: "https://polyhaven.com/a/" + name,
  };
}

export const maps = {
  face: scan("oak_veneer_02"),
  frame: scan("white_oak_veneer"),
  maple: scan("white_maple_veneer", "2k"),
  wall: scan("clay_plaster", "2k"),
  marble: scan("marble_01", "2k"),
  stone: scan("concrete_floor_01", "2k"),
};

export const rooms = {
  exterior: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/forest_slope_2k.hdr",
  dawn: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/kiara_1_dawn_1k.hdr",
  natural: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/brown_photostudio_02_1k.hdr",
  neutral: "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio_small_09_1k.hdr",
};
