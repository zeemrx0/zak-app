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
holds a `.md` file with a `name:` field in its leading `---` block. A `README.md` in
`rules` or `agents` is not content. A same-named folder
that fails its check is searched further, so `agents/agents` is found and a `README.md`
in the `agents/` container does not hide the folders below it. A folder with content of
its own outside such subfolders is that kind, not a container. Dot-folders,
`node_modules` and `evals` are skipped, and a folder that cannot be read is an error. A
folder without a resource folder is not a kit, and two resource folders of one kind are
an error. A search of more than 20,000 directory entries is also an error. zak
ships its own kit engine, so a kit folder holds content only and needs no
`package.json` or script. A kit has no version or description. zak snapshots the
regular files of the resource folders (no symbolic links, dot-folders,
`node_modules`, `evals` or `.DS_Store`) and tags each snapshot `local-<12 hex>`
from a sha256 of that content. `zak kit source list --json` reports
`version: null`. A folder whose `kits/` folder holds kit folders is not a source:
`add` refuses it and lists them. A source name can be registered only once.
Installs made by an earlier zak keep working without a reinstall. The kit layout
is documented in the [z-agent-kit README](../../z-agent-kit/README.md).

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

### Item names and content

An item is a skill folder, a rule file, an agent file, or a subfolder of `rules` or
`agents`. Item names match `[A-Za-z0-9_][A-Za-z0-9._-]*`, and so does every `.md`
path under a `rules` subfolder. No prefix is needed. Two names that differ only by
letter case are refused. These files are not installed: files in `skills` that are
outside a skill folder, non-Markdown files directly in `rules` or `agents`, dot files
under `rules` or `agents`, and agent files without a `name:`.

A rule's frontmatter decides how it loads:

| Frontmatter | Claude | Codex hook text |
|---|---|---|
| None, or without `alwaysApply`, `globs` or `paths` | Always on | Always apply |
| `alwaysApply: true` | Always on | Always apply |
| `globs` list or string | Scoped by `paths` | Apply before the described task |
| `paths` | Kept as written | Apply before the task, names the paths |
| `alwaysApply` not `true`, no `globs` or `paths` | Always on | Apply before the described task |

Lists can be written as `- item` lines or as `[a, "b"]`. Lists in brackets, quoted text
and plain text can go on over several lines. `globs` can also be one string, which is
read as a comma-separated list. A comma inside braces, as in `**/*.{ts,tsx}`, does not
split it. YAML comments are ignored: a `#` after a space, outside quotes. A byte order
mark or blank lines before the frontmatter are ignored too, and left out of the file that
Claude gets. A rule with a frontmatter line that cannot be read
is always on. A rule without a description uses its first
heading, else its file name. A `skill://x` or `rule://x`
link that the kit does not hold becomes `x (only available when its kit is installed)`.
The Codex hook holds one description and pointer per rule, and accepts about 9,000
bytes across all sources of one scope.
Over that size the install is refused: select fewer rules with `--select`.

zak keeps a private record of the paths it installed, beside the lock. It updates and
removes a file only when both list it, so a replaced lock cannot claim your files. A
file of yours at a path that a kit or a lock wants is a conflict. `update` and
`uninstall` override your edits to files the source owns, but take any other file only
when you type `--force`.

The record lists the paths of the last completed run. Before a run writes, it also
records the content of each new file. If the run stops, a retry finishes it and an
uninstall removes those files, unless you changed them. A kit whose record would pass
16 MiB is refused before any file changes.

An update that is refused, or that fails before it writes a file, leaves the earlier
record in place. Correct the kit, or move the file that is in the way, then run `update`
again.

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
