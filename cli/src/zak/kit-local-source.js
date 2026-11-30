const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { STABLE, BETA, releaseRepository } = require('../release/release-metadata');
const NAME = /^[a-z][a-z0-9-]*$/;
const KIT_FILE = 'z-kit.json';
// A local kit source is one kit folder: a folder that holds z-kit.json { schema: 1, id, name, description }.
// The id names the source. The folder sits in the kits/ folder of its installer: the nearest ancestor whose
// package.json declares kitControlProtocol 2 and that has scripts/ship-kit.cjs. zak packs that installer
// with npm pack, like a release, and runs it with --source-name <id>.
function readMeta(dir) {
  const file = path.join(dir, KIT_FILE);
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`invalid ${KIT_FILE} in ${dir}`);
  }
  const text = item => typeof item === 'string' && item.trim() !== '';
  if (!value || typeof value !== 'object' || value.schema !== 1 || !text(value.name) || !text(value.description))
    throw new Error(`invalid ${KIT_FILE} in ${dir}: expected { schema: 1, id, name, description }`);
  if (typeof value.id !== 'string' || !NAME.test(value.id))
    throw new Error(`invalid ${KIT_FILE} in ${dir}: id must match ${NAME.source}`);
  return { id: value.id, name: value.name, description: value.description };
}
// Kit folders directly under <root>/kits, as { folder, dir, kit } with kit null for an unreadable z-kit.json.
function kitFolders(root) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, 'kits'), { withFileTypes: true }); } catch { return []; }
  return entries.filter(entry => entry.isDirectory() && fs.existsSync(path.join(root, 'kits', entry.name, KIT_FILE)))
    .map(entry => {
      const dir = path.join(root, 'kits', entry.name);
      let kit = null;
      try { kit = readMeta(dir); } catch {}
      return { folder: entry.name, dir, kit };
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
// The root of a kit repository is not a source; name the kit folders it holds instead.
function notASource(real) {
  const found = isInstaller(real) ? kitFolders(real) : [];
  if (!found.length) return new Error(`not a kit source: ${real} has no ${KIT_FILE}`);
  return new Error(`not a kit source: ${real} has no ${KIT_FILE}; pick a kit folder: ${found.map(entry => `kits/${entry.folder}`).join(', ')}`);
}
function readKit(dir) {
  if (typeof dir !== 'string' || !dir) throw new Error('local kit path is required');
  const resolved = path.resolve(dir);
  let real;
  try { real = fs.realpathSync(resolved); } catch { throw new Error(`local kit folder not found: ${resolved}`); }
  if (!fs.statSync(real).isDirectory()) throw new Error(`not a kit source: ${real} is not a folder`);
  const kit = readMeta(real);
  if (!kit) throw notASource(real);
  const { root, metadata } = installerOf(real);
  const twin = kitFolders(root).find(entry => entry.dir !== real && entry.kit?.id === kit.id);
  if (twin) throw new Error(`kit id ${kit.id} is declared twice in ${root}: kits/${path.basename(real)} and kits/${twin.folder}`);
  return { path: real, root, metadata, kit };
}
// True when an unpacked installer holds a kit folder that declares this id.
function declaresKit(pkg, id) {
  return kitFolders(pkg).some(entry => entry.kit?.id === id);
}
function localSource(dir) {
  const { path: kitPath, metadata, kit } = readKit(dir);
  const version = String(metadata.version);
  const derived = STABLE.test(version) ? 'stable' : BETA.test(version) ? 'beta' : null;
  if (!derived) throw new Error(`local kit version ${version} is not a release version`);
  return { name: kit.id, repository: releaseRepository(metadata), transport: 'local', channel: derived, distribution: 'local', path: kitPath };
}
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const detail = String(result.stderr || result.stdout || result.error?.message || '').trim().split('\n').pop();
    throw new Error(`local kit build failed (${path.basename(command)} ${args[0]}): ${detail}`);
  }
  return result.stdout;
}
function packLocal(source) {
  const { path: kitPath, root, metadata, kit } = readKit(source.path);
  if (kitPath !== source.path || kit.id !== source.name || releaseRepository(metadata) !== source.repository)
    throw new Error('local kit identity changed; remove and add the kit source again');
  const picker = path.join(root, 'scripts/build/build-target-picker.cjs');
  if (fs.existsSync(picker)) run(process.execPath, [picker, root], root);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'zak-local-kit-'));
  try {
    let packed;
    try { packed = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', staging], root)); }
    catch (error) { throw error.message.startsWith('local kit') ? error : new Error('npm pack returned invalid JSON'); }
    if (!Array.isArray(packed) || packed.length !== 1 || !packed[0].filename) throw new Error('npm pack did not return one archive');
    return { bytes: fs.readFileSync(path.join(staging, path.basename(packed[0].filename))), tag: `v${metadata.version}` };
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}
// A suggestion for the interactive prompt: the current folder when it is a kit folder, else the first kit
// folder of a kit repository found here or in ./z-agent-kit.
function defaultLocalPath(cwd = process.cwd()) {
  try { return readKit(cwd).path; } catch {}
  for (const root of [cwd, path.join(cwd, 'z-agent-kit')]) {
    if (!isInstaller(root)) continue;
    for (const entry of kitFolders(root)) {
      try { return readKit(entry.dir).path; } catch {}
    }
  }
  return '';
}
module.exports = { NAME, readKit, localSource, packLocal, defaultLocalPath, declaresKit };
