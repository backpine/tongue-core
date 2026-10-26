import { t } from "@tongue-core/film";
import { inter } from "../assets.ts";

export const brand = t.kit({
  colors: t.object({ ink: t.color(), accent: t.color() }),
  fonts: t.object({ display: t.font() }),
});

export const look = brand.of({ colors: { ink: "#f6efe3", accent: "#ff6b3d" }, fonts: { display: inter } });
