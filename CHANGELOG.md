# Changelog

All notable changes to zak-app are documented here.

## [0.6.0] - 2026-11-29

### Breaking

- Replace the single `zak kit source <path>` setting with `zak kit source list`, `add` and `remove`. When only the old single-source setting exists, zak stops and tells you to run `zak kit source add <path>`.
- Require `--source <name>` when more than one source is registered. Use `--kit` and `--no-kit` in place of `--tier` and `--no-tier`.
- Require kit sources with `kitControlProtocol` 2. z-agent-kit 0.10.0 or later provides this protocol.
- Refuse installs made with zak 0.5.x. Uninstall them with zak 0.5.x first, then install again.
- Add the Kit Sources page and group host content by source.
