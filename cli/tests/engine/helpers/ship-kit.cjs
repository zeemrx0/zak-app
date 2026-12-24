/**
 * Drives the engine from a test as a command: one runKitHost call for each --target host. zak itself runs one host
 * per call. The kit folders are the small kits under ../fixtures/kits, or those of a leading --kits-root <dir>.
 */
const path = require('node:path');
const { runKitHost, readKitInventory } = require('../../../src/kit-engine/run');
const { parseArgs } = require('../../../src/kit-engine/cli/ship-kit-cli');

async function main(argv) {
  let kitsRoot = path.resolve(__dirname, '../fixtures/kits');
  if (argv[0] === '--kits-root') [, kitsRoot, ...argv] = argv;
  let args;
  try { args = parseArgs(argv); } catch (error) { console.error(`ship-kit: ${error.message}`); return 1; }
  const options = { kitsRoot, source: args.sourceName };
  if (args.inventory) {
    try { console.log(JSON.stringify(readKitInventory({ ...options, args: argv }), null, 2)); return 0; }
    catch (error) { console.error(error.message); return 1; }
  }
  const at = argv.indexOf('--target');
  let exit = 0;
  for (const host of args.targets || [undefined]) {
    const one = at < 0 ? argv : [...argv.slice(0, at + 1), host, ...argv.slice(at + 2)];
    let code;
    try { ({ code } = await runKitHost({ ...options, args: one })); }
    catch { code = 1; } // runKitHost reported the failure
    if (code === 1 || exit === 1) exit = 1;
    else if (code) exit = code;
  }
  return exit;
}
main(process.argv.slice(2)).then(code => { process.exitCode = code; });
