import { audio, font, image, video } from "@tongue-core/film";

// Every file the film uses. The SDK's import step turns these into what the renderer reads.

export const inter = font("assets/source/fonts/Inter.woff2");
export const fraunces = font("assets/source/fonts/Fraunces.woff2");
export const figtree = font("assets/source/fonts/Figtree.woff2");

export const photos = {
  treeHero: image("assets/source/images/tree-hero-sawdust.jpg"),
  treeTop: image("assets/source/images/tree-topcut-sky.jpg", { maxSize: 900 }),
  treeClimber: image("assets/source/images/tree-climber-branch.jpg", { maxSize: 900 }),
  treeLogs: image("assets/source/images/tree-logs.jpg", { maxSize: 900 }),
  treeTruck: image("assets/source/images/tree-bucket-truck.jpg", { maxSize: 900 }),
  foodHero: image("assets/source/images/food-hero.jpg"),
  burrata: image("assets/source/images/food-burrata.jpg", { maxSize: 900 }),
  pizza: image("assets/source/images/food-pizza.jpg", { maxSize: 900 }),
  interior: image("assets/source/images/restaurant-interior.jpg", { maxSize: 900 }),
  roof: image("assets/source/images/ridgecraft-roof-hero.png", { maxSize: 900 }),
};

/** The narration: the Websites Cover video's audio (its transcript is next to it). */
export const narration = audio("assets/source/audio/narration.mp4");
/** A soft whoosh for the cut from the cold open. */
export const whoosh = audio("assets/source/audio/whoosh.wav");
/** Footage for the cold open: an earlier render of this very film. */
export const launch = video("assets/source/video/launch.mp4", { maxSize: 1920 });
