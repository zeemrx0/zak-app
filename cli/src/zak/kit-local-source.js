const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { releaseRepository } = require('../release/release-metadata');
const { hash, files } = require('./cli-safety');
const { unpack } = require('../release/archive-package');
const NAME = /^[a-z][a-z0-9-]*$/;
// A local kit source is one kit folder. The folder name is the kit id and name; the kit has no descriptor file.
// The folder sits in the kits/ folder of its installer: the nearest ancestor whose package.json declares
// kitControlProtocol 2 and that has scripts/ship-kit.cjs. zak packs that installer with npm pack, like a release,
// and runs it with --source-name <id>. A local snapshot has no version: its tag derives from the packed content.
const LOCAL_CHANNEL = 'local';
const localTag = id => `local-${id.slice(0, 12)}`;
const LOCAL_TAG = /^local-[a-f0-9]{12}$/;
// Lenient listing for installer discovery and staging: a missing or unreadable folder lists nothing.
function entries(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}
// Kit detection. The kit repository (src/shared/kit-layout.js) applies the same rule; keep the two in step.
// A folder that detection cannot read is an error, never an empty folder.
function children(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); }
  catch (error) { throw new Error(`cannot read kit folder ${dir} (${error.message})`); }
}
function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { throw new Error(`cannot read kit file ${file} (${error.message})`); }
}
const isFile = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const isMarkdown = entry => entry.isFile() && entry.name.endsWith('.md');
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
// An agent file: a .md file whose leading --- block has a non-empty name field.
const isAgentFile = file => /^name[ \t]*:[ \t]*\S/m.test(read(file).match(FRONTMATTER)?.[1] ?? '');
// A directory is a resource folder by its name and its contents: `skills` holds a child folder with a SKILL.md file,
// `rules` holds a .md file, `agents` holds an agent file. A same-named folder that fails its check is walked into.
const RESOURCE_KINDS = {
  skills: dir => children(dir).some(entry => entry.isDirectory() && isFile(path.join(dir, entry.name, 'SKILL.md'))),
  rules: dir => children(dir).some(isMarkdown),
  agents: dir => children(dir).some(entry => isMarkdown(entry) && isAgentFile(path.join(dir, entry.name))),
};
// Never kit content: dot-folders, dependencies, and evals, which hold recorded install snapshots.
const NOT_CONTENT = new Set(['node_modules', 'evals']);
const searched = entry => entry.isDirectory() && !entry.name.startsWith('.') && !NOT_CONTENT.has(entry.name);
// The resource folders below `root`, as { kind: path }. Skipped folders are never searched, and a resource folder
// is not walked into. Two resource folders of one kind are an error that names both.
function resourceFolders(root) {
  const found = {};
  (function walk(dir) {
    for (const entry of children(dir).filter(searched).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const check = Object.hasOwn(RESOURCE_KINDS, entry.name) ? RESOURCE_KINDS[entry.name] : null;
      if (check && check(full)) {
        if (found[entry.name]) throw new Error(`kit folder ${root} has two ${entry.name} folders: ${found[entry.name]} and ${full}`);
        found[entry.name] = full;
      } else walk(full);
    }
  })(root);
  return found;
}
// The kit in one folder as { id, name }, or null when the folder holds no resource folder.
function detectKit(dir) {
  if (!Object.keys(resourceFolders(dir)).length) return null;
  const id = path.basename(dir);
  if (!NAME.test(id)) throw new Error(`kit folder name ${id} must match ${NAME.source}`);
  return { id, name: id };
}
// Kit folders directly under <root>/kits, as { folder, dir, kit } with kit null for a folder that fails detection.
function kitFolders(root) {
  const kits = path.join(root, 'kits');
  if (!fs.existsSync(kits)) return [];
  return children(kits).filter(searched).flatMap(entry => {
    const dir = path.join(root, 'kits', entry.name);
    try {
      const kit = detectKit(dir);
      return kit ? [{ folder: entry.name, dir, kit }] : [];
    } catch { return [{ folder: entry.name, dir, kit: null }]; }
  }).sort((a, b) => a.folder.localeCompare(b.folder));
}
function readPackage(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; }
}
const isInstaller = dir => fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'scripts/ship-kit.cjs'));
function installerOf(kitDir) {
  for (let dir = path.dirname(kitDir); ; dir = path.dirname(dir)) {
    if (isInstaller(dir)) {
      const metadata = readPackage(dir);
      if (!metadata) throw new Error(`invalid installer package.json in ${dir}`);
      if (metadata.kitControlProtocol !== 2)
        throw new Error(`kit installer ${dir} uses control protocol ${metadata.kitControlProtocol ?? 'none'}; zak requires 2. Update the kit folder`);
      if (path.dirname(kitDir) !== path.join(dir, 'kits'))
        throw new Error(`kit folder ${kitDir} must sit directly in ${path.join(dir, 'kits')}`);
      return { root: dir, metadata };
    }
    if (dir === path.dirname(dir)) throw new Error(`kit folder ${kitDir} has no installer: no parent folder holds package.json and scripts/ship-kit.cjs`);
  }
}
const NO_RESOURCES = 'no skills, rules or agents folder';
// The root of a kit repository is not a source; name the kit folders it holds instead.
function notASource(real) {
  const found = isInstaller(real) ? kitFolders(real) : [];
  if (!found.length) return new Error(`not a kit source: ${real} has ${NO_RESOURCES}`);
  return new Error(`not a kit source: ${real} is a kit repository; pick a kit folder: ${found.map(entry => `kits/${entry.folder}`).join(', ')}`);
}
// The installer is found before the folder is walked, so detection only reads a folder inside <installer>/kits.
function readKit(dir) {
  if (typeof dir !== 'string' || !dir) throw new Error('local kit path is required');
  const resolved = path.resolve(dir);
  let real;
  try { real = fs.realpathSync(resolved); } catch { throw new Error(`local kit folder not found: ${resolved}`); }
  if (!fs.statSync(real).isDirectory()) throw new Error(`not a kit source: ${real} is not a folder`);
  if (isInstaller(real)) throw notASource(real);
  const { root, metadata } = installerOf(real);
  const kit = detectKit(real);
  if (!kit) throw notASource(real);
  return { path: real, root, metadata, kit };
}
// True when an unpacked installer holds the kit folder kits/<id>. Archives packed from older kits that still carry a
// descriptor file are recognized the same way: their folder names are their ids.
function declaresKit(pkg, id) {
  if (typeof id !== 'string' || !NAME.test(id)) return false;
  try { return detectKit(path.join(pkg, 'kits', id))?.id === id; } catch { return false; }
}
function localSource(dir) {
  const { path: kitPath, metadata, kit } = readKit(dir);
  return { name: kit.id, repository: releaseRepository(metadata), transport: 'local', channel: LOCAL_CHANNEL, distribution: 'local', path: kitPath };
}
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const detail = String(result.stderr || result.stdout || result.error?.message || '').trim().split('\n').pop();
    throw new Error(`local kit build failed (${path.basename(command)} ${args[0]}): ${detail}`);
  }
  return result.stdout;
}
// npm pack refuses a package.json without a version, and a kit has none. So zak packs a staging copy whose
// package.json carries a placeholder version, and gives the unpacked package its original package.json back.
// Without a `files` field the copy holds all of the root. With one, it holds the root's top-level files and every
// file that an include pattern matches, less the files and folders that a `!` pattern excludes, so large excluded
// folders (kits/*/evals) are never copied. npm still applies its own include and ignore rules to the copy.
const PLACEHOLDER_VERSION = '0.0.0';
const SKIPPED = new Set(['.git', 'node_modules']);
function stage(root, metadata, dir) {
  fs.mkdirSync(dir);
  const top = entries(root).filter(entry => !SKIPPED.has(entry.name) && entry.name !== 'package.json');
  const copy = rel => fs.cpSync(path.join(root, rel), path.join(dir, rel),
    { recursive: true, filter: from => !SKIPPED.has(path.basename(from)) });
  if (!Array.isArray(metadata.files)) top.forEach(entry => copy(entry.name));
  else {
    top.filter(entry => entry.isFile()).forEach(entry => copy(entry.name));
    const clean = item => item.replace(/^\/+|\/+$/g, '');
    const items = metadata.files.filter(item => typeof item === 'string' && item);
    const include = items.filter(item => !item.startsWith('!')).map(clean).filter(Boolean);
    const exclude = items.filter(item => item.startsWith('!')).map(item => clean(item.slice(1))).filter(Boolean);
    // `x/**` excludes everything below x, so the folder x itself is pruned; other patterns match as written.
    const pruned = exclude.filter(item => item.endsWith('/**')).map(item => item.slice(0, -3));
    const excluded = (rel, folder) => SKIPPED.has(path.basename(rel)) || exclude.some(item => path.matchesGlob(rel, item)) ||
      folder && pruned.some(item => path.matchesGlob(rel, item));
    // A glob skips dot-files but npm does not, so a matched folder is copied by walking it, as npm reads it.
    const walked = new Set();
    const add = rel => {
      if (!fs.lstatSync(path.join(root, rel)).isDirectory()) return copy(rel);
      walked.add(rel);
      for (const entry of entries(path.join(root, rel))) {
        const child = path.join(rel, entry.name);
        if (!excluded(child, entry.isDirectory())) add(child);
      }
    };
    const relOf = entry => path.relative(root, path.resolve(root, entry.parentPath, entry.name));
    const matched = fs.globSync(include, { cwd: root, withFileTypes: true, exclude: entry => excluded(relOf(entry), entry.isDirectory()) });
    const inWalked = rel => rel.split(path.sep).some((_, index, parts) => walked.has(parts.slice(0, index + 1).join(path.sep)));
    [...new Set(matched.map(relOf))].sort().forEach(rel => { if (!inWalked(rel)) add(rel); });
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ ...metadata, version: PLACEHOLDER_VERSION }));
}
// The content id of an unpacked package: the sha256 of its sorted file inventory.
const contentId = pkg => hash(Buffer.from(JSON.stringify(Object.entries(files(pkg)).sort())));
// Packs the source's installer and unpacks it into `directory` (which must not exist). Returns the package folder,
// its content id and the tag derived from that id.
function packLocal(source, directory) {
  const { path: kitPath, root, metadata, kit } = readKit(source.path);
  if (kitPath !== source.path || kit.id !== source.name || releaseRepository(metadata) !== source.repository)
    throw new Error('local kit identity changed; remove and add the kit source again');
  const picker = path.join(root, 'scripts/build/build-target-picker.cjs');
  if (fs.existsSync(picker)) run(process.execPath, [picker, root], root);
  const original = fs.readFileSync(path.join(root, 'package.json'));
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'zak-local-kit-'));
  try {
    const copy = path.join(staging, 'source'), out = path.join(staging, 'out');
    stage(root, metadata, copy);
    fs.mkdirSync(out);
    let packed;
    try { packed = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', out], copy)); }
    catch (error) { throw error.message.startsWith('local kit') ? error : new Error('npm pack returned invalid JSON'); }
    if (!Array.isArray(packed) || packed.length !== 1 || !packed[0].filename) throw new Error('npm pack did not return one archive');
    const pkg = unpack(fs.readFileSync(path.join(out, path.basename(packed[0].filename))), directory);
    fs.writeFileSync(path.join(pkg, 'package.json'), original);
    const id = contentId(pkg);
    return { pkg, id, tag: localTag(id) };
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}
// A suggestion for the interactive prompt: the current folder when it is a kit folder, else the first kit
// folder of a kit repository found here or in ./z-agent-kit.
function defaultLocalPath(cwd = process.cwd()) {
  try { return readKit(cwd).path; } catch {}
  for (const root of [cwd, path.join(cwd, 'z-agent-kit')]) {
    if (!isInstaller(root)) continue;
    let found;
    try { found = kitFolders(root); } catch { continue; }
    for (const entry of found) {
      try { return readKit(entry.dir).path; } catch {}
    }
  }
  return '';
}
module.exports = { NAME, LOCAL_CHANNEL, LOCAL_TAG, localTag, readKit, detectKit, resourceFolders, localSource, packLocal, defaultLocalPath, declaresKit };
