const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { kitSnapshot } = require('./kit-snapshot');
const { requireSources, registeredSource } = require('./kit-sources');
const { localSource } = require('./kit-local-source');
const SELECTION_FLAGS = ['--select', '--follow', '--no-follow'];
const SECRET_KEYS = ['ZAK_KIT_CONTROL', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];
// Item selection, follow links and inventory need a kit that declares kitSelectionProtocol 2.
function supportsSelection(pkg) {
  try { return JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'))?.kitSelectionProtocol === 2; } catch { return false; }
}
function assertSelectionProtocol(pkg, tag) {
  if (!supportsSelection(pkg)) {
    const error = new Error(`kit source ${tag} does not support item selection; update the kit folder`);
    error.selectionProtocol = true;
    throw error;
  }
}
// One source's inventory. A failure becomes an entry with `error`, so one broken source does not hide the others.
async function sourceInventory(entry, scope, hosts, environment, deps) {
  let handle;
  try {
    handle = await deps.kitSnapshot(registeredSource(entry, deps.localSource), { readonly: true }, environment);
    assertSelectionProtocol(handle.pkg, handle.snapshot.tag);
    const childEnv = { ...environment };
    for (const key of SECRET_KEYS) delete childEnv[key];
    const result = deps.spawnSync(process.execPath, [path.join(handle.pkg, 'scripts/ship-kit.cjs'), ...scope,
      '--source-name', entry.name, '--inventory', '--target', hosts.join(','), '--json'],
    { env: childEnv, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
    if (result.error) throw new Error(`kit inventory failed: ${result.error.message}`);
    let value;
    try { value = JSON.parse(result.stdout); } catch { value = null; }
    if (result.status !== 0 || !value || typeof value !== 'object' || Array.isArray(value)) {
      const detail = String(result.stderr || '').trim().split('\n').pop();
      throw new Error(detail || `kit inventory exited with code ${result.status}`);
    }
    return { name: entry.name, path: entry.path, ...value };
  } catch (error) {
    return { name: entry.name, path: entry.path, error: error.message };
  } finally { handle?.cleanup(); }
}
// Read-only: no source lock, no pin write. Prints { schema: 2, scope, sources: [...] }, one entry per registered source.
async function kitInventory(args, environment = process.env, dependencies = {}) {
  const { targetArgs, HOSTS } = require('./kit-lifecycle');
  const deps = { kitSnapshot, requireSources, localSource, spawnSync, ...dependencies };
  const parsed = targetArgs(args);
  if (parsed.rest.some(arg => !['--global', '--json'].includes(arg) && path.resolve(arg) !== parsed.project))
    throw new Error('unknown kit inventory option');
  const hosts = parsed.hosts || [...HOSTS];
  let sources = deps.requireSources(environment);
  if (parsed.source) {
    sources = sources.filter(entry => entry.name === parsed.source);
    if (!sources.length) throw new Error(`unknown kit source: ${parsed.source}`);
  }
  const scope = parsed.scope === 'global' ? ['--global'] : [parsed.project];
  const entries = [];
  for (const entry of sources) entries.push(await sourceInventory(entry, scope, hosts, environment, deps));
  process.stdout.write(`${JSON.stringify({ schema: 2, scope: parsed.scope, sources: entries })}\n`);
  return 0;
}
module.exports = { kitInventory, assertSelectionProtocol, supportsSelection, SELECTION_FLAGS };
