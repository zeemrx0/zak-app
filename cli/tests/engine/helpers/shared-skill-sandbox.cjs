const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { globalTarget } = require('../../../src/kit-engine/global/global-targets');
const { destination } = require('../../../src/kit-engine/hosts/shared/host-install-safety');
const { snapshot } = require('./host-sandbox.cjs');
const ROOT = path.resolve(__dirname, '../../..');
function sandbox(t, name = 'claude') {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'z-shared-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home'), project = path.join(base, 'project');
  fs.mkdirSync(home); fs.mkdirSync(project);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TZ: 'Asia/Saigon', LANG: 'en_US.UTF-8' };
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR']) delete env[key];
  const target = globalTarget(name, env);
  function run(global, kits, flags = []) {
    return spawnSync(process.execPath, [path.join(__dirname, 'ship-kit.cjs'),
      ...(global ? ['--global'] : [project]), '--target', name, '--json',
      ...(kits ? ['--kit', kits, ...(global ? [] : ['--no-kit', 'general'])] : []), ...flags],
    { cwd: project, env, encoding: 'utf8', timeout: 30000 });
  }
  const globalFile = rel => destination(target.rootDir, target, rel, true);
  const localFile = rel => path.join(project,
    name === 'codex' && rel.startsWith('skills/') ? '.agents' : '.' + name, rel);
  const localLock = path.join(project, '.' + name, 'zak-lock-z-agent-kit.json');
  const lockFile = globalFile(target.lock);
  const data = global => JSON.parse(fs.readFileSync(global ? lockFile : localLock));
  return { base, home, project, env, target, run, globalFile, localFile, lockFile, localLock, data };
}
module.exports = { ROOT, sandbox, snapshot };
