const fs = require('node:fs');
const path = require('node:path');
const { hash } = require('./cli-safety');
const { acquire } = require('./cli-lock');
const { validateSource } = require('../release/release-download');
const { STABLE, BETA } = require('../release/release-metadata');
const { LEGACY_LOCK_NAMES } = require('../kit-engine/shared/target-contract');
const { isSafeKey } = require('../kit-engine/core/install-lock');
const { NAME, LOCAL_CHANNEL, LOCAL_TAG, localTag } = require('./kit-local-source');
const { privateDirectory, readPrivate, writePrivate } = require('./kit-private-state');
function validateDescriptor(value) {
  if (!value || value.schema !== 1 || !['codex', 'claude'].includes(value.host) ||
      !['project', 'global'].includes(value.scope) ||
      (value.scope === 'global' ? value.project !== null : !path.isAbsolute(value.project || '')) ||
      ['controlRoot', 'skillsRoot', 'lockPath'].some(key => typeof value[key] !== 'string' || !path.isAbsolute(value[key])))
    throw new Error('invalid source target descriptor');
  if (Object.keys(value).some(key => !['schema', 'host', 'scope', 'project', 'controlRoot', 'skillsRoot', 'lockPath'].includes(key)))
    throw new Error('unexpected source target descriptor field');
  return { schema: 1, host: value.host, scope: value.scope, project: value.project,
    controlRoot: value.controlRoot, skillsRoot: value.skillsRoot, lockPath: value.lockPath };
}
function pinKey(descriptor) { return hash(Buffer.from(JSON.stringify(validateDescriptor(descriptor)))); }
function stateRoot(env, create = false) {
  if (typeof env.HOME !== 'string' || !path.isAbsolute(env.HOME) ||
      env.XDG_DATA_HOME && !path.isAbsolute(env.XDG_DATA_HOME)) throw new Error('absolute source state home is required');
  return privateDirectory(path.join(env.XDG_DATA_HOME || path.join(env.HOME, '.local/share'), 'zak-kit-sources'), create);
}
function validateSnapshot(value) {
  if (!value || !/^[a-f0-9]{64}$/.test(value.id) || typeof value.tag !== 'string' ||
      !(LOCAL_TAG.test(value.tag) || value.tag.startsWith('v') && (STABLE.test(value.tag.slice(1)) || BETA.test(value.tag.slice(1)))) ||
      !value.files || typeof value.files !== 'object' || Array.isArray(value.files)) throw new Error('invalid pinned kit generation');
  for (const [rel, digest] of Object.entries(value.files)) {
    if (rel.includes('\\') || rel.includes('\0') || rel.split('/').some(part => !part || part === '.' || part === '..') ||
        !/^[a-f0-9]{64}$/.test(digest)) throw new Error('unsafe pinned kit inventory');
  }
  // A snapshot holds kit files only, or, for older pins, a whole packed installer with its package.json.
  const rels = Object.keys(value.files);
  if (value.files['package.json'] ? !value.files['scripts/ship-kit.cjs'] || !value.files['src/installer/cli/kit-control.js']
    : !rels.length || rels.some(rel => !rel.startsWith('kits/'))) throw new Error('incompatible pinned kit protocol');
}
function validatePin(value, descriptor) {
  if (!value || value.schema !== 1 || !['pending', 'installed', 'cleanup-required'].includes(value.state) ||
      !['install', 'update', 'uninstall'].includes(value.operation) ||
      pinKey(value.descriptor) !== pinKey(descriptor)) throw new Error('invalid installed source receipt');
  try { validateSource(value.source, {}); } catch { throw new Error('invalid installed source identity'); }
  if (value.source.distribution !== 'local' || !NAME.test(value.source.name) ||
      path.basename(value.descriptor.lockPath) !== `zak-lock-${value.source.name}.json`)
    throw new Error('invalid installed source identity');
  validateSnapshot(value.snapshot);
  // The lock paths zak installed. Receipts written before this field have none.
  if (value.owned !== undefined && !(Array.isArray(value.owned) && value.owned.every(isSafeKey)))
    throw new Error('invalid installed source receipt');
  // Hashes of writes whose lock was never committed.
  if (value.intended !== undefined && !(value.intended && typeof value.intended === 'object' && !Array.isArray(value.intended) &&
      Object.entries(value.intended).every(([rel, digest]) => isSafeKey(rel) && /^sha256:[a-f0-9]{64}$/.test(digest))))
    throw new Error('invalid installed source receipt');
  const { tag, id } = value.snapshot;
  if (value.source.channel === LOCAL_CHANNEL ? tag !== localTag(id)
    : !tag.startsWith('v') || !(value.source.channel === 'stable' ? STABLE : BETA).test(tag.slice(1)))
    throw new Error('pinned kit channel mismatch');
  return value;
}
function readPin(descriptor, env = process.env) {
  const value = readPrivate(path.join(stateRoot(env), pinKey(descriptor) + '.json'));
  return value === null ? null : validatePin(value, descriptor);
}
function writePin(value, env = process.env) {
  validatePin(value, value.descriptor);
  writePrivate(path.join(stateRoot(env, true), pinKey(value.descriptor) + '.json'), value);
}
function removePin(descriptor, env = process.env) {
  if (readPin(descriptor, env) !== null) fs.unlinkSync(path.join(stateRoot(env), pinKey(descriptor) + '.json'));
}
// Receipts of the former single-installer layout are keyed by a descriptor whose lock has an old name.
// Returns that old lock path, or null.
function legacyPin(descriptor, env = process.env) {
  const value = validateDescriptor(descriptor);
  for (const name of LEGACY_LOCK_NAMES) {
    const lockPath = path.join(value.controlRoot, name);
    if (fs.existsSync(path.join(stateRoot(env), pinKey({ ...value, lockPath }) + '.json'))) return lockPath;
  }
  return null;
}
// Pins that name a source, whatever their state, so a source is not removed while kits of it are installed.
function pinsOfSource(name, env = process.env) {
  let names;
  try { names = fs.readdirSync(stateRoot(env)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return names.filter(file => /^[a-f0-9]{64}\.json$/.test(file))
    .map(file => readPrivate(path.join(stateRoot(env), file))).filter(pin => pin?.source?.name === name);
}
function lockSources(env = process.env) { return acquire(stateRoot(env, true), '.source-operation-lock'); }
module.exports = { pinKey, stateRoot, validateDescriptor, validateSnapshot, readPin, writePin, removePin, legacyPin, pinsOfSource, lockSources };
