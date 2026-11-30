const fs = require('node:fs');
const path = require('node:path');
// Writes a minimal kit repository: an installer package with the control entry points, and one kit folder
// kits/<id> with z-kit.json per kit id. Returns the repository root; each kit folder is a kit source.
function writeKit(dir, { name = 'fixture-kit', version = '1.2.0', protocol = 2, kits = ['general'], repository = `https://github.com/fixture/${name}.git` } = {}) {
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src/installer/cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version, kitControlProtocol: protocol,
    kitSelectionProtocol: 2, repository: { url: repository } }));
  fs.writeFileSync(path.join(dir, 'scripts/ship-kit.cjs'), '// fixture');
  fs.writeFileSync(path.join(dir, 'src/installer/cli/kit-control.js'), '// fixture');
  for (const id of kits) writeKitFolder(path.join(dir, 'kits', id), id);
  return dir;
}
// One kit folder whose z-kit.json declares `id`; the folder name may differ.
function writeKitFolder(dir, id, extra = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'z-kit.json'), JSON.stringify({ schema: 1, id, name: `${id} kit`, description: `${id} description`, ...extra }));
  return dir;
}
const kitDir = (root, folder = 'general') => path.join(root, 'kits', folder);
module.exports = { writeKit, writeKitFolder, kitDir };
