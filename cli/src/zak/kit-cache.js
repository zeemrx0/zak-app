const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateSource } = require('../release/release-download');
const { releaseRepository } = require('../release/release-metadata');
const { unpack } = require('../release/archive-package');
const { hash, files, safeParents } = require('./cli-safety');
const { acquire } = require('./cli-lock');
const { privateDirectory, readPrivate } = require('./kit-private-state');
const { validateSnapshot } = require('./kit-source-pins');
const { packLocal, declaresKit } = require('./kit-local-source');
function envelope(pkg, receipt, cleanup = () => {}) {
  let metadata;
  try { metadata = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')); }
  catch { throw new Error('invalid controlled kit metadata'); }
  if (metadata.kitControlProtocol !== 2) throw new Error('kit release requires source-control protocol 2');
  const snapshot = { id: receipt.id, tag: receipt.tag, files: receipt.files };
  validateSnapshot(snapshot);
  return { pkg, snapshot, cleanup };
}
// Kit folders sit directly in <installer>/kits, so the installer root follows from the folder path.
const installerRoot = source => path.dirname(path.dirname(source.path));
// What a cache entry is shared by: every kit source of one installer root uses one packed copy, so the
// receipt names the root, not the kit.
const cacheIdentity = source => ({ repository: source.repository, transport: source.transport, channel: source.channel,
  distribution: source.distribution, root: installerRoot(source) });
function cacheRoot(source, env) {
  if (!env.HOME || !path.isAbsolute(env.HOME) || env.XDG_DATA_HOME && !path.isAbsolute(env.XDG_DATA_HOME))
    throw new Error('absolute HOME and XDG_DATA_HOME are required');
  const base = env.XDG_DATA_HOME || path.join(env.HOME, '.local/share');
  const key = source.transport === 'local' ? `${source.repository}:local:${installerRoot(source)}` : `${source.repository}:${source.transport}`;
  return safeParents(path.join(base, 'zak-kit-cache', hash(Buffer.from(key)), source.channel));
}
function load(root, source) {
  const file = path.join(root, 'cache.json');
  if (!fs.existsSync(file)) return null;
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (cause) { throw new Error('invalid kit cache receipt', { cause }); }
  const identity = cacheIdentity(source);
  if (Object.keys(identity).some(key => receipt[key] !== identity[key]) ||
      !/^[a-f0-9]{64}$/.test(receipt.id) || !receipt.files) throw new Error('kit cache identity mismatch');
  const pkg = safeParents(path.join(root, receipt.id, 'package'));
  const actual = files(pkg);
  if (JSON.stringify(Object.entries(actual).sort()) !== JSON.stringify(Object.entries(receipt.files).sort()))
    throw new Error('edited kit cache; kept');
  return pkg;
}
async function kitPackage(source, refresh, env = process.env, options = {}) {
  validateSource(source, env);
  const root = cacheRoot(source, env);
  if (!refresh && fs.existsSync(root)) {
    if (options.envelope) privateDirectory(root);
    const cached = load(root, source);
    if (cached && declaresKit(cached, source.name)) return options.envelope ? envelope(cached, readPrivate(path.join(root, 'cache.json'))) : cached;
  }
  const { bytes, tag } = packLocal(source);
  const id = hash(bytes);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'zak-kit-'));
  let retained = false;
  try {
    const pkg = unpack(bytes, path.join(temporary, 'unpacked'));
    let metadata;
    try { metadata = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'))); }
    catch (cause) { throw new Error('invalid kit metadata', { cause }); }
    if (!declaresKit(pkg, source.name) || `v${metadata.version}` !== tag || releaseRepository(metadata) !== source.repository ||
        !fs.existsSync(path.join(pkg, 'scripts/ship-kit.cjs'))) throw new Error('kit archive identity or entry point mismatch');
    const inventory = files(pkg);
    const receipt = { ...cacheIdentity(source), id, tag, files: inventory };
    if (options.envelope) envelope(pkg, receipt);
    if (options.transient) {
      const result = envelope(pkg, receipt, () => fs.rmSync(temporary, { recursive: true, force: true }));
      retained = true;
      return result;
    }
    privateDirectory(root, true);
    const releaseLock = acquire(root, '.cache-lock');
    try {
      if (fs.existsSync(path.join(root, 'cache.json'))) load(root, source);
      const generation = path.join(root, id);
      if (!fs.existsSync(generation)) {
        const stage = path.join(root, `.stage-${id}`);
        if (fs.existsSync(stage)) throw new Error('interrupted kit cache stage; inspect before retrying');
        fs.mkdirSync(stage);
        fs.cpSync(pkg, path.join(stage, 'package'), { recursive: true, errorOnExist: true });
        if (JSON.stringify(Object.entries(files(path.join(stage, 'package'))).sort()) !== JSON.stringify(Object.entries(inventory).sort()))
          throw new Error('kit cache staging integrity mismatch');
        fs.renameSync(stage, generation);
      } else if (JSON.stringify(Object.entries(files(path.join(generation, 'package'))).sort()) !== JSON.stringify(Object.entries(inventory).sort()))
        throw new Error('foreign kit cache generation; kept');
      const receipt = { ...cacheIdentity(source), id, tag, files: inventory };
      // Cache activation is non-destructive. Failed writes leave existing generations intact.
      const next = path.join(root, 'cache-next.json');
      if (fs.existsSync(next)) throw new Error('interrupted cache activation; inspect cache-next.json');
      fs.writeFileSync(next, JSON.stringify(receipt), { flag: 'wx', mode: 0o600 });
      fs.renameSync(next, path.join(root, 'cache.json'));
      return options.envelope ? envelope(path.join(generation, 'package'), receipt) : path.join(generation, 'package');
    } finally { releaseLock(); }
  } finally { if (!retained) fs.rmSync(temporary, { recursive: true, force: true }); }
}
function runKit(pkg, args) {
  const result = spawnSync(process.execPath, [path.join(pkg, 'scripts/ship-kit.cjs'), ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
module.exports = { kitPackage, runKit, cacheRoot };
