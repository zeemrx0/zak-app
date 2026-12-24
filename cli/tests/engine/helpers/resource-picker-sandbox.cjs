const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '../../..');
function fixture(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'z-resource-picker-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home'), project = path.join(base, 'project');
  fs.mkdirSync(home); fs.mkdirSync(project);
  const preload = path.join(base, 'select-resources.cjs');
  fs.writeFileSync(preload, `Object.defineProperty(process.stdin,'isTTY',{value:true});
Object.defineProperty(process.stdout,'isTTY',{value:true});
const file=${JSON.stringify(path.join(ROOT, 'dist/installer/update-picker.cjs'))};
require.cache[file]={id:file,filename:file,loaded:true,exports:{
beginSession:()=>{},finishSession:()=>{},reportError:()=>{},
selectResources:async()=>JSON.parse(process.env.TEST_RESOURCES),renderResults:async()=>{}}};`);
  const env = { PATH: process.env.PATH, HOME: home };
  function invoke(args, resources, extraPreload) {
    const flags = resources === undefined ? [] : ['--require', preload];
    if (extraPreload) flags.push('--require', extraPreload);
    return spawnSync(process.execPath, [...flags, path.join(__dirname, 'ship-kit.cjs'), ...args], {
      cwd: project, env: { ...env, ...(resources === undefined ? {} : { TEST_RESOURCES: JSON.stringify(resources) }) },
      encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024,
    });
  }
  return { base, home, project, env, invoke, preload, root: ROOT };
}
module.exports = { fixture };
