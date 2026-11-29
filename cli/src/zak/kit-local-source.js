const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { STABLE, BETA, releaseRepository } = require('../release/release-metadata');
const NAME = /^[a-z][a-z0-9-]*$/;
// A local source is a kit folder: a package with a name, a control protocol and kits/<id>/kit.json entries.
// It is packed with npm pack, like a release.
function readCatalog(root) {
  const kitsRoot = path.join(root, 'kits');
  let ids;
  try { ids = fs.readdirSync(kitsRoot, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort(); }
  catch { ids = []; }
  const kits = [];
  for (const id of ids) {
    let value;
    try { value = JSON.parse(fs.readFileSync(path.join(kitsRoot, id, 'kit.json'), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') continue; throw new Error(`invalid kits/${id}/kit.json`); }
    if (!NAME.test(id) || !value || value.schema !== 1 || typeof value.name !== 'string' || !value.name ||
        typeof value.description !== 'string') throw new Error(`invalid kits/${id}/kit.json`);
    kits.push({ id, name: value.name, description: value.description });
  }
  return kits;
}
function readKit(dir) {
  if (typeof dir !== 'string' || !dir) throw new Error('local kit path is required');
  const root = path.resolve(dir);
  let real;
  try { real = fs.realpathSync(root); } catch { throw new Error(`local kit folder not found: ${root}`); }
  let metadata;
  try { metadata = fs.statSync(real).isDirectory() && JSON.parse(fs.readFileSync(path.join(real, 'package.json'), 'utf8')); }
  catch { metadata = null; }
  if (!metadata || typeof metadata.name !== 'string' || !NAME.test(metadata.name) ||
      !fs.existsSync(path.join(real, 'scripts/ship-kit.cjs')))
    throw new Error(`not a kit source: ${real}`);
  if (metadata.kitControlProtocol !== 2)
    throw new Error(`kit source ${metadata.name} uses control protocol ${metadata.kitControlProtocol ?? 'none'}; zak requires 2. Update the kit folder`);
  const kits = readCatalog(real);
  if (!kits.length) throw new Error(`kit source ${metadata.name} has no kits/<id>/kit.json`);
  return { root: real, metadata, kits };
}
function localSource(dir) {
  const { root, metadata } = readKit(dir);
  const version = String(metadata.version);
  const derived = STABLE.test(version) ? 'stable' : BETA.test(version) ? 'beta' : null;
  if (!derived) throw new Error(`local kit version ${version} is not a release version`);
  return { name: metadata.name, repository: releaseRepository(metadata), transport: 'local', channel: derived, distribution: 'local', path: root };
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
  const { root, metadata } = readKit(source.path);
  if (root !== source.path || metadata.name !== source.name || releaseRepository(metadata) !== source.repository)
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
function defaultLocalPath(cwd = process.cwd()) {
  for (const candidate of [cwd, path.join(cwd, 'z-agent-kit')]) {
    try { return readKit(candidate).root; } catch {}
  }
  return '';
}
module.exports = { NAME, readKit, localSource, packLocal, defaultLocalPath };
