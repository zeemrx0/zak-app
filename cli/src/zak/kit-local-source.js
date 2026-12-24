const fs = require('node:fs');
const path = require('node:path');
const { hash, files } = require('./cli-safety');
const { KIT_ID: NAME, detectResources, entryBudget } = require('../shared/kit-layout');
// A local kit source is one kit folder. The folder name is the kit id and name; the kit has no descriptor file.
// A snapshot is a copy of the files in its resource folders, at kits/<id>/<path in the kit folder>. zak runs nothing
// from it. A local snapshot has no version: its tag derives from the copied content.
const LOCAL_CHANNEL = 'local';
const localTag = id => `local-${id.slice(0, 12)}`;
const LOCAL_TAG = /^local-[a-f0-9]{12}$/;
function children(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); }
  catch (error) { throw new Error(`cannot read kit folder ${dir} (${error.message})`); }
}
// Never kit content: dot-folders, dependencies, and evals, which hold recorded install snapshots.
const NOT_CONTENT = new Set(['node_modules', 'evals']);
const searched = entry => entry.isDirectory() && !entry.name.startsWith('.') && !NOT_CONTENT.has(entry.name);
// The kit in one folder as { id, name }, or null when the folder holds no resource folder.
function detectKit(dir) {
  if (!Object.keys(detectResources(dir)).length) return null;
  const id = path.basename(dir);
  if (!NAME.test(id)) throw new Error(`kit folder name ${id} must match ${NAME.source}`);
  return { id, name: id };
}
// Kit folders directly under <root>/kits, as { folder, dir, kit } with kit null for a folder that fails detection.
function kitFolders(root) {
  const kits = path.join(root, 'kits');
  if (!fs.statSync(kits, { throwIfNoEntry: false })?.isDirectory()) return [];
  return children(kits).filter(searched).flatMap(entry => {
    const dir = path.join(root, 'kits', entry.name);
    try {
      const kit = detectKit(dir);
      return kit ? [{ folder: entry.name, dir, kit }] : [];
    } catch { return [{ folder: entry.name, dir, kit: null }]; }
  }).sort((a, b) => a.folder.localeCompare(b.folder));
}
// A folder that holds kit folders is not a source; name the kit folders instead.
function readKit(dir) {
  if (typeof dir !== 'string' || !dir) throw new Error('local kit path is required');
  const resolved = path.resolve(dir);
  let real;
  try { real = fs.realpathSync(resolved); } catch { throw new Error(`local kit folder not found: ${resolved}`); }
  if (!fs.statSync(real).isDirectory()) throw new Error(`not a kit source: ${real} is not a folder`);
  const nested = kitFolders(real);
  if (nested.length)
    throw new Error(`not a kit source: ${real} is a kit repository; pick a kit folder: ${nested.map(entry => `kits/${entry.folder}`).join(', ')}`);
  const kit = detectKit(real);
  if (!kit) throw new Error(`not a kit source: ${real} has no skills, rules or agents folder`);
  return { path: real, kit };
}
// True when a snapshot holds the kit folder kits/<id>. Snapshots of older kits that still carry a descriptor file are
// recognized the same way: their folder names are their ids.
function declaresKit(pkg, id) {
  if (typeof id !== 'string' || !NAME.test(id)) return false;
  try { return detectKit(path.join(pkg, 'kits', id))?.id === id; } catch { return false; }
}
function localSource(dir) {
  const { path: kitPath, kit } = readKit(dir);
  return { name: kit.id, transport: 'local', channel: LOCAL_CHANNEL, distribution: 'local', path: kitPath };
}
// Copies the regular files below `from`: no symbolic links, dot-folders, dependencies, evals or .DS_Store.
function copyFiles(from, to, spend) {
  for (const entry of spend(children(from))) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (searched(entry)) copyFiles(source, target, spend);
    else if (entry.isFile() && entry.name !== '.DS_Store') {
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(source, target);
    }
  }
}
// Snapshots the source's kit into `directory` (which must not exist). Returns it as the package folder, with its
// content id (the sha256 of its sorted file inventory) and the tag derived from that id.
function packLocal(source, directory) {
  const { path: kitPath, kit } = readKit(source.path);
  if (kitPath !== source.path || kit.id !== source.name)
    throw new Error('local kit identity changed; remove and add the kit source again');
  fs.mkdirSync(directory);
  // The tree can grow after detection, so the copy holds the same limit.
  const spend = entryBudget(kitPath);
  for (const folder of Object.values(detectResources(kitPath)))
    copyFiles(folder, path.join(directory, 'kits', kit.id, path.relative(kitPath, folder)), spend);
  if (!declaresKit(directory, kit.id))
    throw new Error(`the snapshot of kit ${kit.id} holds no resource; symbolic links are not copied`);
  const id = hash(Buffer.from(JSON.stringify(Object.entries(files(directory)).sort())));
  return { pkg: directory, id, tag: localTag(id) };
}
// A suggestion for the interactive prompt: the current folder when it is a kit folder, else the first kit
// folder of a kit repository found here or in ./z-agent-kit.
function defaultLocalPath(cwd = process.cwd()) {
  try { return readKit(cwd).path; } catch {}
  for (const root of [cwd, path.join(cwd, 'z-agent-kit')]) {
    let found;
    try { found = kitFolders(root); } catch { continue; }
    for (const entry of found) {
      try { return readKit(entry.dir).path; } catch {}
    }
  }
  return '';
}
module.exports = { NAME, LOCAL_CHANNEL, LOCAL_TAG, localTag, readKit, detectKit, resourceFolders: detectResources, localSource, packLocal, defaultLocalPath, declaresKit };
