const path = require('node:path');
const ui = require('./cli-ui');
const { readKit, defaultLocalPath } = require('./kit-local-source');
const { readSources, addSource, removeSource } = require('./kit-sources');
const USAGE = 'usage: zak kit source list [--json] | add [<path>] | remove <name>';
// Reads one registered folder without packing it. A folder that no longer validates keeps its entry with an error.
function describe(entry, deps) {
  try {
    const { metadata, kits } = deps.readKit(entry.path);
    return { name: entry.name, path: entry.path, version: String(metadata.version), kits, error: null };
  } catch (error) { return { name: entry.name, path: entry.path, version: null, kits: [], error: error.message }; }
}
function list(args, env, deps) {
  if (args.some(arg => arg !== '--json')) throw new Error(USAGE);
  const sources = deps.readSources(env).map(entry => describe(entry, deps));
  if (args.includes('--json')) { console.log(JSON.stringify({ schema: 1, sources })); return 0; }
  if (!sources.length) { ui.info('Kit sources: not set; add one with zak kit source add <path>', { plain: true }); return 0; }
  for (const source of sources) {
    ui.info(source.error ? `${source.name}  ${source.path}  error: ${source.error}`
      : `${source.name}  ${source.path}  v${source.version}  kits: ${source.kits.map(kit => kit.id).join(', ')}`, { plain: true });
  }
  return 0;
}
async function add(args, env, deps) {
  if (args.length > 1 || args[0] !== undefined && (!args[0] || args[0].startsWith('-'))) throw new Error(USAGE);
  let chosen = args[0];
  if (chosen === undefined) {
    if (!deps.tty) throw new Error(USAGE);
    chosen = await deps.prompt().promptKitPath({ initialValue: deps.defaultLocalPath(deps.cwd),
      validate(input) { try { deps.readKit(path.resolve(deps.cwd, input || '')); } catch (error) { return error.message; } } });
    if (chosen === null) return 130;
  }
  const entry = deps.addSource(path.resolve(deps.cwd, chosen), env);
  ui.success(`Kit source ${entry.name} added: ${entry.path}`, { plain: !deps.tty });
  return 0;
}
async function kitSourceCommand(args, env = process.env, dependencies = {}) {
  const deps = { readSources, addSource, removeSource, readKit, defaultLocalPath,
    prompt: () => require('../../dist/installer/update-picker.cjs'),
    tty: !!process.stdin.isTTY && !!process.stdout.isTTY, cwd: process.cwd(), ...dependencies };
  const [sub = 'list', ...rest] = args;
  if (sub === 'list') return list(rest, env, deps);
  if (sub === 'add') return add(rest, env, deps);
  if (sub === 'remove') {
    if (rest.length !== 1 || rest[0].startsWith('-')) throw new Error(USAGE);
    deps.removeSource(rest[0], env);
    ui.success(`Kit source ${rest[0]} removed`, { plain: !deps.tty });
    return 0;
  }
  throw new Error(USAGE);
}
module.exports = { kitSourceCommand, USAGE };
