# @tongue-core/studio

Run `tongue studio my-film` to review a project at http://127.0.0.1:4420.
Saving a source edit rebuilds the preview in place and keeps the playhead. If a build fails,
Studio shows the error over the last working film. Use `--no-watch` to disable rebuilds.

To preview a build served with CORS, run `tongue studio --remote https://cdn.example/films/promo/`
or open `?build=<url>`. Annotation controls are available only when reviewing a local project.

## Navigate

Click or drag on the ruler or any track to seek. Click the current time to enter a zero-based
frame number or an `HH:MM:SS:FF` timecode. Drag the divider to resize the timeline.
The thin line under the ruler shows which frames are ready. At low zoom, a filmstrip can
represent a group of clips. Zoom in for individual clips and transitions.

| Action | Shortcut |
| --- | --- |
| Play or pause | Space |
| Step one frame | ← / → |
| Step one second | Shift + ← / → |
| Previous or next edit | ↑ / ↓ |
| First or last frame | Home / End |
| Zoom around the playhead | + / − |
| Zoom around the pointer | Ctrl or Cmd + wheel |
| Fit the film | 0 |
| Annotate the current frame | N |
| Show shortcuts | ? |

## Review a project

Press **N** for a timeline note or use the comment button beside a track. Right-click a
track or ruler to annotate the frame under the pointer. The layer picker shows each track’s clips and the selected frame.
Choose the entire timeline or a track with a click or the arrow keys. Click a marker or timestamp to jump back. **Annotations** lists active and
closed notes and lets you edit or delete them. Editing a resolved note reopens it and clears
its previous response. A removed track or shortened film leaves its notes available for reassignment.

Studio saves notes in `.tongue/annotations.sqlite` inside the project. Keep this file when clearing
caches. Notes stay out of builds and renders. Anyone who can reach the local Studio server can
edit its annotations, so use the default loopback host for private review.

From the project folder, an agent can work with the same notes even with Studio stopped.
Use the ID from the list, edit and verify the film, then record the change and close the note.

```sh
tongue --json annotations list
tongue --json annotations read 1
tongue --json annotations address 1 "Extended the lower third by 30 frames."
tongue --json annotations close 1
```

Append `--project my-film` from outside the project. Each note has a frame, a track ID
(`null` means the timeline), text, status, response, ID and revision. Studio refreshes
automatically when a command changes a note. A stale browser edit cannot overwrite a newer revision.

## Implementation

- `src/studio.tsx` connects the worker player, Effect Atom timeline and project events.
- `src/timeline/` renders the visible window, filmstrips, transitions, markers and track labels.
- `src/transport.tsx` owns playback controls, timecode entry and shortcuts.
- `src/annotations/` contains the shared schema, review atoms and editor. The SDK owns SQLite and HTTP.
- `window.tongueStudio` exposes playback, selection, readiness and frame hashes for automation.

Run `bun tools/ui-bench/studio-check.ts` from the repository root for the Chrome checks.
