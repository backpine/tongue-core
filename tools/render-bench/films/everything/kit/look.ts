import { t } from "@tongue-core/film";
import { cutout, fraunces, inter, photo, texture } from "../assets.ts";

// The film's kit: what every scene shares, declared once and checked when the film is planned.

export const lookKit = t.kit({
  colors: t.object({ deep: t.color(), paper: t.color(), accent: t.color(), warm: t.color() }),
  fonts: t.object({ display: t.font(), body: t.font() }),
  photos: t.list(t.image()),
});

export const look = lookKit.of({
  colors: { deep: "#0d1024", paper: "#f4f1ea", accent: "#4f7cff", warm: "#ff9f43" },
  fonts: { display: fraunces, body: inter },
  photos: [photo, cutout, texture],
});
