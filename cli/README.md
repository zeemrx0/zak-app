# zak CLI

Install the CLI once. Use `zak` to install, update, check, and remove agent guidance kits.

## 1. Install the CLI

Requires Node **26.11.1+**, macOS/Linux, `curl` and `tar`.

```sh
set -o pipefail
curl -fsSL https://github.com/zeemrx0/zak-app/releases/latest/download/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
zak --version
```

The installation command does not install Node or change shell profiles.
It verifies the downloaded archive, but you must trust the initial installation script.
Edited files, foreign files, and symlinked installation paths are protected.

For a published beta CLI, use `sh -s -- --channel beta` instead of `sh`.
If no beta release is available, installation stops instead of using a stable release.

## 2. Manage kits

```sh
zak kit source add ./z-agent-kit/kits/general ./z-agent-kit/kits/unity
zak kit source list
zak kit install --source general --target claude,codex
zak kit update --source general --target claude,codex
zak kit check --source unity --target claude,codex
zak kit uninstall --source unity --target claude,codex
```

`zak update` is an alias for `zak kit update`. Both commands accept the same
options and update only the kit, not the CLI. Supported targets are `claude` and
`codex`. Omit `--target` in a terminal to use the interactive picker.

A source is one local kit folder. It has no descriptor file: the folder name is the
kit id, the kit name and the source name, and must match `^[a-z][a-z0-9-]*$`. zak
searches the folder recursively for resource folders and checks their content: `skills`
holds a child folder with a `SKILL.md` file, `rules` holds a `.md` file, and `agents`
holds a `.md` file with a `name:` field in its leading `---` block. A same-named folder
that fails its check is searched further, so `agents/agents` is found and a `README.md`
in the `agents/` container does not hide the folders below it. Dot-folders,
`node_modules` and `evals` are skipped, and a folder that cannot be read is an error. A
folder without a resource folder is not a kit, and two resource folders of one kind are
an error. The installer's `files` list must ship each kit folder whole; z-agent-kit
uses `kits/*/**` less `evals`, `node_modules` and dot-folders, and zak's staging copy
honors those `!` patterns. The folder sits
directly in the `kits/` folder of its installer, whose `package.json` declares
`kitControlProtocol: 2` and `kitSelectionProtocol: 2`. A kit has no version or
description. zak packs the installer from a staging copy with npm pack, so the
installer needs no `version`, and tags each packed snapshot `local-<12 hex>` from a
sha256 of its content. `zak kit source list --json` reports `version: null`. The
repository root is not a source: `add` refuses it and lists its kit folders. A source
name can be registered only once. The source contract and
kit layout are documented in the [z-agent-kit README](../../z-agent-kit/README.md).

Use `zak kit source list [--json]`, `zak kit source add [<path>...]` and
`zak kit source relocate <name> [<path>]` and `zak kit source remove <name>` to manage registered sources. Relocation requires a kit folder with the same name and keeps installed kits. `add` accepts several
folders. It adds each valid one, reports each failure with its path and exits 1
when any folder was not added. It prompts for a folder when run in a terminal
without a path. The registry is stored as `sources.json` in zak’s state root. Remove a source only
after uninstalling its kits.

Pass `--source <name>` to `install`, `update`, `check` and `uninstall` when more
than one source is registered. With one source, zak selects it automatically.
Each source is one kit, and `install` installs it when no `--kit` is given.
Each source owns a separate `zak-lock-<source>.json` lock on each host. A source
cannot replace files owned by another source, including with `--force`.

`--kit` accepts only the source's own kit. Use `--no-kit <id>` to remove it. Item IDs use `kit/kind/name`.
`--select <ids>` selects items and their requirements. `--follow <host>` links
the selection to another host. `--no-follow` removes that link.

Append `--global` (or `-g`) for user-level guidance. Otherwise, commands apply
to the current project or a supplied project path. Do not combine `--global`
with a project path. Add `--dry-run` to preview changes.

### Inventory

```sh
zak kit inventory --target claude,codex --json
zak kit inventory --source general --target claude,codex --json
```

Inventory returns schema 2 with `scope` and a `sources` array. Each source entry
contains its catalog and host state. Use `--source <name>` to request one source.

## 3. Upgrade from earlier releases

This release does not migrate legacy installs or the previous single
source setting. Uninstall kits with zak 0.5.x (z-agent-kit 0.9.x) first. Then
register each kit folder with `zak kit source add <path>...` and install each
source again. The app and CLI use the same source registry.

## 4. Update or remove the CLI

```sh
zak self-update
zak self-update --channel beta
zak self-uninstall
```

These commands do not change or remove installed guidance.
To remove both the kit and CLI, run `zak kit uninstall` before `zak self-uninstall`.

If CLI removal is interrupted, rerun the installation command with
`sh -s -- --uninstall` instead of `sh`.
Edited or foreign files remain protected. If an installation record cannot be verified,
inspect it before retrying. Do not delete a guard while its process is running.

## 5. Desktop app (optional)

Every release also carries zAgentKit, a macOS (Apple Silicon) app that runs the `zak` CLI for you.
Install it with `brew install --cask zeemrx0/tap/zak-desktop` or download the DMG from the release page.
See [desktop/README.md](../desktop/README.md) for the manual steps, the release flow and the build instructions.
