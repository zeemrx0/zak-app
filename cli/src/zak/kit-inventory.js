const path = require('node:path');
const { readKitInventory } = require('../kit-engine/run');
const { kitSnapshot } = require('./kit-snapshot');
const { requireSources, registeredSource } = require('./kit-sources');
const { localSource } = require('./kit-local-source');
// One source's inventory. A failure becomes an entry with `error`, so one broken source does not hide the others.
async function sourceInventory(entry, scope, hosts, environment, deps) {
  let handle;
  try {
    handle = await deps.kitSnapshot(registeredSource(entry, deps.localSource), { readonly: true }, environment);
    const value = deps.readKitInventory({ kitsRoot: path.join(handle.pkg, 'kits'), source: entry.name,
      args: [...scope, '--target', hosts.join(',')], env: environment });
    return { name: entry.name, path: entry.path, ...value };
  } catch (error) {
    return { name: entry.name, path: entry.path, error: error.message };
  } finally { handle?.cleanup(); }
}
// Read-only: no source lock, no pin write. Prints { schema: 2, scope, sources: [...] }, one entry per registered source.
async function kitInventory(args, environment = process.env, dependencies = {}) {
  const { targetArgs, HOSTS } = require('./kit-lifecycle');
  const deps = { kitSnapshot, requireSources, localSource, readKitInventory, ...dependencies };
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
module.exports = { kitInventory };
