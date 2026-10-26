import { voiceover } from "@tongue-core/film";
import transcript from "../assets/source/audio/narration.transcript.json";
import { narration } from "./assets.ts";

// The narration (62.6–93.5 s of the Websites Cover audio) and the segment each scene speaks:
//
// "To get started with Heysegment Sites, all you have to do is install our MCP server, then go
//  to your favorite agent and say something like, use Heysegment to go analyze these five
//  websites, find the best images from each site, and then build out a beautiful, high
//  converting homepage for each business. | Out of the box, Heysegment builds forms that send
//  leads directly to the inbox of your client. | You can even instruct your agent to craft
//  beautiful custom templates that match the business owner's branding."

export const vo = voiceover({
  audio: narration,
  transcript,
  fps: 30,
  from: 62.6,
  to: 93.5,
  // The transcriber heard the brand two ways.
  fix: { "hay segment": "Heysegment", "a segment": "Heysegment" },
});

export const segments = {
  ask: vo.segment(undefined, "out of the box"),
  site: vo.segment("out of the box", "you can even"),
  message: vo.segment("you can even"),
};
