const path = require('node:path');
const ui = require('./cli-ui');
const { readKit, defaultLocalPath } = require('./kit-local-source');
const { readSources, addSource, relocateSource, removeSource } = require('./kit-sources');
const USAGE = 'usage: zak kit source list [--json] | add [<path>...] | relocate <name> [<path>] | remove <name>';
// Reads one registered folder without packing it. A folder that no longer validates keeps its entry with an error.
function describe(entry, deps) {
  try {
    const { kit } = deps.readKit(entry.path);
    if (kit.id !== entry.name) throw new Error(`the folder is now kit ${kit.id}; remove and add it again`);
    // A local kit has no version or description; `version` stays in the shape as null.
    return { name: entry.name, path: entry.path, version: null, kits: [kit], error: null };
  } catch (error) { return { name: entry.name, path: entry.path, version: null, kits: [], error: error.message }; }
}
function list(args, env, deps) {
  if (args.some(arg => arg !== '--json')) throw new Error(USAGE);
  const sources = deps.readSources(env).map(entry => describe(entry, deps));
  if (args.includes('--json')) { console.log(JSON.stringify({ schema: 1, sources })); return 0; }
  if (!sources.length) { ui.info('Kit sources: not set; add one with zak kit source add <path>', { plain: true }); return 0; }
  for (const source of sources) {
    ui.info(source.error ? `${source.name}  ${source.path}  error: ${source.error}`
      : `${source.name}  ${source.path}  ${source.kits[0].name}`, { plain: true });
  }
  return 0;
}
// Adds every path that is a valid kit folder. One path fails with its error; with several, each failure is
// reported against its path, the others stay added, and the exit code is 1.
async function add(args, env, deps) {
  if (args.some(arg => !arg || arg.startsWith('-'))) throw new Error(USAGE);
  let chosen = args;
  if (!chosen.length) {
    if (!deps.tty) throw new Error(USAGE);
    const answer = await deps.prompt().promptKitPath({ initialValue: deps.defaultLocalPath(deps.cwd),
      validate(input) { try { deps.readKit(path.resolve(deps.cwd, input || '')); } catch (error) { return error.message; } } });
    if (answer === null) return 130;
    chosen = [answer];
  }
  const plain = !deps.tty;
  if (chosen.length === 1) {
    const entry = deps.addSource(path.resolve(deps.cwd, chosen[0]), env);
    ui.success(`Kit source ${entry.name} added: ${entry.path}`, { plain });
    return 0;
  }
  let failed = 0;
  for (const value of chosen) {
    try {
      const entry = deps.addSource(path.resolve(deps.cwd, value), env);
      ui.success(`Kit source ${entry.name} added: ${entry.path}`, { plain });
    } catch (error) {
      failed++;
      ui.error(`${value}: ${error.message}`, { plain });
    }
  }
  if (failed) ui.error(`${failed} of ${chosen.length} kit folders were not added`, { plain });
  return failed ? 1 : 0;
}
async function kitSourceCommand(args, env = process.env, dependencies = {}) {
  const deps = { readSources, addSource, relocateSource, removeSource, readKit, defaultLocalPath,
    prompt: () => require('../../dist/installer/update-picker.cjs'),
    tty: !!process.stdin.isTTY && !!process.stdout.isTTY, cwd: process.cwd(), ...dependencies };
  const [sub = 'list', ...rest] = args;
  if (sub === 'list') return list(rest, env, deps);
  if (sub === 'add') return add(rest, env, deps);
  if (sub === 'relocate') {
    if (rest.length < 1 || rest.length > 2 || rest.some(arg => !arg || arg.startsWith('-'))) throw new Error(USAGE);
    const [name] = rest;
    let chosen = rest[1];
    if (!chosen) {
      if (!deps.tty) throw new Error(USAGE);
      if (!deps.readSources(env).some(source => source.name === name)) throw new Error(`unknown kit source: ${name}`);
      chosen = await deps.prompt().promptKitPath({ initialValue: deps.defaultLocalPath(deps.cwd),
        validate(input) { try { const { kit } = deps.readKit(path.resolve(deps.cwd, input || ''));
          if (kit.id !== name) return `kit folder is kit ${kit.id}, not ${name}`;
        } catch (error) { return error.message; } } });
      if (chosen === null) return 130;
    }
    const entry = deps.relocateSource(name, path.resolve(deps.cwd, chosen), env);
    ui.success(`Kit source ${name} now uses ${entry.path}`, { plain: !deps.tty });
    return 0;
  }
  if (sub === 'remove') {
    if (rest.length !== 1 || rest[0].startsWith('-')) throw new Error(USAGE);
    deps.removeSource(rest[0], env);
    ui.success(`Kit source ${rest[0]} removed`, { plain: !deps.tty });
    return 0;
  }
  throw new Error(USAGE);
}
module.exports = { kitSourceCommand, USAGE };
