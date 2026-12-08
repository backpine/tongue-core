import { audio } from "@tongue-core/film";
import { video } from "@tongue-core/film";
import { font } from "@tongue-core/film";

export const face = font("assets/fonts/Anton-Regular.ttf");

export const travelCoast = video("https://media.tongue.dev/dcyeasfj8zs8", {
  name: "travel-coast",
  sha256: "e71107d3a72099ee43c4619aa7044d3ec17b685af999c218aa8b3a50437183b1",
  maxSize: 720,
});

export const sound = audio("https://media.tongue.dev/212zmqxsty3b", {
  name: "sound",
  sha256: "7ee46fd4e78d22846a256792f9d6a773e96492c618eb6a3a78de55b5865806b1",
});
