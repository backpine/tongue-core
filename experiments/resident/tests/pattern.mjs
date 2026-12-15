// The decoded signal is independent of FFmpeg, the driver and the candidate implementation.
export const W = 320,
  H = 192,
  fps = 30,
  frames = 96,
  clicks = [8, 48, 88];
export function picture(i) {
  const y = W * H,
    data = Buffer.alloc((y * 3) / 2, 128);
  for (let r = 0; r < H; r++) {
    const row = r * W;
    for (let x = 0; x < W; x++) {
      const bit = Math.floor(x / 40);
      data[row + x] =
        r < 32
          ? (i >> bit) & 1
            ? 220
            : 32
          : r < 64
            ? clicks.includes(i)
              ? 226
              : 20
            : r < 128
              ? 30 + Math.floor((x * 190) / W)
              : Math.abs(((i * 3) % W) - x) < 16
                ? 211
                : 70;
    }
  }
  for (let c = 0; c < 2; c++)
    for (let r = 32; r < 64; r++)
      for (let x = 0; x < W / 2; x++) {
        data[y + (c * y) / 4 + (r * W) / 2 + x] = [96, 160, 112, 144][(Math.floor(x / 40) + c) % 4];
      }
  return data;
}
export function soundtrack() {
  const data = Buffer.alloc(frames * 1600 * 4);
  for (const i of clicks)
    for (let s = 0; s < 240; s++) {
      const v = Math.round(Math.sin((2 * Math.PI * s) / 24) * 24000);
      data.writeInt16LE(v, (1600 * i + s) * 4);
      data.writeInt16LE(v, (1600 * i + s) * 4 + 2);
    }
  return data;
}
