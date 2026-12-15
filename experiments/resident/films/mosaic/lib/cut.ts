import { audio, video } from "@tongue-core/film";

// Cut mqd847pgb9jk of recording d02ea6rqqafg, "One Coherent Thought • camera take": 0:08, 244 frames at 30 fps.
// Written by `tongue-pro cut assets mqd847pgb9jk`; run it again to switch the film to another cut.
//
// Every file starts at the cut's start and lasts exactly as long as it does: clips of them that

export const camera = video("https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/d02ea6rqqafg/cuts/mqd847pgb9jk/camera.mp4", {
  name: "camera",
  sha256: "5994b27ea6758414d052763ab904d71b7bb1784d429f5924a837d4a8a5727fd5",
  maxSize: 1920,
});

export const microphone = audio("https://media.tongue.dev/accounts/52bg3j69fq7y/recordings/d02ea6rqqafg/cuts/mqd847pgb9jk/microphone.flac", {
  name: "microphone",
  sha256: "41bea7aa7a1f622846e059c71f5282163676b09d01180898272ec36a10132413",
});

/** Each video's picture size, in pixels: what the film lays the footage out by. */
export const PICTURE = { camera: { width: 1920, height: 1080 } };

/** The cut's length in frames at 30 fps: how long each of its files lasts. */
export const CUT_FRAMES = 244;
