const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validateSource } = require('../release/release-download');
const { hash, files, safeParents } = require('./cli-safety');
const { acquire } = require('./cli-lock');
const { privateDirectory, readPrivate } = require('./kit-private-state');
const { validateSnapshot } = require('./kit-source-pins');
const { packLocal, declaresKit } = require('./kit-local-source');
function envelope(pkg, receipt, cleanup = () => {}) {
  const snapshot = { id: receipt.id, tag: receipt.tag, files: receipt.files };
  validateSnapshot(snapshot);
  return { pkg, snapshot, cleanup };
}
// A source without a repository caches by its kit folder. Older pins name a repository: their snapshot was packed
// from the installer two folders above the kit and cached for that installer, and keeps that key.
const cacheOwner = source => source.repository ? path.dirname(path.dirname(source.path)) : source.path;
const cacheIdentity = source => ({ repository: source.repository, transport: source.transport, channel: source.channel,
  distribution: source.distribution, root: cacheOwner(source) });
function cacheRoot(source, env) {
  if (!env.HOME || !path.isAbsolute(env.HOME) || env.XDG_DATA_HOME && !path.isAbsolute(env.XDG_DATA_HOME))
    throw new Error('absolute HOME and XDG_DATA_HOME are required');
  const base = env.XDG_DATA_HOME || path.join(env.HOME, '.local/share');
  const key = source.transport !== 'local' ? `${source.repository}:${source.transport}`
    : source.repository ? `${source.repository}:local:${cacheOwner(source)}` : cacheOwner(source);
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
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'zak-kit-'));
  let retained = false;
  try {
    const { pkg, id, tag } = packLocal(source, path.join(temporary, 'package'));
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
module.exports = { kitPackage, cacheRoot };
