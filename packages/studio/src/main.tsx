/** @jsxImportSource react */
import { createRoot } from "react-dom/client";
import { studioConfig } from "./config.ts";
import { Studio } from "./studio.tsx";

// The studio's entry: the page's config, and the app in #studio.

const host = document.getElementById("studio");
if (!host) throw new Error("The studio's page needs a #studio element.");
createRoot(host).render(<Studio config={studioConfig(window.TONGUE_STUDIO, location.search)} />);
