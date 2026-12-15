# Releasing Tongue packages

Each package owns its version. Changesets calculates the new versions and updates dependent
packages when their declared ranges need to change. The root package is private. The CLI
reports its own version and project manifests record the SDK version. Native render reports
include the backend package name, version, API and digest.

## Choose the scope

| Change | Packages to include in a Changeset |
|---|---|
| CLI flags or help | `@tongue-core/cli` |
| A compatible SDK fix | `@tongue-core/sdk` |
| Shared media, installation or selection | `@tongue-core/renderer` |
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
`workspace:^0.1.0-rc.14`. Staging strips the workspace prefix and checks each range against
the staged dependency. Raise the minimum when a consumer starts calling a new API. For changes
to shared Rust, C or shader inputs, include every package that ships a changed binary.

## Preview locally

Use Linux x64 with Bun 1.4.5 or newer and the [native build dependencies](packages/renderer/README.md).
From the root run the following commands.

```sh
bun install --frozen-lockfile
bun run pack:native
bun run release preview
bun run verify:full
```

- `pack:native` builds the current workspace versions. Copy `dist/native-linux-x64/installed`
  to use the ready-to-run CLI, or install the smaller `bundle` using its frozen lockfile.
- `release preview` applies the pending Changesets in a temporary workspace, builds and
  checks the proposed tarballs, and runs `npm publish --offline --dry-run --ignore-scripts`
  only for changed packages. Inspect `dist/release/preview.json`. It leaves source versions,
  pending Changesets, tags and the lockfile untouched. A dry run checks packaging and cannot
  prove registry authorization. A bump from an RC may propose a stable release.
- `verify:full` includes isolated release-plan tests and a clean consumer installation of the
  public packages. Follow the [native qualification guide](tools/certify/README.md) for the
  private CLI, both backends, reference comparisons and library traces.

## Apply a reviewed release

Use `bun run release version` only when ready to consume pending Changesets. Review the
manifest, changelog and lockfile changes, commit them, and run verification again. For a
prerelease series use Changesets prerelease mode and review the proposed tags before publishing.

The public pipeline discovers non-private workspaces under `packages/`. It excludes the
three private native packages and preserves the public CLI's existing default. Keep those
packages private until codec redistribution, artifact trust and registry delivery are reviewed.
The private CLI variant requires the native host, recorded in its staged dependencies.

| Command | Behavior |
|---|---|
| `bun run release status` | Compare each public version to npm and report account and Git state |
| `bun run release build` | Compile JavaScript and declarations in dependency order into `dist/release/stage` |
| `bun run release pack` | Check package contents, exports, type paths, licenses and ranges |
| `bun run release smoke` | Install tarballs into a clean project and exercise CLI, Studio, Node and TypeScript |
| `bun run release publish` | Verify, pack, smoke-test and dry-run missing public versions |
| `bun run release publish --yes` | Publish pending public versions and create a Git tag per successful package |

Real public releases need a clean Linux x64 checkout, built rasters, npm login and publishing
access to the `@tongue-core` scope. The default tag is `next` for prereleases and `latest`
for stable versions. Git tags use `@tongue-core/cli@0.1.0` form. Push reviewed tags separately.
If a publish stops partway through, inspect npm and Git, then retry. Already published versions
are skipped. Ship corrections as new versions and deprecate affected versions where appropriate.

Every staged package carries the root MIT license. Fonts ship with their SIL Open Font License
texts. Review third-party codec terms separately before distributing native binaries.
