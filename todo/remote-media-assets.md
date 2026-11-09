# Media assets by URL

Applications built on Tongue often keep their media in hosted storage, not in
the project. They want a film to use that media where it already lives, by URL,
without the media or anything derived from it being copied into the project or
its build.

## Our use case

TongueDev makes studios from cuts of screen recordings. A cut is a set of files
that are all the same length and line up exactly: the screen, the camera, the
microphone and a transcript. TongueDev keeps each file in its own storage at a
stable public URL, and a cut never changes once it is made. A studio is a Tongue
project in its own Git repository. The film composes the screen, the camera and
the voice over a few minutes of footage.

We want the studio's repository to hold the film's code and its build, and no
media. The footage should stay at its URLs, and every studio that uses a cut
should share it.

## What happens today

- An asset has to be a file on disk under the project, so someone has to
  download the cut's files into the project by hand before the film will build.
  Anyone else who opens the project has to download them again.
- The build turns each media asset into what previews need (proxy segments,
  posters, decoded audio) and puts those files in the build. Because the build
  is committed, the media ends up in the repository anyway. For a two-minute
  walkthrough this is about 70 MB per version, and each re-import adds another
  copy to Git history.
- A final render needs the original videos, which aren't in the build, so the
  application has to find them and supply them separately.

## What we'd like

- A film can declare a video or audio asset by URL.
- Building, previewing and rendering all work without the media, or files
  derived from it, being stored in the project or its build.
- A project can be opened, built and saved on any machine without first
  fetching the originals by hand.
- Previews stay as responsive as they are today.

## Areas of core this touches

At a high level, without proposing a design:

- **Declaring assets:** what a URL source means, and how its identity and
  changes are recognised.
- **Importing and building:** how a build learns a remote asset's facts (length,
  size, frame rate) and refers to files it doesn't contain.
- **Preview playback:** where the player gets proxies, posters and audio when
  they aren't in the build.
- **Final rendering:** reading original footage and audio from remote sources.
- **Producing previews:** who makes them, when, and where they are kept. This
  may be the application's concern, with core defining what is needed.

## Questions for the core team

- Is this a property of an asset, of a build, or of the host that serves it?
- Should core produce derived files and leave storing them to the host, or
  should hosts be able to supply them already made?
- How should availability, authentication and caching of remote media be
  handled, during previews and in renders?
- How does this fit other hosts and storage, beyond TongueDev?

## Scope

This note describes the problem and one consumer's use case. The model, API
design and implementation are left to the core team.
