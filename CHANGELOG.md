# Changelog

All notable changes to zak-app are documented here.

## [Unreleased]

- Change a registered kit source folder without removing its installed kits.

## [0.6.0] - 2026-11-30

### Breaking

- Replace the single `zak kit source <path>` setting with `zak kit source list`, `add` and `remove`. When only the old single-source setting exists, zak stops and tells you to run `zak kit source add <path>`.
- Require `--source <name>` when more than one source is registered. Use `--kit` and `--no-kit` in place of `--tier` and `--no-tier`.
- Require kit sources with `kitControlProtocol` 2. z-agent-kit 0.10.0 or later provides this protocol.
- Refuse installs made with zak 0.5.x. Uninstall them with zak 0.5.x first, then install again.
- Add the Kit Sources page and group host content by source.
- Treat each kit folder that holds `z-kit.json` as one kit source named by its `id`. `zak kit source add` refuses a repository root and lists its kit folders, refuses a name that is already registered, and accepts several folders: it adds each valid one, reports each failure with its path and exits 1 if any failed. zak runs the kit's installer with `--source-name <id>`, so each kit has its own lock and Codex markers, and `install` without `--kit` installs that kit. Requires z-agent-kit 0.10.0 or later.
- Kit sources from one installer share one packed and cached copy of it, keyed by the installer folder. A change to the installer adds one new copy that every source then reuses. Uninstalling one source keeps the copy that others use.
- The desktop folder picker allows several folders. The confirm sheet adds each folder and shows per-folder errors; folders that were added stay added. A source row in the host tree stands for its one kit, without a repeated kit row.
- Agent Models: move each agent's sources from a table column to the inspector. Show each chain model on one line with a model picker, and reorder by dragging its grip or with Alt+Up/Down.
- Make the sidebar and the Agent Models inspector resizable. Widths persist between runs.
