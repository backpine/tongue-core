# Releasing Tongue packages

Run the same command from the project root on Apple silicon or Linux x64.
Use a clean local checkout of `main` with push access to `origin`. Each
computer keeps its own Git metadata. Syncthing can share source files,
but it does not update the local Git index or branch.

```sh
npm login
bun run release
```

The command prints every version bump, npm tag, eligible package and deferred
dependency. Review the plan before confirming. Stable versions go to `latest`
and prereleases go to `next`. Use `bun run release --tag next` to stage a stable
version on that channel. Compatible semver ranges can still select it.

For a quick plan or a full rehearsal without publishing, run either command.

```sh
bun run release status
bun run release --dry-run
```

The dry run uses temporary manifests for Changesets. It runs verification,
builds and packs eligible packages, installs the selected tarballs with Bun
and npm in isolated projects, and runs npm's publish dry run. Review
`dist/release/preview.json` and `dist/release/tarballs/`. A dry run leaves
versions, Changesets, Git and npm unchanged. It cannot verify publish permissions.

## What ships

- Each public workspace under `packages/` owns its version. The planner
  compares proposed versions to npm and skips versions already there.
  A version bump committed earlier is picked up automatically.
- Platform restrictions come from each manifest's `os` and `cpu`.
  Apple silicon builds and checks the Apple renderer. Linux x64 builds
  Linux packages. An AMD renderer release requires an accessible AMD GPU.
  GPU releases test output using the CLI installed from the proposed packages.
- A dependency must be included earlier in the plan or have a compatible
  version on npm. This includes optional platform packages so a release on
  one machine cannot silently remove support for another. A missing
  dependency defers its consumers and leaves independent packages eligible.
- During the initial Linux media split the renderer can obtain its media
  tools from the existing Linux-only renderer 0.1.0-rc.16. Once the separate
  media package is available the next host build uses that dependency.
- A confirmed release applies the listed Changesets together, updates the
  lockfile and changelogs and commits the version changes. This includes
  bumps for deferred platforms in a mixed Changeset. Those versions stay
  pending on npm until the matching host runs the same command.
- After verification the command pushes `main`, publishes in dependency order
  and pushes an annotated Git tag for each successful package, for example
  `@tongue-core/cli@0.1.0`. If npm stops partway through, rerun the command
  from the versioned commit. Already published versions are skipped.
  If only a tag push failed, retry `git push origin refs/tags/<tag>`.

## Prepare changes

Use Bun 1.4.5 or later, npm, Git and the project's verification tools. Run
`bun install --frozen-lockfile` after cloning. See the [Mac guide](docs/apple-renderer.md)
and [Linux build requirements](packages/renderer/README.md) for native work.
Commit a Changeset with a package change. The release command uses Changesets
for version numbers and dependency updates. It does not guess bump sizes from a diff.

## Choose the scope

| Change | Packages to include in a Changeset |
|---|---|
| CLI flags or help | `@tongue-core/cli` |
| A compatible SDK fix | `@tongue-core/sdk` |
| Shared media, installation or selection | `@tongue-core/renderer` |
| Apple device, shader or codec fix | `@tongue-core/renderer-apple` |
| Linux audio and container binaries | `@tongue-core/media-linux-x64` |
| AMD codec or shader fix | `@tongue-core/renderer-amd` |
| CPU codec fix | `@tongue-core/renderer-cpu` |
| Breaking wire or binary interface | The affected consumers and implementations, with a matching protocol bump |

Run `bun run changeset` and commit the generated Markdown with the code. Use a patch for a fix,
a minor for a compatible feature and a major for a breaking change. For example, a driver fix
can be recorded in `.changeset/amd-decode.md`.

```md
---
"@tongue-core/renderer-amd": patch
---

Correct frame selection when seeking to a keyframe.
```

There are no fixed or linked groups. Use an explicit internal compatibility range such as
`workspace:^0.1.0-rc.15`. Staging strips the workspace prefix and checks each range against
the staged dependency. Raise the minimum when a consumer starts calling a new API. For changes
to shared Rust, C or shader inputs, include every package that ships a changed binary.

## Additional checks

- `bun run verify` runs type, cast, determinism, unit and Rust checks.
- `bun run verify:full` adds end-to-end application and browser tests.
- `bun run release smoke` exercises a complete local installation on this host
  including the CLI, Studio, Node and TypeScript. Build local platform binaries
  first. Offline kit checks remain separate from npm publication.

Every staged package carries the root MIT license. Fonts ship with their SIL Open Font License
texts. Review third-party codec terms separately before distributing native binaries.
