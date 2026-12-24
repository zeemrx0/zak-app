const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture } = require('./helpers/resource-picker-sandbox.cjs');
for (const host of ['codex', 'claude']) {
  test(`${host}: concurrent selection change after restoration is not overwritten`, t => {
    const f = fixture(t);
    assert.equal(f.invoke(['--target', host], ['general/skills/z-ste']).status, 0);
    const script = path.join(f.base, 'stale-selection.cjs');
    const lockPath = path.join(f.project, '.' + host, 'zak-lock-z-agent-kit.json');
    const snapshot = path.join(f.base, 'concurrent-lock.bin');
    fs.writeFileSync(script, `const state=require(${JSON.stringify(path.join(f.root, 'src/kit-engine/shared/resource-selection-state'))});
const restore=state.restoreSelection;
state.restoreSelection=(args,root)=>{
 const captured=restore(args,root);
 const result=require('node:child_process').spawnSync(process.execPath,
 ['--require',${JSON.stringify(f.preload)},${JSON.stringify(path.join(__dirname, 'helpers/ship-kit.cjs'))},'--target',${JSON.stringify(host)}],
 {cwd:root,env:{...process.env,TEST_RESOURCES:JSON.stringify(['general/skills/z-codebase-memory'])},encoding:'utf8'});
 if(result.status!==0)throw new Error(result.stderr);
 const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(snapshot)},fs.readFileSync(${JSON.stringify(lockPath)}));
 return captured;
};`);
    const result = spawnSync(process.execPath, ['--require', script, path.join(__dirname, 'helpers/ship-kit.cjs'),
      '--target', host, '--update', '--json'], { cwd: f.project, env: f.env, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual(fs.readFileSync(lockPath), fs.readFileSync(snapshot));
    const skillRoot = path.join(f.project, host === 'codex' ? '.agents' : '.' + host, 'skills');
    assert.ok(fs.existsSync(path.join(skillRoot, 'z-codebase-memory/SKILL.md')));
    assert.equal(fs.existsSync(path.join(skillRoot, 'z-ste/SKILL.md')), false);
  });
}
