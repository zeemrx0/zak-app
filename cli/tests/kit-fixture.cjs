const fs = require('node:fs');
const path = require('node:path');
// Writes a minimal kit repository: a versionless installer package with the control entry points, and one kit folder
// kits/<id> per kit id. Returns the repository root; each kit folder is a kit source named by its folder.
function writeKit(dir, { name = 'fixture-kit', protocol = 2, kits = ['general'], repository = `https://github.com/fixture/${name}.git` } = {}) {
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src/installer/cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, private: true, kitControlProtocol: protocol,
    kitSelectionProtocol: 2, repository: { url: repository } }));
  fs.writeFileSync(path.join(dir, 'scripts/ship-kit.cjs'), '// fixture');
  fs.writeFileSync(path.join(dir, 'src/installer/cli/kit-control.js'), '// fixture');
  for (const id of kits) writeKitFolder(path.join(dir, 'kits', id));
  return dir;
}
// One kit folder with resource folders under agents/: a skill folder with SKILL.md, a rule, or an agent file with a
// name in its frontmatter, per kind.
function writeKitFolder(dir, kinds = ['skills']) {
  const name = `z-${path.basename(dir)}`;
  for (const kind of kinds) {
    const root = path.join(dir, 'agents', kind);
    if (kind === 'skills') {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      fs.writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
    } else {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, `${name}.md`), kind === 'agents' ? `---\nname: ${name}\n---\n` : `# ${name}\n`);
    }
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const kitDir = (root, folder = 'general') => path.join(root, 'kits', folder);
module.exports = { writeKit, writeKitFolder, kitDir };
