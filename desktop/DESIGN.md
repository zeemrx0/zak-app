---
name: zak desktop
description: A macOS source-list utility for the zak agent kit, where installed state leads and every write passes through a plan sheet.
colors:
  accent: "#1461cc"
  accent-text: "#1154b2"
  on-accent: "#ffffff"
  ring: "rgba(31, 103, 216, .52)"
  row-selected: "rgba(28, 102, 215, .1)"
  green: "#16734a"
  amber: "#895600"
  red: "#b52d26"
  red-fill: "#c22e28"
  red-wash: "rgba(196, 39, 28, 0.08)"
  window: "#f6f8fb"
  sidebar: "#eaf0f7"
  group: "#ffffff"
  group-head: "#f6f8fb"
  sheet: "#f8fafd"
  text: "#172336"
  text-secondary: "#516177"
  hairline: "rgba(24, 43, 71, .12)"
  hairline-strong: "rgba(24, 43, 71, .24)"
  control: "#ffffff"
  control-hover: "#eef3fa"
  seg-track: "rgba(24, 43, 71, .08)"
  seg-on: "#ffffff"
  hover: "rgba(24, 43, 71, .06)"
  accent-dark: "#1766cf"
  accent-text-dark: "#8dc1ff"
  ring-dark: "rgba(90, 174, 255, 0.55)"
  row-selected-dark: "rgba(69, 143, 245, .18)"
  green-dark: "#6bddaa"
  amber-dark: "#f2bd61"
  red-dark: "#ff938a"
  red-wash-dark: "rgba(255, 122, 112, 0.1)"
  window-dark: "#15191f"
  sidebar-dark: "#1c2129"
  group-dark: "#20262e"
  group-head-dark: "#272e38"
  sheet-dark: "#272e38"
  text-dark: "#f3f6fb"
  text-secondary-dark: "#b1becf"
  hairline-dark: "rgba(255, 255, 255, 0.11)"
  hairline-strong-dark: "rgba(255, 255, 255, 0.2)"
  control-dark: "#303945"
  control-hover-dark: "#404b5a"
  seg-track-dark: "rgba(255, 255, 255, 0.09)"
  seg-on-dark: "#445064"
  hover-dark: "rgba(255, 255, 255, 0.07)"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", sans-serif"
    fontSize: "18px"
    fontWeight: 650
    lineHeight: "24px"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  body-small:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", sans-serif"
    fontSize: "11.5px"
    fontWeight: 500
    lineHeight: 1.4
  nav-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", sans-serif"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: 1.4
  mono:
    fontFamily: "ui-monospace, \"SF Mono\", Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  inner: "5px"
  control: "6px"
  seg-track: "7px"
  group: "10px"
  sheet: "12px"
spacing:
  xxs: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "8px"
    padding: "0 10px"
    height: "34px"
  nav-item-hover:
    backgroundColor: "{colors.hover}"
  nav-item-current:
    backgroundColor: "{colors.row-selected}"
    textColor: "{colors.accent-text}"
  button:
    backgroundColor: "{colors.control}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 11px"
    height: "30px"
  button-hover:
    backgroundColor: "{colors.control-hover}"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.control}"
    padding: "0 11px"
    height: "30px"
  button-primary-danger:
    backgroundColor: "{colors.red-fill}"
    textColor: "{colors.on-accent}"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.inner}"
    size: "28px"
  field:
    backgroundColor: "{colors.control}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 8px"
    height: "30px"
  segmented-track:
    backgroundColor: "{colors.seg-track}"
    rounded: "{rounded.seg-track}"
    padding: "2px"
  segmented-option-on:
    backgroundColor: "{colors.seg-on}"
    textColor: "{colors.text}"
    rounded: "{rounded.inner}"
    padding: "0 10px"
    height: "26px"
  inset-group:
    backgroundColor: "{colors.group}"
    rounded: "{rounded.group}"
  table-header:
    backgroundColor: "{colors.group-head}"
    textColor: "{colors.text-secondary}"
    typography: "{typography.label}"
    padding: "0 12px"
    height: "31px"
  table-row:
    typography: "{typography.body}"
    padding: "0 12px"
    height: "36px"
  table-row-selected:
    backgroundColor: "{colors.row-selected}"
  menu:
    backgroundColor: "{colors.sheet}"
    rounded: "8px"
    padding: "4px"
    width: "190px"
  menu-item-highlight:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.inner}"
    height: "29px"
  banner:
    backgroundColor: "{colors.group-head}"
    textColor: "{colors.text}"
    rounded: "8px"
    padding: "8px 12px"
  banner-error:
    backgroundColor: "{colors.red-wash}"
  sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.text}"
    rounded: "{rounded.sheet}"
    width: "680px"
  inspector:
    backgroundColor: "{colors.group}"
    padding: "18px 16px"
    width: "300px"
---

# zAgentKit desktop design system

The desktop app is a macOS utility for inspecting local installations and editing agent settings.
The first screen answers three questions. Where will the change apply? What is already installed?
Which items will change if I confirm? Keep the saved state visible while the user edits a draft.

## Window and navigation

- Use the existing application icon and wordmark in the sidebar. The first 48px are a drag region
  for the overlay title bar and the native traffic lights. Preserve the drag region in unused toolbar space.
- The sidebar starts at 220px. Keep **This Mac**, **Projects** and **Configuration** visually separate.
  The active destination uses a blue wash, a stronger label and a tinted icon. Show status independently.
  Pin tool availability and versions at the bottom. The popover provides selectable paths and recovery actions.
- Use a 64px toolbar with a page title, a contextual subtitle and actions. A scope label distinguishes
  global from project installs. The path remains selectable and has a full title when truncated.
- Preserve a practical main pane at the 860 × 560 minimum. The sidebar and model inspector remember
  their preferred widths. The model editor reserves at least 396px for the list. When space is tight,
  move search above filters and keep the inspector available. Inheritance remains editable in the inspector.
- Mount each page in its own element. A delayed response belongs to its originating page. Only update
  connected views and keep the user's current sheet open if another review finishes preparing.

## Visual hierarchy

The source of truth for the light and dark palettes is [ui/style.css](ui/style.css). Follow the macOS
color scheme, use local system fonts and keep the application functional offline.

- **Structure.** Use a tinted sidebar, neutral workspace and higher-contrast group surfaces. Separate
  regions with hairlines. Reserve shadows for floating menus, popovers and sheets. Use a 4px spacing
  rhythm, with 8px between controls and 12–16px between related regions. The page gutters grow with
  the window up to 28px.
- **Typography.** Page titles use 18px semibold system type. Host names and the inspector title use
  15px, section titles 14px and body text 13px. Use 11.5–12px secondary text for counts and metadata.
  Paths, model IDs and file lists use system monospace. Counts and versions use tabular numerals.
- **Controls.** Buttons and fields are 30px high, with 6px corners. Icon buttons generally use a 28px
  square. Navigation rows are 34px high. Group surfaces have 10px corners. Place related controls close
  to the content they operate on.
- **Color.** A single blue accent marks selection, focus, staged edits and the main action. Use at most
  one filled primary action per screen. Use green for healthy state, amber for changes or a warning and
  red for failures or removal. Pair color with text or a semantic label. Show removal explicitly in plans.
- **Content.** Use the local 16 × 16 stroked SVG symbols from [ui/lib.js](ui/lib.js). Keep system chrome
  unselectable and let users copy paths, IDs, diagnostics and CLI output. Use native controls and insert
  dynamic text through text nodes.

## Installation workflow

[ui/installs.js](ui/installs.js) declares only the current CLI and Rust targets, Claude Code and Codex.
The selector in [ui/install-tree-view.js](ui/install-tree-view.js) takes an ordered list of hosts. It has one
Tab stop and follows the visible grid with arrow keys, Home and End. More than two hosts use compact rows.
The grid scrolls after two rows to preserve editor space at the minimum size. Long names truncate visually
and remain available in tooltips. Derive relationships from the actual lock IDs. Only show the Follow
switch when the host explicitly supports the corresponding peer.

Keep installed
kit counts, versions, follow relationships and check results separate from the number of staged changes.
A failed check stays visible when the user stages an edit. Combine repeated errors into one explanation
with expandable diagnostics that retain the source names and original messages.

The editor has three parts.

1. The heading names the selected host. Search, item filters and expand or collapse controls remain visible.
2. The body scrolls independently. Open the first branch level initially. Use 38px source rows and 34px
   child rows. A 24px step aligns each nested disclosure with the parent branch guide. Branch checkboxes
   use the native mixed state. Filtered branch changes apply to matching descendants. Show required items
   as locked and name the items that require them. The Follow switch replaces the editable tree with a
   read-only summary while linked.
3. The footer describes the selected host’s draft and offers Revert and Review. It remains outside the
   scrolling tree. Emptying an installed source explains the uninstall route and disables review. Place
   saved-item updates under More when drafts exist. A partial operation preserves failed work and other
   locations’ drafts.

[ui/install-tree.js](ui/install-tree.js) owns selection, filtering and per-source follow decisions.
[ui/install-tree-view.js](ui/install-tree-view.js) renders the tree and restores focus on rebuilt rows.

## Agent Models

[ui/models.js](ui/models.js) keeps the profile switcher and review controls in the toolbar. A checkmark
marks the saved active profile. Highlight the profile being viewed and label any pending activation
**After save**. The title distinguishes the saved profile from an effective override. The ellipsis on each profile row is the single
entry point for actions on that profile. Right Arrow opens those actions from the focused profile name.
Closing a profile action sheet returns focus to the switcher.
New profiles start from a chosen copy.

- Place search, group selection and All, Set and Unset filters directly above the list. Report the number
  of matching agents after all filters. Empty results offer **Clear Filters**. Keep group actions visible.
- Use a sticky table header and a selected-row wash with a leading accent. The list and inspector scroll
  independently. Model IDs wrap when necessary. Put effort beside each model and show explicit active pins.
- Start the inspector with the selected agent’s name and source. Identify an agent outside the current
  filter. Group Copy and Paste with the chain and give each model its own numbered row, grip, effort
  selector and remove button. Follow with active model, inheritance, group and Clear Settings.
- While **Inherit** is set, replace the chain editor with a note that names the inherited chain and its source
  agent. Say when the agent’s own saved chain is kept but unused. Disable Copy and Paste chain. A group chain
  skips inheriting members, and its sheet names them.
- The model picker groups provider results, keeps the selected model visible and accepts custom IDs
  when adding a model. **Inherit** uses the same searchable picker, grouped by the draft’s agent groups.
  Search by agent or group name. Exclude the agent being edited and use **None** to clear inheritance.
  Keep picker and menu bounds inside the window.
- Keep unsaved profile, group and alias operations in the draft. The helper validates and previews them.
  Bulk previews identify the affected profile and agents. Review shows before-and-after values, with a
  separate line for an edit to an unused saved chain, and the
  net count of changes. Preserve the draft if validation fails or the file changes on disk.

## Kit Sources and Templates

The source registry in [ui/sources.js](ui/sources.js) shows registered folders, kit names, source names
and versions. Use “Local” for an unversioned folder. A shared parent path belongs below the table. Preserve
the trailing path in narrow cells and show the full path in the title. Keep the folder repair action with
its error and preserve the outcome of each folder in a multi-folder import.

[ui/templates.js](ui/templates.js) pairs a template list with a monospace editor. Distinguish the saved
override from unsaved text. The editor shows the selected name, format, destination path, line count and
draft status. Saving and resetting show a line diff. Require the user to save or revert a draft before
resetting a saved override. Confirm before discarding edits on a template switch.

## Confirmation, recovery and accessibility

Use the shared dialog in [ui/lib.js](ui/lib.js) for confirmations. The sheet opens below the toolbar,
up to 680px wide. Its title and destination stay above the scrolling body, and its actions stay below.
Label a button that opens a sheet or picker with an ellipsis. Name the final operation and count when
available. Keep destructive confirmations red. Present dry-run failures and conflicts before enabling any
write. After partial success, show outcomes and require a fresh plan before retrying.

Support ⌘F for search and ⌘S for review. Neither shortcut confirms changes. Use arrow keys for the sidebar,
host selector, segmented controls, model list and menus. Support Option-Up and Option-Down on model grips.
Pane dividers respond to Left and Right. Keep keyboard focus visible and restore it to an appropriate
control when a sheet closes. Disable motion for sheets, spinners, disclosures, switches and progress
indicators when macOS requests reduced motion.
