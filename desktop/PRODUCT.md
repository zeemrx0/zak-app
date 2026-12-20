# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

The main window uses static HTML, CSS and JavaScript inside a Tauri 2 webview on macOS. A native macOS menu
bar item switches the saved agent profile while the main window is closed.

## Stack

Tauri 2 (Rust backend) with a static `ui/` folder and no frontend build step. The backend calls the installed `zak`
CLI and `z-delegate` helper. A bundled Node.js helper supports Git templates without the Unity skill.

## Users

The kit maintainer and other people who build the zak agent kit. They work on a Mac with Claude Code and Codex
installed, test local kit sources before publishing, and tune per-agent models often. They know the `zak` CLI.

## Product Purpose

One window to see and change the state of the zak agent kit on this machine:

1. Kit health and updates: installed version, items and drift for each host (`claude`, `codex`), global and per
   project, with a preview before any change.
2. Agent models: manage profiles, groups and per-agent model chains in `~/.zak/agents.json`.
3. Templates: edit Git ignore, Local exclude, LFS attributes and Merge attributes. The installed
   `z-unity-setup` helper also provides Folder layout and Fork settings.
4. Kit Sources: manage local kit folders. Each kit folder is one source; add several at once.
5. Project installs: install, check, update or remove the kit in chosen project folders.

The install view groups content as Source > Kind > Item; each source is one kit, so the source row names the kit. Each source keeps ownership separate on a host.

Success: a maintainer sees what is installed and whether it is in sync within seconds, and never changes files
without seeing the planned operations first.

## Positioning

It is a front end for the same commands the maintainer already trusts. Kit changes go through `zak` and model
changes go through `z-delegate`. Templates uses the installed Unity helper when present. Both template helpers
share the same override directory and stale-file checks.

## Operating Context

- Used next to a terminal, Claude Code, Codex and the Orca app, often while testing a local kit folder.
- Each local source has a separate lock for each host and scope. The CLI owns lock paths and schema.
- The item catalog comes from `zak kit inventory`, which reads registered local kit folders.
- Each source can coexist on a host. Keep source ownership separate so one source cannot replace another source’s files.

## Capabilities and Constraints

- Hosts: `claude` and `codex` only.
- Saves to `agents.json` go only through `z-delegate settings save` with the base hash, so its
  409 (stale) and 422 (invalid) guards apply.
- Uninstall and every non-dry-run install or update need an explicit confirmation that shows the planned operations.
- macOS GUI apps lack the shell PATH; tools are found through the login shell.
- Child servers the app starts stop when the app quits.
- Out of scope: CLI self-update or self-uninstall, auto-update, signing, release packaging, the legacy
  `~/.config/zak/agents.json` merge (dropped 2026-11-11).

## Product Principles

1. Show state before actions: the installed truth (lock file) is the default for every form.
2. Preview, then commit: every write shows its planned operations first.
3. Use the CLI and installed helpers for their respective operations. Keep Git overrides compatible with Unity.
4. Quiet by default: no alerts unless something is out of sync, missing or failed.
