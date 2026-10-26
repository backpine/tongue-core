/** @jsxImportSource react */
import type { ReactNode } from "react";

// The studio's icons: 20-unit strokes, drawn in currentColor.

const Svg = (props: { readonly children: ReactNode; readonly label: string }) => (
  <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={props.label}>
    {props.children}
  </svg>
);

export const PlayIcon = () => <Svg label="Play"><path d="M6.5 4.5v11l9-5.5z" fill="currentColor" stroke="none" /></Svg>;
export const PauseIcon = () => <Svg label="Pause"><path d="M7 4.5v11M13 4.5v11" strokeWidth="2.6" /></Svg>;
export const StartIcon = () => <Svg label="To the start"><path d="M5 4.5v11M15 5l-7 5 7 5z" /></Svg>;
export const EndIcon = () => <Svg label="To the end"><path d="M15 4.5v11M5 5l7 5-7 5z" /></Svg>;
export const BackIcon = () => <Svg label="A frame back"><path d="M12.5 5 7.5 10l5 5" /></Svg>;
export const ForwardIcon = () => <Svg label="A frame on"><path d="M7.5 5l5 5-5 5" /></Svg>;
export const ZoomInIcon = () => <Svg label="Zoom in"><path d="M10 5v10M5 10h10" /></Svg>;
export const ZoomOutIcon = () => <Svg label="Zoom out"><path d="M5 10h10" /></Svg>;
export const FitIcon = () => <Svg label="Fit the film"><path d="M3.5 7V4.5H6M14 4.5h2.5V7M16.5 13v2.5H14M6 15.5H3.5V13" /></Svg>;
export const PictureIcon = () => <Svg label="Pictures"><rect x="3.5" y="5" width="13" height="10" rx="2" /><path d="m3.5 13 4-3.5 3 2.5 2-1.5 4 3" /></Svg>;
export const SoundIcon = () => <Svg label="Sound"><path d="M4 8v4M7 6v8M10 4v12M13 7v6M16 9v2" /></Svg>;
