import { t, type Infer } from "@tongue-core/film";
import { photos } from "./assets.ts";
import type { SiteKit } from "./kit.ts";

// The other businesses in the prompt, and the lead who fills in the form: props the scenes take.

/** A website the agent is asked to study, as a prop schema. */
export const siteCard = t.object({
  id: t.string(),
  name: t.string(),
  domain: t.string(),
  photo: t.image(),
  /** Photos found on it. */
  images: t.number({ integer: true, min: 0 }),
  tint: t.color(),
});
export type SiteCardData = Infer<typeof siteCard>;

export const lead = t.object({ name: t.string(), phone: t.string() });
export type LeadData = Infer<typeof lead>;

/** The kit's business as a card: always the first of the five. */
export const featured = (kit: SiteKit): SiteCardData => ({
  id: kit.business.id,
  name: kit.business.name,
  domain: kit.business.domain,
  photo: kit.photos.hero,
  images: kit.business.photosFound,
  tint: kit.colors.primary,
});

export const otherSites: ReadonlyArray<SiteCardData> = [
  { id: "ridgecraft", name: "Ridgecraft Roofing", domain: "ridgecraftroofing.com", photo: photos.roof, images: 9, tint: "#3d5a80" },
  { id: "piccola", name: "Piccola Pizza", domain: "piccolapizza.co", photo: photos.pizza, images: 17, tint: "#c0392b" },
  { id: "harbor", name: "Harbor Room", domain: "harborroom.com", photo: photos.interior, images: 11, tint: "#8a6d3b" },
  { id: "burrata", name: "Burrata Bar", domain: "burratabar.com", photo: photos.burrata, images: 8, tint: "#a0782f" },
];

export const dana: LeadData = { name: "Dana Whitfield", phone: "(541) 555-0182" };
