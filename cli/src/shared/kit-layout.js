/**
 * Kit source layout. Every folder kits/<id> that holds at least one resource folder is one kit; its id and name
 * are the folder name. Resource folders are found by a recursive, content-based search (no descriptor file):
 * `skills` holds a child folder with a SKILL.md file, `rules` holds a .md file, `agents` holds a .md file whose
 * leading --- block has a name field; a README.md is never one. Rules and agents may also sit in subfolders. A
 * same-named folder that fails its check is searched further, so kits/game-dev/agents/agents is found and a
 * README.md in kits/<id>/agents does not hide the folders below it.
 */
const fs = require("fs");
const path = require("path");
const { parseFrontmatter, scalar } = require("./frontmatter-parser");

const KIT_ID = /^[a-z][a-z0-9-]*$/;
const RESOURCE_KINDS = ["skills", "rules", "agents"];
// A skill folder, rule file, agent file, or a subfolder of rules or agents. It reaches paths, locks and hook text.
const ITEM_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
// Dot-folders and dependencies are never kit content; evals hold recorded install snapshots, not resources.
const SKIPPED = new Set(["node_modules", "evals"]);
// Any folder can be added as a kit, so a search of a home folder or a drive stops with an error instead of running on.
const MAX_ENTRIES = 20000;
const searched = entry => entry.isDirectory() && !entry.name.startsWith(".") && !SKIPPED.has(entry.name);

function children(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); }
  catch (error) { throw new Error(`cannot read kit folder ${dir} (${error.message})`); }
}

function read(file) {
  try { return fs.readFileSync(file, "utf8"); }
  catch (error) { throw new Error(`cannot read kit file ${file} (${error.message})`); }
}

const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const isMarkdown = entry => entry.isFile() && entry.name.endsWith(".md");
const isReadme = name => name.toLowerCase() === "readme.md";
/** The name field of an agent file, or "" when it has none. */
function agentName(text) {
  return scalar(parseFrontmatter(text)?.fields.name, [], "agent name").trim();
}

/** Counts the entries of one kit folder as they are listed, and stops a tree over the limit. */
function entryBudget(kitDir) {
  let left = MAX_ENTRIES;
  return entries => {
    left -= entries.length;
    if (left < 0) throw new Error(`kit folder ${kitDir} is too large to search: more than ${MAX_ENTRIES} entries`);
    return entries;
  };
}

/** True when dir holds the content its kind requires. */
function holdsResources(kind, dir, list) {
  const entries = list(dir);
  if (kind === "skills") return entries.some(entry => entry.isDirectory() && isFile(path.join(dir, entry.name, "SKILL.md")));
  const content = (folder, entry) => isMarkdown(entry) && !isReadme(entry.name) &&
    (kind === "rules" || !!agentName(read(path.join(folder, entry.name))));
  if (entries.some(entry => content(dir, entry))) return true;
  // A subfolder that holds resources under a resource name is wrapped by this one; any other, whatever its name, is
  // an item of it. Content outside the wrapped ones makes this folder that kind, not a wrapper.
  const wrapped = (folder, entry) => searched(entry) && RESOURCE_KINDS.includes(entry.name) &&
    holdsResources(entry.name, path.join(folder, entry.name), list);
  const nested = folder => list(folder).some(entry => content(folder, entry) ||
    searched(entry) && !wrapped(folder, entry) && nested(path.join(folder, entry.name)));
  return entries.some(entry => searched(entry) && !wrapped(dir, entry) && nested(path.join(dir, entry.name)));
}

/** The resource folders of one kit folder: { skills?, rules?, agents? } as absolute paths. */
function detectResources(kitDir) {
  const found = {};
  const spend = entryBudget(kitDir), listed = new Map();
  // Each folder is listed once, so each entry counts once however many checks read it.
  const list = dir => {
    if (!listed.has(dir)) listed.set(dir, spend(children(dir)));
    return listed.get(dir);
  };
  const count = dir => {
    for (const entry of list(dir)) if (searched(entry)) count(path.join(dir, entry.name));
  };
  const walk = dir => {
    for (const entry of list(dir).filter(searched).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name);
      if (RESOURCE_KINDS.includes(entry.name) && holdsResources(entry.name, abs, list)) {
        if (found[entry.name])
          throw new Error(`kit folder ${kitDir} has two ${entry.name} folders: ${found[entry.name]} and ${abs}`);
        found[entry.name] = abs;
        count(abs);
      } else walk(abs);
    }
  };
  walk(kitDir);
  return found;
}

/** The kit in one folder, or null when the folder holds no resource folder. */
function readKitFolder(dir) {
  const resources = detectResources(dir);
  if (!Object.keys(resources).length) return null;
  const id = path.basename(dir);
  if (!KIT_ID.test(id)) throw new Error(`kit folder ${id}: the folder name must match ${KIT_ID.source}`);
  return { id, name: id, folder: id, resources };
}

/** Every kit under a kits root, sorted by id. */
function scanKits(kitsRoot) {
  if (!fs.existsSync(kitsRoot)) return [];
  return children(kitsRoot).filter(searched).map(entry => entry.name).sort()
    .map(name => readKitFolder(path.join(kitsRoot, name)))
    .filter(Boolean);
}

function listKits(kitsRoot) {
  return scanKits(kitsRoot).map(kit => kit.id);
}

function findKit(kitsRoot, id) {
  if (typeof id !== "string" || !KIT_ID.test(id)) throw new Error(`invalid kit id: ${id}`);
  const dir = path.join(kitsRoot, id);
  const kit = fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? readKitFolder(dir) : null;
  if (!kit) throw new Error(`no kit folder ${id} with skills, rules or agents`);
  return kit;
}

/** Public kit metadata: the name is the folder name; kits carry no description. */
function readKit(kitsRoot, id) {
  const { name } = findKit(kitsRoot, id);
  return { id, name };
}

/** The detected resource folders of the kit with this id. */
function kitResources(kitsRoot, id) {
  return findKit(kitsRoot, id).resources;
}

module.exports = {
  KIT_ID, ITEM_NAME, RESOURCE_KINDS, agentName, entryBudget, detectResources, scanKits, listKits, readKit, readKitFolder,
  kitResources,
};
