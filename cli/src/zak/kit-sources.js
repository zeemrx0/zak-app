const fs = require('node:fs');
const path = require('node:path');
const { stateRoot, pinsOfSource } = require('./kit-source-pins');
const { readPrivate, writePrivate } = require('./kit-private-state');
const { NAME, localSource } = require('./kit-local-source');
const FILE = 'sources.json';
const OLD_FILE = 'source-preference.json';
const REPLACED = 'the single kit source setting was replaced; run zak kit source add <path>';
const NO_SOURCE = 'add a kit source: zak kit source add <path>';
// The registry lists the local kit folders zak installs from. Each entry is one kit source.
function validate(value) {
  if (!value || value.schema !== 1 || !Array.isArray(value.sources)) throw new Error('invalid kit source registry');
  const names = new Set();
  for (const source of value.sources) {
    if (!source || source.kind !== 'local' || typeof source.name !== 'string' || !NAME.test(source.name) ||
        typeof source.path !== 'string' || !path.isAbsolute(source.path) || names.has(source.name) ||
        Object.keys(source).some(key => !['name', 'kind', 'path'].includes(key)))
      throw new Error('invalid kit source registry');
    names.add(source.name);
  }
  return value.sources.map(({ name, kind, path: location }) => ({ name, kind, path: location }));
}
function readSources(env = process.env) {
  const value = readPrivate(path.join(stateRoot(env), FILE));
  return value === null ? [] : validate(value);
}
// With no registered source, a leftover single-source setting from an earlier release explains what to do.
function requireSources(env = process.env) {
  const sources = readSources(env);
  if (sources.length) return sources;
  if (fs.existsSync(path.join(stateRoot(env), OLD_FILE))) throw new Error(REPLACED);
  throw Object.assign(new Error(NO_SOURCE), { code: 'NO_SOURCE' });
}
function writeSources(sources, env) {
  writePrivate(path.join(stateRoot(env, true), FILE), { schema: 1, sources });
}
function addSource(dir, env = process.env) {
  const kit = localSource(dir);
  const sources = readSources(env);
  if (sources.some(source => source.name === kit.name)) throw new Error(`kit source name already registered: ${kit.name}`);
  if (sources.some(source => source.path === kit.path)) throw new Error(`kit source path already registered: ${kit.path}`);
  const entry = { name: kit.name, kind: 'local', path: kit.path };
  writeSources([...sources, entry], env);
  return entry;
}
function removeSource(name, env = process.env) {
  const sources = readSources(env);
  if (!sources.some(source => source.name === name)) throw new Error(`unknown kit source: ${name}`);
  if (pinsOfSource(name, env).some(pin => ['installed', 'pending', 'cleanup-required'].includes(pin.state)))
    throw new Error(`uninstall the kits of ${name} first`);
  writeSources(sources.filter(source => source.name !== name), env);
}
module.exports = { readSources, requireSources, addSource, removeSource };
