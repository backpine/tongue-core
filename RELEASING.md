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

## Apple-only release from macOS

On Apple silicon, `bun run release apple` prepares just the Apple device package,
the discovery host and the CLI, in that order. Use this for the staged 0.1.0
release. The general `publish` command covers every pending package and runs
on Linux. Do not run it for this three-package release.

Start with a clean Git checkout, Bun 1.4.5 or newer, Rust, Xcode Command Line
Tools, FFmpeg, FFprobe and npm. Build the Mac artifacts once or restore the
verified archive for this source revision. Then run the scoped dry run.

```sh
bun install --frozen-lockfile
bun run build:apple
bun run release apple
```

The Mac command verifies the binary and input hashes and compiles the declarations
needed for staging. Only the three selected tarballs go to
`dist/release/apple/tarballs/`. It checks currently published dependencies,
runs native tests, installs the tarballs in fresh Bun and npm projects and
checks automatic H.264 and pinned HEVC exports before invoking npm.

The scoped manifests accept the published SDK starting at 0.1.0-rc.15.
Linux consumers use the existing Linux-only renderer 0.1.0-rc.16 as an
optional source of media tools until the separate Linux media package ships.
No SDK, AMD, Linux media, CPU or raster package is released by this command.
No AMD device or Linux build is required on the Mac.

After reviewing the dry run, authenticate to npm with publishing rights
for the scope. The following command publishes and creates local Git tags.
It defaults to the npm `next` channel. These are stable 0.1.0 versions,
so compatible semver ranges may also resolve them. Use `--tag latest`
on both commands only if that is the intended promotion.

```sh
npm whoami || npm login
bun run release apple --yes
```

## Preview locally

Use Linux x64 with Bun 1.4.5 or newer and the [native build dependencies](packages/renderer/README.md).
First [import the qualified Apple binaries](docs/apple-renderer.md#hand-off-the-tested-binaries)
from the same revision. The public Linux build stages all platforms. A local
macOS preview lists the complete plan but only packs the Mac and portable packages.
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
  public packages. Set `TONGUE_TEST_AMD=1` to require an AMD probe in the npm consumer.
  Run `bun run verify:native` for [offline CLI checks and reference comparisons](tools/certify/README.md#local-native-regressions).

## Apply a reviewed release

The Apple Changeset proposes stable `0.1.0` versions. To stage them on the
`next` channel first, use `--tag next` on both publish commands. An npm tag
does not turn a stable version into a prerelease.

Use `bun run release version` only when ready to consume pending Changesets. Review the
manifest, changelog and lockfile changes, commit them, and run verification again. For a
prerelease series use Changesets prerelease mode and review the proposed tags before publishing.

Once package versions are in the manifests, use `bun run release status` and
`bun run release publish` to inspect the actual pending npm release. An empty
Changesets preview means there are no further version changes to apply.

The npm pipeline includes all non-private workspaces under `packages/`, including
`@tongue-core/renderer`, `@tongue-core/renderer-amd` and `@tongue-core/renderer-cpu`.
Run `bun run pack:native` first to build the Linux binaries. Packaging uses curl to
download any missing audio sources pinned in `packages/renderer/audio-sources.sha256`.
The npm CLI has an optional host that discovers the platform. The Linux
media tools and the Apple binaries are separate platform dependencies. The offline CLI uses a pinned catalog of backend archives.
Review codec redistribution, artifact trust and registry delivery before release.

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
