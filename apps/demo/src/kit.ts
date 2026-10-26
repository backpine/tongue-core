import { t, type Infer } from "@tongue-core/film";
import { fraunces, inter, photos } from "./assets.ts";

// The kit: the client business the agent builds a homepage for. Every scene reads it, so the same
// film is made for another business by swapping the kit; no scene code changes.

export const siteKit = t.kit({
  business: t.object({
    id: t.string(),
    name: t.string(),
    domain: t.string(),
    email: t.string(),
    phone: t.string(),
    eyebrow: t.string(),
    headline: t.string(),
    blurb: t.string(),
    rating: t.string(),
    nav: t.list(t.string(), { minLength: 1, maxLength: 5 }),
    services: t.list(t.string(), { minLength: 1 }),
    /** How many photos the agent found on the old site. */
    photosFound: t.number({ integer: true, min: 1 }),
  }),
  colors: t.object({
    primary: t.color(),
    deep: t.color(),
    cream: t.color(),
    paper: t.color(),
    ink: t.color(),
    muted: t.color(),
    accent: t.color(),
    line: t.color(),
  }),
  fonts: t.object({ display: t.font(), body: t.font() }),
  photos: t.object({ hero: t.image(), gallery: t.list(t.image(), { minLength: 4, maxLength: 4 }) }),
});

export type SiteKit = Infer<typeof siteKit>;

export const oakline = siteKit.of({
  business: {
    id: "oakline",
    name: "Oakline Tree Co.",
    domain: "oaklinetree.co",
    email: "hello@oaklinetree.co",
    phone: "(541) 555-0144",
    eyebrow: "Certified arborists in Bend, Oregon",
    headline: "Tree care that leaves your yard better than we found it.",
    blurb: "Removals, pruning and storm cleanup from a local crew that has looked after Central Oregon's trees since 2006.",
    rating: "4.9 ★ from 212 reviews",
    nav: ["Services", "Our work", "Reviews", "Service area"],
    services: ["Tree removal", "Pruning", "Storm cleanup"],
    photosFound: 14,
  },
  colors: { primary: "#1f4d36", deep: "#143323", cream: "#f6f2e8", paper: "#fbf8f2", ink: "#1a2820", muted: "#5d6a62", accent: "#e0ac4a", line: "#e2dccd" },
  fonts: { display: fraunces, body: inter },
  photos: { hero: photos.treeHero, gallery: [photos.treeTop, photos.treeClimber, photos.treeLogs, photos.treeTruck] },
});

/** The same film for a restaurant: swap the kit in film.tsx. */
export const trattoria = siteKit.of({
  business: {
    id: "trattoria",
    name: "Trattoria Sole",
    domain: "trattoriasole.com",
    email: "ciao@trattoriasole.com",
    phone: "(541) 555-0190",
    eyebrow: "Wood-fired since 1998",
    headline: "Handmade pasta and a table that feels like home.",
    blurb: "Seasonal plates from the Bend farmers' market, wood-fired pizza and a wine list from small Italian growers.",
    rating: "4.8 ★ from 498 reviews",
    nav: ["Menu", "Wine", "Private dining", "Visit"],
    services: ["Dinner for two", "Private dining", "Catering"],
    photosFound: 22,
  },
  colors: { primary: "#9c3d1f", deep: "#6e2914", cream: "#fbf1e4", paper: "#fdf8f1", ink: "#2b1a12", muted: "#7a6558", accent: "#f0b44c", line: "#ead9c6" },
  fonts: { display: fraunces, body: inter },
  photos: { hero: photos.foodHero, gallery: [photos.burrata, photos.pizza, photos.interior, photos.foodHero] },
});
