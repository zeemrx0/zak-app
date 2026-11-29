const fs = require('node:fs');
const path = require('node:path');
// Writes a minimal kit source folder: a package, the control entry points and kits/<id>/kit.json entries.
function writeKit(dir, { name = 'fixture-kit', version = '1.2.0', protocol = 2, kits = ['general'], repository = `https://github.com/fixture/${name}.git` } = {}) {
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src/installer/cli'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version, kitControlProtocol: protocol,
    kitSelectionProtocol: 2, repository: { url: repository } }));
  fs.writeFileSync(path.join(dir, 'scripts/ship-kit.cjs'), '// fixture');
  fs.writeFileSync(path.join(dir, 'src/installer/cli/kit-control.js'), '// fixture');
  for (const id of kits) {
    fs.mkdirSync(path.join(dir, 'kits', id), { recursive: true });
    fs.writeFileSync(path.join(dir, 'kits', id, 'kit.json'), JSON.stringify({ schema: 1, name: `${id} kit`, description: `${id} description` }));
  }
  return dir;
}
module.exports = { writeKit };
