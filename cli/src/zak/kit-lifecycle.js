const fs = require('node:fs');
const ui = require('./cli-ui');
const path = require('node:path');
const { resolveTarget, globalTarget } = require('./kit-target-locator');
const { kitSnapshot, pinnedSnapshot } = require('./kit-snapshot');
const { runControlled } = require('./kit-control-runner');
const { selectInstalledTargets, finishKitSession } = require('./kit-update-picker');
const { pinKey, readPin, writePin, removePin, legacyPin, lockSources } = require('./kit-source-pins');
const { requireSources, registeredSource } = require('./kit-sources');
const { NAME, localSource } = require('./kit-local-source');
const { LEGACY_LOCK_NAMES, SOURCE_LOCK } = require('./kit-target-locator');
const { withFollowers } = require('./kit-followers');
const { assertSelectionProtocol, supportsSelection, SELECTION_FLAGS } = require('./kit-inventory');
const HOSTS = ['codex', 'claude'];
const REMOVED_HOSTS = { omp: ['OMP', '.omp/'], pi: ['Pi', '.pi/'] };
function removedHostError(host) {
  const [name, dir] = REMOVED_HOSTS[host];
  return new Error(`${name} support was removed; supported targets: claude, codex. Remove an existing ${dir} install with an earlier zak/zAgentKit release or delete it manually.`);
}
function targetArgs(args) {
  const result = { hosts: null, source: null, scope: 'project', project: process.cwd(), readonly: false, selection: false, rest: [] };
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const value = args[i];
    if (value === '--target') {
      if (result.hosts) throw new Error('--target may be supplied only once');
      const hosts = (args[++i] || '').split(',');
      const removed = hosts.find(host => Object.hasOwn(REMOVED_HOSTS, host));
      if (removed) throw removedHostError(removed);
      if (hosts.some(host => !HOSTS.includes(host))) throw new Error('invalid kit targets');
      result.hosts = [...new Set(hosts)];
    } else if (value === '--source') {
      if (result.source) throw new Error('--source may be supplied only once');
      result.source = args[++i];
      if (!result.source || !NAME.test(result.source)) throw new Error('missing or invalid kit source name');
    } else {
      result.rest.push(value === '-g' ? '--global' : value);
      if (value === '--global' || value === '-g') result.scope = 'global';
      else if (value === '--dry-run') result.readonly = true;
      else if (value === '--kit' || value === '--no-kit') {
        const kits = args[++i];
        if (!kits || kits.startsWith('--')) throw new Error(`missing kit ${value.slice(2)} value`);
        result.rest.push(kits);
      } else if (value === '--select' || value === '--follow') {
        const option = args[++i];
        if (!option || option.startsWith('--')) throw new Error(`missing kit ${value.slice(2)} value`);
        if (value === '--follow' && !HOSTS.includes(option)) throw new Error('invalid kit follow host');
        result.rest.push(option); result.selection = true;
      } else if (value === '--no-follow') result.selection = true;
      else if (!value.startsWith('-')) {
        if (positional) throw new Error('only one kit project is allowed');
        positional = true; result.project = path.resolve(value);
      } else if (!['--force', '--json', '--help', '-h'].includes(value)) throw new Error('unknown kit option');
    }
  }
  if (args.includes('--follow') && result.hosts?.length !== 1) throw new Error('--follow requires exactly one --target host');
  if (result.scope === 'global' && positional) throw new Error('--global cannot be combined with a repository path');
  return result;
}
const TIER_INSTALL = file => new Error(`tier-based zAgentKit install found at ${file}; uninstall it with zak 0.5.x (z-agent-kit 0.9.x), then install again`);
// The installer of the former single-source layout cannot be adopted: its lock or its source receipt is evidence.
function assertNoTierInstall(descriptor, env) {
  for (const name of LEGACY_LOCK_NAMES) {
    const file = path.join(descriptor.controlRoot, name);
    if (fs.lstatSync(file, { throwIfNoEntry: false })) throw TIER_INSTALL(file);
  }
  const old = legacyPin(descriptor, env);
  if (old) throw TIER_INSTALL(old);
}
// Path segments that the locks of the kit sources in this folder record. A z-* entry with one of these names is owned.
// A global lock records rules/<file>, and the host keeps those files in its own rules folder (z-rules on Codex).
function ownedNames(descriptor, env) {
  const owned = new Set();
  const dir = path.dirname(descriptor.lockPath);
  const rulesDir = descriptor.scope === 'global' ? globalTarget(descriptor.host, env, SOURCE_LOCK.exec(path.basename(descriptor.lockPath))[1]).rules : null;
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!SOURCE_LOCK.test(name)) continue;
    try {
      for (const rel of Object.keys(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).files)) {
        rel.split('/').forEach(part => owned.add(part));
        if (rulesDir && rel.startsWith('rules/')) owned.add(rulesDir);
      }
    } catch { /* an unreadable lock owns nothing; the kit reports it when it runs */ }
  }
  return owned;
}
// Uninstall removes owned files, not their parent directories. Empty trees do
// not establish ownership; files, links, and uninspectable trees still do.
function legacyContent(file, budget = { remaining: 4096 }, depth = 0) {
  if (depth > 64 || --budget.remaining < 0) return true;
  const entry = fs.lstatSync(file);
  if (!entry.isDirectory() || entry.isSymbolicLink()) return true;
  return fs.readdirSync(file).some(name => legacyContent(path.join(file, name), budget, depth + 1));
}
// A fresh install refuses z-* content that no source lock owns, and a lock of this source that has no receipt.
function assertUntouched(descriptor, env) {
  const owned = ownedNames(descriptor, env);
  let evidence = fs.existsSync(descriptor.lockPath);
  const roots = new Set([descriptor.controlRoot, descriptor.skillsRoot,
    ...['skills', 'rules', 'z-rules', 'agents'].map(rel => path.join(descriptor.controlRoot, rel))]);
  for (const root of roots) {
    const entry = fs.lstatSync(root, { throwIfNoEntry: false });
    if (!entry) continue;
    if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error('unsafe legacy target inspection');
    if (fs.readdirSync(root).some(name => /^z[-_]|^\.z-/.test(name) && !owned.has(name) && legacyContent(path.join(root, name)))) evidence = true;
  }
  if (evidence) throw new Error('untrusted legacy target; remove it with its original installer, review retained edits, then reinstall');
}
function chooseSource(sources, name) {
  if (name) {
    const found = sources.find(source => source.name === name);
    if (!found) throw new Error(`unknown kit source: ${name}`);
    return found;
  }
  if (sources.length === 1) return sources[0];
  throw new Error(`--source <name> is required with ${sources.length} kit sources (${sources.map(source => source.name).join(', ')})`);
}
async function kitLifecycle(operation, args, env = process.env, dependencies = {}) {
  if (!['install', 'update', 'check', 'uninstall'].includes(operation)) throw new Error('invalid kit lifecycle operation');
  const deps = { resolveTarget, kitSnapshot, pinnedSnapshot, runControlled,
    readPin, writePin, removePin, lockSources, selectInstalledTargets, finishKitSession,
    requireSources, localSource, ...dependencies };
  const parsed = targetArgs(args), readonly = parsed.readonly || operation === 'check';
  const operationFlags = { install: [], update: ['--update', '--force'], check: ['--check'], uninstall: ['--uninstall', '--force'] }[operation];
  let releaseLock, sessionStarted = false, sessionExit = 1;
  const visual = !args.includes("--json") && !!process.stdout.isTTY;
  let sources;
  try { sources = deps.requireSources(env); }
  catch (error) {
    // With no registered source nothing can be installed, so an update has nothing to do.
    if (error.code === 'NO_SOURCE' && operation === 'update' && !parsed.source) { ui.info('No installed kits to update', { plain: !visual }); return 0; }
    throw error;
  }
  const registered = chooseSource(sources, parsed.source), kitSource = registered.name;
  const descriptorFor = host => deps.resolveTarget({ host, scope: parsed.scope, project: parsed.project, env, source: kitSource });
  try {
    let hosts = parsed.hosts;
    if (!hosts && operation === 'update') {
      const installedHosts = () => HOSTS.filter(host => deps.readPin(descriptorFor(host), env)?.state === 'installed');
      let eligible = installedHosts();
      if (!eligible.length) { ui.info('No installed kits to update', { plain: !visual }); return 0; }
      if (!process.stdin.isTTY || !process.stdout.isTTY || args.includes('--json')) throw new Error('choose hosts with --target');
      if (!readonly) releaseLock = deps.lockSources(env);
      eligible = installedHosts();
      if (!eligible.length) { ui.info('No installed kits to update', { plain: !visual }); return 0; }
      const selection = await deps.selectInstalledTargets(eligible, { source: kitSource });
      if (selection.code) return selection.code;
      hosts = selection.targets;
      if (!hosts?.length || hosts.some(host => !eligible.includes(host))) throw new Error('invalid installed kit selection');
    } else {
      if (!readonly) releaseLock = deps.lockSources(env);
      if (!hosts) {
        if (!process.stdin.isTTY || !process.stdout.isTTY || args.includes('--json')) throw new Error('choose hosts with --target');
        const selection = await deps.selectInstalledTargets(HOSTS, { operation, source: kitSource });
        if (selection.code) return selection.code;
        hosts = selection.targets;
        if (!Array.isArray(hosts) || !hosts.length || new Set(hosts).size !== hosts.length ||
            hosts.some(host => !HOSTS.includes(host))) throw new Error('invalid kit selection');
        sessionStarted = visual;
      }
    }
    const notice = message => args.includes('--json') ? process.stderr.write(`${message}\n`) : ui.info(message, { plain: !visual });
    const entries = [];
    for (const hostEntry of withFollowers(hosts, descriptorFor, operation)) {
      const descriptor = descriptorFor(hostEntry.host);
      if (hostEntry.expanded && !deps.readPin(descriptor, env))
        notice(`zak kit (${hostEntry.host}): follows ${hostEntry.follow} but has no installed pin; skipped`);
      else entries.push({ ...hostEntry, descriptor });
    }
    const plans = entries.map(({ descriptor, follow, expanded }) => {
      assertNoTierInstall(descriptor, env);
      const pin = deps.readPin(descriptor, env);
      if (!pin) {
        if (operation !== 'install') throw new Error(`no installed kits from source ${kitSource} on ${descriptor.host}`);
        assertUntouched(descriptor, env);
      } else if (pin.state !== 'installed' && operation !== 'uninstall' && pin.operation !== operation)
        throw new Error('pending source operation must be resumed or uninstalled');
      const exact = !!pin && (pin.state !== 'installed' || operation === 'check' || operation === 'uninstall');
      return { descriptor, pin, exact, follow, expanded, source: exact ? pin.source : registeredSource(registered, deps.localSource) };
    });
    let exitCode = 0;
    for (const { descriptor, pin, exact, follow, expanded, source } of plans) {
      let handle;
      try {
        handle = exact ? deps.pinnedSnapshot(pin, env) : await deps.kitSnapshot(source, { readonly }, env);
        if (!args.includes('--json')) ui.info(`Kit source (${descriptor.host}, ${source.name}): local ${source.path} ${handle.snapshot.tag}`, { plain: !visual });
        const pending = { schema: 1, descriptor, source, snapshot: handle.snapshot, state: 'pending', operation };
        // --no-follow names the --target hosts only; a host added because it follows one of them keeps its link.
        const rest = expanded ? parsed.rest.filter(arg => arg !== '--no-follow') : parsed.rest;
        // A follower copies its source on update. On check it does too when its kit knows the flag, so an explicit tier
        // list on the source does not read as a link break. An older kit keeps today's check.
        const link = follow && !rest.some(arg => ['--follow', '--no-follow'].includes(arg)) &&
          (operation === 'update' || (operation === 'check' && supportsSelection(handle.pkg)));
        // The installer serves the one kit folder this source names; that name also names its lock.
        const forwarded = [...rest, ...(link ? ['--follow', follow] : []), '--source-name', source.name, '--target', descriptor.host,
          ...operationFlags.filter(flag => !rest.includes(flag))];
        if (follow && !args.includes('--json')) ui.info(`zak kit (${descriptor.host}): follows ${follow}`, { plain: !visual });
        if (forwarded.some(arg => SELECTION_FLAGS.includes(arg))) assertSelectionProtocol(handle.pkg, handle.snapshot.tag);
        sessionStarted = visual;
        const result = await deps.runControlled(handle.pkg, forwarded, { env, descriptor,
          onPrepare(actual) {
            if (pinKey(actual) !== pinKey(descriptor)) throw new Error('installer target mismatch');
            pending.descriptor = actual;
            if (!readonly) deps.writePin(pending, env);
          },
          onResult(packet) {
            if (readonly) return;
            const ok = packet.complete && packet.exitCode === 0;
            // A first install that failed before any lock of this source was written has nothing to resume or uninstall.
            if (operation === 'uninstall' && ok || operation === 'install' && !ok && !pin && !fs.existsSync(pending.descriptor.lockPath)) deps.removePin(descriptor, env);
            else deps.writePin({ ...pending, state: ok ? 'installed' :
              operation === 'uninstall' ? 'cleanup-required' : 'pending' }, env);
          } });
        const code = result.code || (!readonly && result.result?.complete === false ? 2 : 0);
        if (code === 1 || exitCode === 1) exitCode = 1;
        else if (code) exitCode = code;
      } catch (error) {
        const message = error.selectionProtocol ? error.message : 'source-bound operation failed; retained state must be inspected before retrying';
        ui.error(`zak kit (${descriptor.host}): ${message}`, { plain: !visual });
        exitCode = 1;
      } finally { handle?.cleanup(); }
    }
    sessionExit = exitCode;
    return exitCode;
  } catch (error) {
    if (!sessionStarted) throw error;
    ui.error(`zak: ${error.message}`);
    return 1;
  } finally {
    releaseLock?.();
    if (sessionStarted) deps.finishKitSession(sessionExit);
  }
}
module.exports = { kitLifecycle, targetArgs, HOSTS };
