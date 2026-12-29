# zAgentKit

A Tauri 2 desktop app for the zak agent kit, built as a macOS source-list utility. It calls the installed
`zak` CLI and `z-delegate` helper and includes a standalone editor for four Git templates.

## What it does

Use **This Mac** for global installs and the **Projects** list for folder-specific installs. The title
shows the scope and path. Open **Local tools** at the foot of the sidebar to inspect the tool versions,
paths and agents configuration.

- **Check a location.** The first visit checks installed hosts. Use **Check** to run it again. Claude Code
  and Codex appear side by side with the saved kit and item counts, available versions, follow relationships
  and a separate health status. Select a host to inspect its items. “Lock update” means the lock needs an
  update even though no files change. Expand the lock or source details to see errors. The sidebar dot shows
  the most urgent status for each checked location.
- **Choose items.** Expand a kit to see Rules, Skills and Agents. The tree starts from saved selections in
  `zak kit inventory`. Each branch shows the number selected and a checkbox with a mixed state for partial
  selections. New installs begin with nothing selected. Dependencies stay checked while another item requires
  them. Search by item or kit, or filter to Selected or Staged. With a filter, a branch checkbox acts only on
  matching items. Required dependencies still apply.
- **Review a draft.** Add and Remove labels mark unsaved items. The bottom bar summarizes the selected host’s
  draft. Use **Revert** to clear it or **Review N Changes…** to see the plan. An installed source must retain
  at least one item. Use **More** to uninstall. **Review Updates…** uses saved items across installed hosts.
  While a draft exists, find **Update Saved Items…** under **More** alongside host-specific updates.
- **Follow another host.** Turn on Follow to use the other host’s saved selection for shared sources. A
  read-only summary replaces the tree. The switch is unavailable if the other host is missing or already
  follows this host. Turn off Follow and review to unlink while keeping installed items. A source update also
  updates its followers. Check leaves links unchanged. After a partial unlink, review again to finish the
  remaining sources.
- **Plan sheet.** Install, update, uninstall and staged changes first run a dry run. The sheet lists the
  planned operations per host, grouped by action (removals first, in red, always expanded) and by folder (two
  path segments, for example `skills/<name>/`), with counts. Global paths are shown relative to the host root.
  Each host header also shows the item change against its lock, for example "Items: −z-foo, +z-bar", and a line for a link change. When the kit changes after the page loaded, the sheet stops with "The kit changed after this page loaded. Review the tree, then apply again." The commit
  button names the counts, for example "Update 12 files", "Remove 97 files" or "Update 23 files, remove 97".
  A plan with no file changes but a lock change reads "Update lock file". The button stays disabled when the plan
  is empty, when a command fails, or when the plan reports conflicts or issues. Only the commit button runs the
  real operation. For Uninstall, edited files that the kit keeps are listed as "Kept (edited)" and do not block.
  An uninstall that ends with kept files (exit code 2) is reported as "Finished with N files kept", not as a
  failure. If a host fails after another host ran, the button becomes "Plan Again", the sheet shows which hosts
  are done or failed, and a new dry run is required before anything else runs. After a commit the app compares
  the applied operations with the plan and warns when they differ (the release may have changed in between),
  then refreshes the lock data and checks again. The same sheet type confirms every other change in the app.
- **Projects.** "Add Project…" opens the folder picker. Projects persist between runs. "Remove from List…" under
  More forgets a project and does not uninstall anything.
- **Menu bar.** Open the zAgentKit item in the macOS menu bar and choose **Switch to** next to a profile name
  to save it as active immediately. A checkmark shows the current saved selection. Use **Refresh Profiles**
  after changing profiles outside the app. If the menu says **Profiles unavailable**, choose **Refresh
  Profiles** to retry and see any error. The editor keeps your viewed profile and any unsaved draft.
  Use **Revert** to discard that draft and reload the saved configuration. An override from `Z_AGENTS_PROFILE`
  still controls the effective profile while it is set. Closing the app window or pressing ⌘Q keeps the app
  running in the menu bar. The app appears in ⌘Tab and the Dock only while its window is open. Use the menu to
  reopen zAgentKit. Use **Open at Login** in the menu to control the macOS login item for this app.
  When macOS opens zAgentKit at login, it starts in the menu bar with no window. Manual launches open the window.
  **Quit zAgentKit** in this menu really quits the app.
- **Agent Models.** The profile switcher chooses what you edit. The title shows the saved active profile,
  any different effective profile and a pending activation. A nonempty `Z_AGENTS_PROFILE` overrides the saved
  selection in v2. Open the switcher and use a profile row’s ellipsis menu to rename, duplicate, delete,
  set active on save or replace a model across that profile. Search by agent, inherited agent or model ID.
  Filter by group, Set or Unset.
  The inspector edits the selected agent’s model chain, effort, active model, inheritance and group. Copy and
  paste chains between agents. An agent with **Inherit** set uses the inherited chain. Its own saved chain is
  kept, and you can edit it after you set Inherit to **None**. Use **Groups…** to manage shared groups, or a
  group’s menu to change the chain for all members that do not inherit, including hidden ones. Groups have no
  effect on resolution.
  Pick **Auto Sonnet**, **Auto Opus**, **Auto Haiku**, or **Auto Fable** to follow the corresponding
  Claude Code `ANTHROPIC_DEFAULT_<FAMILY>_MODEL` pin. Choose **Auto Astra**, **Auto Sol**, **Auto Terra**,
  or **Auto Luna** to stay on one GPT tier. A GPT tier uses its own pin, a matching Codex user `model`,
  or the first available model of that tier in the local catalog, in that order.
  The picker and agent list show the resolved model ID and whether it is pinned. Use **Replace Model**
  in the profile menu to switch a versioned entry to Auto across that profile.
  Open **Model Pins…** to view current models and edit several pins in one table. Enter model IDs
  or clear fields to follow host or catalog defaults, then select **Save Changes**. Pins apply across all profiles.
  The table shows the host settings files and marks rows controlled by a Claude shell environment override.
  **Review N Changes…** opens a before-and-after comparison across profiles, including changes to profiles
  and groups. Only Save writes these changes. Update the delegation kit to use the v2 editor.

  Saving a v1 configuration migrates it to v2 and creates a private exact-byte backup beside it.
  Keep the new kit while the file is v2. To downgrade, restore the v1 backup, or export one
  profile's aliases under `models.aliases` with `configVersion: 1`. Validate that export with the
  old kit before using it.
- **Keyboard controls.** Use ⌘F for search and ⌘S to review a draft. The review shortcut never confirms
  a write. Use the arrow keys to move between sidebar pages, host summaries, segmented filters or agents.
  Enter or Down in model search selects the first result. Option-Up and Option-Down reorder a focused model grip.
- **Resizable panes.** Drag the inner edge of the sidebar or the Agent Models inspector, or focus it and use the arrow keys. Widths persist between runs.
- **Templates.** Edit Git ignore, Local exclude, LFS attributes and Merge attributes without installing a kit.
  The optional `z-unity-setup` helper adds Folder layout and Fork settings. Select a template, edit the text
  and use **Review Changes…** to inspect the destination and line diff before saving. The sheet shows validation
  errors and offers to reload if the file changed on disk. **Edited** marks a saved override. Save or revert any
  draft before using **Reset to Default…** to review and delete the override. Switching templates asks before
  discarding a draft. Both helpers use `~/.zak/templates/z-unity-setup/` or `$Z_TEMPLATES_DIR/z-unity-setup/`.
  Edits affect future setup runs and leave existing projects unchanged.
- **Kit Sources.** Manage the shared folder registry. Add several kit folders at once, change the path
  of a moved folder, or remove a source after uninstalling its kits.

## Install

Apple Silicon Macs only. The app is ad-hoc signed and not notarized.

### Homebrew

```sh
brew install --cask zeemrx0/tap/zak-desktop
```

Homebrew installs the app into Applications and clears the download quarantine flag, so macOS shows no
"unidentified developer" prompt. The cask tracks stable releases only. The app has no auto-updater, so run
`brew upgrade --cask zak-desktop` to update.

### Manual download

1. Download `zak-desktop-<version>-arm64.dmg` (or the `.zip`) from the
   [releases page](https://github.com/zeemrx0/zak-app/releases).
2. Drag zAgentKit into Applications. Do not run it from the mounted DMG.
3. Open it. macOS blocks the first launch because the app is not notarized.
4. On macOS 15 and later, open System Settings > Privacy & Security and choose Open Anyway.
   On macOS 14 and earlier, right-click the app and choose Open.

The app needs macOS 13 or newer.

## Installing the zak CLI from the app

If the app cannot find `zak`, the sidebar status reads "zak not installed". The Install pages then show
"The zak CLI is not installed" with an "Install zak CLI…" button. The same button is in the tool-status popover.

The sheet lets you choose the Stable or Beta channel. When you confirm, the app:

1. reads the release metadata of `zeemrx0/zak-app` (stable: the latest release, beta: the newest beta prerelease),
2. downloads `install.sh` from that release,
3. checks its SHA-256 against the release asset digest and refuses to run it on a mismatch,
4. runs it, which installs `zak` to `~/.local/bin/zak`.

The installer needs `curl`, `tar` and Node 26.11.1 or newer. The app never installs Node. If Node is missing or
too old, the button is disabled and the page says so. After a successful install the app shows the installed
version and refreshes its tool status and installs without a restart. If the install fails, the sheet shows the
exit code and the installer output, and you can retry.

To test the install against the real network, run
`ZAK_DESKTOP_NET_TESTS=1 cargo test --test cli_install_net` in `desktop/src-tauri`. It installs into a
temporary HOME.

## Prerequisites

- Rust 1.77 or newer (`rustup`), and the Xcode command line tools on macOS.
- `zak` installed (for example `~/.local/bin/zak`) and Node.js on the login-shell PATH.
- For Agent Models: the updated delegation kit installed with the `z-delegate` skill, so `z-delegate.cjs` exists in
  `~/.claude/skills/z-delegate/scripts/`, `~/.agents/skills/z-delegate/scripts/`, or `${CODEX_HOME:-~/.codex}/skills/z-delegate/scripts/`. Legacy `z-delegation` skill paths are also supported.
- For Folder layout and Fork settings, install `z-unity-setup` for Claude Code or Codex on This Mac.
  The app looks for `skills/z-unity-setup/scripts/templates.cjs` under `${CLAUDE_CONFIG_DIR:-~/.claude}`
  and then the effective Codex home. All templates require Node.js.

The app reads `PATH` from the login shell to find `zak` and `node`, with `~/.local/bin` as a fallback. It passes
`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `Z_AGENTS_CONFIG`, `Z_AGENTS_PROFILE` and `Z_TEMPLATES_DIR` to child processes,
preferring values from the app's environment over the login shell. It also uses these paths to locate locks
and helpers. The `z-delegate settings` commands use your home directory as their working directory.

If your Codex account switcher symlinks kit files and locks into a shared Codex home, point zAgentKit at the
shared directory. Use its absolute path and restart the app.

```sh
defaults write dev.supercent.zak-desktop CodexKitHome -string "$HOME/.codex"
```

This preference supplies `CODEX_HOME` to the desktop app and its child processes. To restore the app's
environment-based selection, run `defaults delete dev.supercent.zak-desktop CodexKitHome` and restart.

## Build and run

The frontend is static files in `ui/` with no build step, so plain cargo is enough:

```sh
cd desktop/src-tauri
cargo run                       # debug build and launch
cargo build --release           # binary in target/release/zak-desktop
```

`cargo tauri dev` also works when `tauri-cli` is installed, but is not required. `cargo build --release` does not
create a `.app` bundle or an installer. To build the bundle and DMG locally, install the CLI once
(`cargo install tauri-cli --version "^2" --locked`) and run:

```sh
cd desktop/src-tauri
cargo tauri build --bundles app,dmg   # output in target/release/bundle/{macos,dmg}
```

The bundle is ad-hoc signed (`signingIdentity: "-"`). The app version comes from `tauri.conf.json`
(`0.1.0`). Release builds override it with the CLI version from `cli/package.json` through `--config`.

## Test

```sh
cd desktop/src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
for f in ../ui/*.js; do node --check "$f" || echo "FAIL $f"; done   # syntax check of the frontend scripts
node --test ../tests/*.test.cjs   # install and model editor logic
```

The integration test runs the real `z-delegate settings` commands against a temporary config (through `Z_AGENTS_CONFIG`)
and checks that a save returns 200, a stale hash returns 409 and an invalid result returns 422. It skips itself
when `node` or `z-delegate.cjs` is missing. It never touches your real config.

`cargo test --test templates` runs the bundled Node.js helper from Tauri's build output. It checks the
four defaults, save and reset operations, conflict handling and unsafe paths in temporary directories.

## Kit Sources

The Kit Sources page lists each registered kit folder with its kit, source, version and folder. A kit folder holds skills, rules or agents folders, and its folder name names the kit and the source. Local kits without a version show “Local”. A repository root is refused with a list of its kit folders. The folder picker allows several folders at once. The confirm sheet lists them, adds each in turn and shows the error beside each folder that was not added; the folders that were added stay added. Use Change Folder to select a matching kit folder while keeping installed kits. Remove a source after uninstalling its kits. The host editor groups installed content by Source > Kind > Item, with the source row standing for its one kit. When only one source is registered, source rows are hidden. Operations run for each host and source pair. A legacy-install banner blocks changes to the selection until the old install is removed with zak 0.5.x.

## What the app runs

| Command | Used for |
| --- | --- |
| `zak kit <check\|install\|update\|uninstall> --target <t> [--source <name>] [--kit <ids>] [--no-kit <ids>] [--select <ids>] [--follow <host> \| --no-follow] [--dry-run] --json` | Install pages and plan sheet. stdin is closed, so it never waits for a prompt. |
| `zak kit inventory [--source <name>] --target claude,codex --json` | Item catalog and per-host state for the tree. Read-only. |
| `zak kit source list [--json]`, `add [<path>...]`, `relocate <name> [<path>]` and `remove <name>` | Manage registered local kit sources. |
| `zak --version`, `node --version` | Tool status. |
| `node z-delegate.cjs settings state`, `settings preview` and `settings save` (JSON on stdin, one JSON object on stdout) | Agent Models. One process per request; nothing keeps running. |
| `node templates.cjs list`, `get`, `save` and `reset` (JSON on stdin, one JSON object on stdout) | Templates. The installed Unity helper supplies all defaults and validation when present. Otherwise the app uses the bundled Git helper. |

The four files in [src-tauri/git-templates/](src-tauri/git-templates/) are byte-for-byte copies of the
Git assets in `z-agent-kit/kits/unity/agents/skills/z-unity-setup/assets/` at `e55ced61`. The kit has since
removed that folder, so compare through the kit's Git history at that commit. When refreshing them, compare
the bundled helper's ownership markers and merge rules with the skill's `git-files.cjs` and
`merge-setup.cjs`. The desktop build requires no kit checkout.

For This Mac, the app reads `zak-lock-<source>.json` from `${CLAUDE_CONFIG_DIR:-~/.claude}` and the effective Codex home
described under [Prerequisites](#prerequisites). Project locks live in `<project>/.claude` and `<project>/.codex`.
Only `zak kit ...` changes the lock and kit files.

The guard variables `Z_DELEGATE_DEPTH`, `CLAUDECODE` and `CODEX_THREAD_ID` are removed from child processes,
because `z-delegate settings` refuses to run when they are set. Set `Z_AGENTS_CONFIG` in your login-shell profile (or the
app's environment) to change the active config path. It is shared with the kit.

The project list is stored in the app data directory as `projects.json`, written through a temp file and a rename.
If that file cannot be read, the sidebar shows the error under Installs and This Mac keeps working.

## Security notes

- Only the `main` window gets IPC, and only to this app's commands and the core defaults
  (`src-tauri/capabilities/default.json`).
- The main window has a strict CSP: local scripts, styles and fonts only, no CDN, no remote fonts, no inline code.
- `agents.json` is never written from Rust or JavaScript. Saves go through the helper's validator, so its stale-file and validation guards apply.
- Dynamic text (agent names, paths, CLI output) is always rendered with `textContent`.
- No settings process outlives a request, so quitting the app leaves nothing running.

## Release

The desktop app ships inside every zak-app release (the CLI and the app share one tag and version). There is no separate tag.

1. Bump `version` in `cli/package.json` and `cli/package-lock.json` and push a tag `v<version>` (for example `v0.3.1` or `v0.3.1-beta.1`).
2. `.github/workflows/release.yml` runs these jobs:
   - `release` tests the CLI (in `cli/`), builds it and uploads the CLI assets to a **draft** release.
   - `desktop` (macOS 15, after `release`) runs `cargo test` and `cargo clippy`, builds with
     `cargo tauri build --bundles app,dmg --config '{"version":"<version>"}'`, ad-hoc signs, zips with
     `ditto -c -k --keepParent`, runs `desktop/scripts/ci/verify-desktop-bundle.sh` (arm64, version, `codesign --verify`) and
     uploads `zak-desktop-<version>-arm64.dmg` and `.zip` to the draft. It reads both files back and compares them.
   - `publish` (after both) turns the draft into the public release. Stable tags become "latest". Tags with
     `-beta.` are prereleases.
   - `homebrew` (stable tags only, after `publish`) renders `desktop/packaging/homebrew/zak-desktop.rb` and pushes
     `Casks/zak-desktop.rb` to `ZeeMRx0/homebrew-tap` with `desktop/scripts/ci/bump-homebrew-cask.sh`.
3. Beta versions such as `0.3.1-beta.1` build and sign normally. The bundle version is the full beta string.
   Beta releases never touch the tap.

One release holds both parts, so the release stays a draft until both succeed. A failed desktop build therefore keeps
the CLI release in draft too. Fix the cause and rerun the failed jobs. `zak self-update` ignores the extra assets.

The tap update needs the `HOMEBREW_TAP_TOKEN` repository secret in `zeemrx0/zak-app`: a fine-grained token with
Contents read and write access to `ZeeMRx0/homebrew-tap`. Without it the `homebrew` job fails after the release is
already public. Rerun that job after you add the secret.

`.github/workflows/desktop-ci.yml` runs the tests, clippy and the frontend syntax check on pull requests and pushes
that touch `desktop/`.

To test the tap update without pushing, set `HOMEBREW_TAP_REMOTE` to a local bare repository and run
`bash desktop/scripts/ci/bump-homebrew-cask.sh <version> <zip>`.

## Layout

```
zak-app/
  cli/           the zak CLI (Node package "zak-cli": src/, tests/, scripts/)
  desktop/
    src-tauri/   Rust backend
    ui/          index.html, style.css, lib.js (helpers, sheet, menu), installs.js, models.js, sources.js, templates.js, app.js (shell)
    scripts/ci/  release-time desktop checks and the Homebrew cask bump
    packaging/   Homebrew cask template
```

`desktop/` is outside the npm `files` allowlist of `cli/package.json`, so it is not part of the published `zak` package.
