# The publishing lifecycle

How Tongue's packages go from a change to npm on Linux x64, Windows x64 or Apple silicon.
This is the reference for people and agents working
on releases. The tools are in `scripts/` (a map is at the end), and every rule below is enforced
by them. If a rule here and the code disagree, the code is wrong or this file is out of date: fix
one of them.

## The model

Three records together answer "what is published, what isn't, and can it go out?":

| Record | Holds | Written by |
|---|---|---|
| **git** (`main`) | every package's version, its code, and the built binaries of platform packages with their `build.json` | you, `bun run build:native`, `bun run verify:hw`, the release's version commit |
| **npm** | which versions are published, and their dist-tags | `bun run release` |
| **git tags** | `@tongue-core/<package>@<version>` on the commit each version was published from | `bun run release` |

A package is **pending** when its version in git isn't on npm. A release publishes the pending
packages that are ready, in dependency order, and tags each one. Nothing else keeps state: there
is no lock file or release database to update. `bun run status` reads all three and prints the
current picture.

Because a platform package's binaries are committed, publishing doesn't build anything. Each
machine builds and hardware-tests the binaries only it can build, commits them, and then **either
machine can publish any package**.

## Commands

All of them run from the repo root on either machine.

| Command | What it does |
|---|---|
| `bun run status` | Git state, npm login, pending Changesets, each package's version against npm and what the next release does with it, the state of each native payload, and shipped code changed since a package's last release with no Changeset. Read-only. |
| `bun run change` | Record a Changeset: which packages a change releases and how big the bump is (same as `bun run changeset`). |
| `bun run verify [packages…]` | Repo checks, then types and portable tests for the **chain**: the workspaces changed since `origin/main` (committed or not) and every workspace that uses them. `--all` checks every workspace. `--base <ref>` compares with another ref. `--e2e` adds the end-to-end checks. `--with-hw` adds this machine's hardware tests in the chain. |
| `bun run verify:full` | `verify --all --e2e`: everything that can run on this machine except the hardware tests. |
| `bun run build:native [packages…]` | Build this machine's platform packages whose source changed since their committed build (`--force` rebuilds anyway), and record each one in its `build.json`. |
| `bun run verify:hw [packages…]` | Run the available hardware suites, or require each named package. A pass is stamped in `build.json` (`--no-stamp` skips the stamp). |
| `bun run release [packages…]` | Version, verify, pack, install, push `main`, publish and tag. With names, it publishes only those packages and any unpublished dependencies they need. `--dry-run` does everything up to publishing and changes nothing. `--skip-hw` is explained under "Skipping hardware tests". `--yes` doesn't ask for confirmation. `--otp <code>` is for when npm asks for a one-time password. |
| `bun run release pack [packages…]` | Tarballs of the current versions in `dist/release/tarballs`, to try in another project. |
| `bun run release smoke` | Install the packages as published in a clean folder and use them (part of `verify --e2e`). |
| `bun run pack:native` | The offline kit (`dist/native-<host>`), separate from npm. |

Package names can be given short (`cli`) or in full (`@tongue-core/cli`).

## Packages

There are two kinds of package.

- **Portable** (`film`, `engine`, `project`, `templates`, `ui`, `studio`, `sdk`, `renderer`, `cli`).
  These are TypeScript, compiled to `dist/` when staged. Either machine builds, tests and publishes them.
- **Platform** (any manifest with a `native` field). These ship binaries for one host, named by their `os`/`cpu`:

  | Package | Host | Payload (committed) | Hardware tests need |
  |---|---|---|---|
  | `renderer-apple` | darwin-arm64 | `target/bin` (Metal, VideoToolbox, media tools) | Apple silicon |
  | `renderer-amd` | linux-x64 | `target/bin` (VA-API, GPU raster) | an AMD GPU and access to `/dev/dri/renderD*` (the `render` group) |
  | `renderer-nvidia` | linux-x64 | `target/bin` (NVDEC, GLES, NVENC) | a supported NVIDIA GPU and driver |
  | `renderer-nvidia-win32-x64` | win32-x64 | `target/bin` (NVDEC, GLES, NVENC) | a supported NVIDIA GPU and driver 551.76 or newer |
  | `media-win32-x64` | win32-x64 | `target/bin`, `target/sources` (audio tools, libraries and sources) | Windows x64 |
  | `renderer-cpu` | linux-x64 | `target/bin` (software codecs) | Ubuntu 24.04 libraries |
  | `media-linux-x64` | linux-x64 | `target/bin`, `target/sources` (audio tools, their libraries and sources) | Ubuntu 24.04 |
  | `raster-linux-x64` | linux-x64 | `lib/` (native and GPU rasters) | an x64 CPU, a Vulkan GPU for the GPU raster |

  The `native` field lists the inputs a payload is built from:

  ```json
  "native": { "inputs": ["packages/renderer-cpu/native", "packages/renderer-cpu/build.sh", "crates/media"] },
  "scripts": { "build": "bash build.sh", "test": "bun test" },
  "devDependencies": { "@tongue-core/cli": "workspace:*", "@tongue-core/renderer": "workspace:*" }
  ```

  `scripts.build` writes the payload. The payload is every path in `files` except `README.md`.
  `scripts.test` runs the hardware tests. The `devDependencies` name the workspaces those tests
  exercise, which is how a change to the renderer or the CLI pulls the hardware tests into its
  chain.

Workspaces under `apps/` are private. They are never published, but they are in the chain and their
tests run like any other workspace's.

## The lifecycle of a change

1. **Change the code** on a branch, or directly on `main` if you work alone.
2. **Record it:** `bun run change`, then pick the packages that ship the change and a bump for
   each (see "Versions"). Commit the generated `.changeset/*.md` with the code. A change that
   ships nothing (tests, docs, tooling) needs no Changeset.
3. **Verify:** `bun run verify`. This runs the repo checks and the chain's portable tests. At the
   end it says which hardware tests are in the chain on this machine and which can only run on
   the other one.
4. **For a platform package, on its host:** `bun run build:native`, then `bun run verify:hw`.
   Commit the payload together with `build.json`. If you changed an input on the wrong machine
   (`crates/media` is an input to both Apple and Linux packages), the other machine owes a build.
   `bun run status` names it as stale on both machines until that build is committed.
5. **Merge to `main` and push.** The other machine gets the code, the Changesets and the payloads with `git pull`.
6. **Release** from either machine: `bun run release --dry-run` to rehearse, then `bun run release`.

Steps 3 and 4 can happen on different days and machines. The release checks what it relies on
(the native states and its own verification), so it never depends on remembering that they ran.

## Native payloads and `build.json`

`build.json` sits next to `package.json` in each platform package:

```jsonc
{
  "inputs": "1c4160bc…",                       // digest of every file under native.inputs (tracked or new, not ignored)
  "files": { "target/bin/libtongue_cpu.so": "5182…", … },  // sha256 of every payload file
  "built": { "host": "linux-x64", "at": "2026-12-17T19:48:16Z" },
  "tested": { "files": "…", "host": "linux-x64", "at": "…" } // digest of `files` that passed verify:hw, or null
}
```

From the record and the working tree, either machine can work out a package's **state** without
building anything:

| State | Meaning | What to do (on the package's host) | Publishes? |
|---|---|---|---|
| `ready` | built from the current source, and those exact bytes passed the hardware tests | nothing | yes |
| `untested` | built from the current source, not yet hardware-tested | `bun run verify:hw <pkg>`, commit `build.json` | only with `--skip-hw` |
| `stale` | an input changed since the build | `bun run build:native <pkg>`, then `verify:hw`, commit | no |
| `modified` | a payload file differs from what `build.json` recorded | `bun run build:native <pkg>` | no |
| `unbuilt` | no `build.json` | `bun run build:native <pkg>`, then `verify:hw`, commit | no |

Some details:

- The source digest normalizes CRLF to LF in UTF-8 text so Windows and Linux checkouts agree.
  Binary inputs and every file in the built payload are hashed byte for byte.
- A rebuild that produces identical bytes keeps the test stamp, so `build:native --force` on clean
  source doesn't cost you a hardware run.
- Payloads are committed in place. `.gitignore` ignores `target/` everywhere except
  `packages/renderer-*/target/bin`, `packages/media-*/target/bin` and `packages/media-*/target/sources`.
  A new platform package whose payload lives elsewhere needs a matching exception.
- The payload carries no package version. The version is written into the tarball's `package.json`
  when the package is staged, so you can build before you know the release version.
- The published tarball keeps the payload layout (`target/bin/...`), because the renderer finds its
  binaries there at run time.

## Tests: where they live and what runs

**The rule:** a test that can't pass on both machines, with only the documented toolchain
installed, doesn't belong in a portable package. It goes in the platform package for the hardware it
needs.

- **Portable tests** live in each workspace's `test/` and run with `bun test`, through
  `bun run verify`. They must not skip themselves because a device or a binary is missing.
- **Hardware tests** live in the platform package's `test/`, and its `scripts.test` runs them through
  `bun run verify:hw`. Host OS and architecture determine which binaries can be built and
  packed. A GPU package also declares `native.device`. Automatic runs report absent devices
  as pending. Naming a package explicitly requires that device, and a present device with
  broken permissions or drivers fails qualification. Only a successful suite can stamp a
  payload. The CLI checks live in `tools/certify/output.ts` for AMD, NVIDIA and Apple,
  and in `test/cli.test.ts` for CPU.
- **Shared contract suites** live with the code they check and are imported by every platform
  package that has to meet them. For example `packages/renderer/test/contracts/media.ts` is run by
  both `media-linux-x64` and `renderer-apple`.
- **Repo checks** run on every `verify`: types of `scripts/` and `tools/`, no casts, deterministic
  frame math, the release tooling's tests, `tools/certify` tests, and `cargo test` for each crate.
- **End to end** (`--e2e`): the demo through the CLI, the templates, the UI in Chrome, and the packages
  as installed. Slow and opt-in. Run `bun run verify:full` before a larger release.

**The chain.** A changed file belongs to the workspace folder it's in, and to every platform
package that lists it in `native.inputs`. The chain is those workspaces plus everything that
depends on them, counting `devDependencies`. So a change to `crates/media` puts every media-shipping
platform package in the chain, and a change to `packages/sdk` puts in the CLI, the renderer, the
apps and the hardware tests of every platform package that exercises them.

## Versions

- **Independent versions.** Every package has its own version. Changesets computes them. There are no
  fixed or linked groups. Look at the Changesets in `.changeset/`, or `bun run status`, to see what
  the next release bumps.
- **Choosing a bump:** patch for a fix, minor for a compatible feature, major for a breaking change.
  Below 1.0 (all of Tongue today), a breaking change is a minor bump.
- **Include every package that ships the change.** A change to shared Rust, C or shader inputs
  ships in every platform package that lists them. Give each of those packages a bump, or its
  published binary stays old.
- **Dependents.** Code dependencies are written `workspace:^` and published as `^<version at
  release>`. A patch or a compatible minor never forces dependents to republish: the range they
  already published accepts it. A bump that leaves a dependent's published range (a 0.x minor,
  or any major) also gets that dependent a patch with an updated range. Changesets adds these by
  itself (`updateInternalDependencies: "patch"`), and `bun run status` lists them as bumps.
- **Prereleases graduate on their next patch.** A package at `0.1.0-rc.15` that gets a patch
  Changeset is released as `0.1.0`. Prereleases go to the `next` dist-tag and stable versions to
  `latest`. Both are chosen from the version.
- **Platform ranges are protocol ranges.** The renderer and the SDK list platform packages as
  optional dependencies with an explicit floor, such as `"@tongue-core/renderer-apple": "workspace:^0.1.0"`,
  published as written without the `workspace:` prefix. Binaries and their host agree at run time
  through the protocol check in `packages/renderer/src/install.ts` (`tongue.api`, `output`), not
  through matching versions. Raise the floor only when the host starts to need something new from
  the binary. That is a protocol break: until the platform package publishes, the planner holds
  the renderer (and so the CLI).
- **Bump platform packages with a patch** unless the renderer must require the new binary. Below
  1.0, a minor bump (`renderer-apple` 0.1.0 → 0.2.0) falls outside the renderer's `^0.1.0`, so
  Changesets gives the renderer a patch whose range is raised to `^0.2.0`. That is exactly the
  protocol break above.

## What `bun run release` does

1. **Checks git:** fetches `origin`, then requires `main`, no uncommitted changes, and nothing on `origin/main`
   that this checkout lacks. Local commits ahead of `origin/main` are fine, because the release pushes `main`.
   Checks npm with `npm whoami`. A dry run notes a failing check and goes on.
2. **Computes versions:** applies the pending Changesets to a temporary copy of the manifests, so the working
   tree doesn't change.
3. **Plans** against npm (`scripts/release/plan.ts`) and writes `dist/release/plan.json`. A pending package publishes when:
   - each Tongue dependency's published range is met by a version on npm, or by a package published
     earlier in the same run;
   - for a platform package, its state is `ready` (or `untested` with `--skip-hw`).

   Anything else is **held**, with a reason that says what to do. Packages that don't depend on a
   held package still publish. With package names, the plan is limited to those packages and their
   unpublished dependencies, and the rest show as `later`. If any package's git version is behind
   npm, the plan stops: pull first.
4. **Asks for confirmation**, unless `--yes` or `--dry-run` was given.
5. **Verifies:** runs `bun run verify <packages to publish> --with-hw`, which covers the repo checks, the chain's
   portable tests, and the hardware tests in the chain that this machine can run.
6. **Stages and packs:** compiles to `dist/`, resolves `workspace:` ranges, and drops `scripts`,
   `devDependencies` and `native`. Then checks each tarball's contents and that every Tongue range in
   it can be met, by npm or by this release.
7. **Installs** the tarballs that this machine can install into clean projects with Bun and with
   npm (everything else comes from npm), and uses them. On this host it also runs the backend
   checks. Another host's platform tarball is only packed and checked here. Its binaries were tested on
   their own host.
8. **Dry-runs** `npm publish --dry-run` for each tarball. **A `--dry-run` release stops here**, having changed nothing.
9. **Versions:** runs `changeset version` and `bun install`, checks that the manifests match the plan,
   and commits "Version packages for npm release". Then pushes `main`.
10. **Publishes** in dependency order. `npm publish` runs in your terminal. npm prints a link: open
    it and approve the publish in the browser. After each one, an annotated tag
    `@tongue-core/<pkg>@<version>` is created on the version commit (for a platform package, with
    its native state in the message) and pushed.

Everything slow (verification, packing, installs) happens before the first approval, so you can
start a release and come back to approve. **If it stops partway**, run `bun run release` again.
Versions already on npm are skipped, and the rest publish. If a package published but its tag
didn't, `bun run status` shows `published, but untagged`. Create and push that tag by hand on
the version commit.

### Skipping hardware tests

`--skip-hw` allows `untested` platform payloads and leaves out this machine's hardware tests. It
never allows a `stale`, `modified` or `unbuilt` payload: those were not built from the code being
published. Use it when the hardware isn't available and the change can't affect the binary's
behaviour, for example a README change or a version bump forced by a dependency. A tag published
this way says so in its message.

### npm authentication

Publishing uses your npm session (`npm login`) and a browser approval for each package. There are no
tokens and no CI publishing. `bun run status` shows whether you are logged in. `--otp <code>` is
there for when npm asks for a one-time password instead.

## Cross-machine recipes

**A Mac-only fix (`renderer-apple`), published from Linux**

```sh
# Mac
bun run change                 # renderer-apple: patch
bun run build:native           # rebuilds renderer-apple (its inputs changed)
bun run verify:hw              # Apple hardware tests; stamps build.json
bun run verify
git add -A && git commit && git push
# Linux
git pull
bun run status                 # renderer-apple: bump pending, payload ready
bun run release
```

**A change to shared native code (`crates/media`)**

Both machines owe a build. Linux runs `build:native` and `verify:hw` and commits. Until the Mac
does the same, `renderer-apple` is `stale` and held, and everything else can publish. Releasing
before the Mac catches up is fine: `renderer-apple` publishes in a later release from either
machine.

**A portable change (`sdk`)**

Release from either machine. The release runs the hardware tests in the chain that the releasing
machine can run. If the change could affect the other host's backend, run `bun run verify:hw`
there before releasing. Its test stamps don't depend on portable code, so nothing forces this.

**Only some packages:** `bun run release cli` publishes the CLI and whatever unpublished packages
it needs, and nothing else.

## Adding a platform package

1. Create `packages/<name>/package.json` with `os`, `cpu`, the payload in `files`, `native.inputs`,
   `scripts.build`, `scripts.test`, `devDependencies` on the workspaces its tests exercise
   (`workspace:*`), and `"publishConfig": { "access": "public" }`.
2. Make sure `.gitignore` lets the payload be committed. `target/bin` under `renderer-*` and
   `media-*` already is.
3. Put its hardware tests in its `test/`, with no skip guards.
4. Have the consumer list it in `optionalDependencies` with an explicit protocol range.
5. On its host, run `bun run build:native <name>` and `bun run verify:hw <name>`. Then `bun run change`
   to record the bump, and commit it all.

## Invariants: don't break these

- A release never builds native code, and never publishes a payload that wasn't built from the
  committed source.
- A version in git that isn't on npm is pending, and a later release publishes it. Never move a
  package's version backwards, and never reuse a published version for different code.
- Each published version has one tag, on the commit its tarball was built from.
- Portable tests pass on both machines. Hardware tests only run, and only pass, on their host.
- `scripts/release/plan.ts` stays a pure function of versions, npm and native states, with its rules
  covered by `plan.test.ts`.
- No type casts anywhere (`bun run check:casts`).

## Map of the tools

| File | Role |
|---|---|
| `scripts/release.ts` | `status`, `release`, `release pack`, `release smoke` |
| `scripts/verify.ts` | `verify`, `verify:hw`, `verify:full` |
| `scripts/native.ts` | `build:native` |
| `scripts/release/plan.ts` | What publishes, what is held and why (pure, unit-tested) |
| `scripts/release/native.ts` | `build.json`: states, building, test stamps |
| `scripts/release/graph.ts` | The workspace graph: the chain, which workspace owns a file, test commands |
| `scripts/release/versions.ts` | Changesets applied to a temporary copy of the manifests |
| `scripts/release/registry.ts` | npm: versions, dist-tags, login |
| `scripts/release/git.ts` | Branch, sync with `origin/main`, tags |
| `scripts/release/workspace.ts` | Manifests, hosts, range resolution |
| `scripts/release/stage.ts`, `pack.ts`, `consumer.ts`, `smoke.ts` | Tarballs: compile, pack and check, install and use |
| `dist/release/plan.json` | The last release plan (not committed) |

Every staged package carries the root MIT license. Fonts ship with their SIL Open Font License
texts. Review third-party codec terms separately before distributing native binaries.
