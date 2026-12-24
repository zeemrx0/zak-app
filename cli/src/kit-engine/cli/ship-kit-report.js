/** Synchronous lifecycle delivery; legacy JSON is separate from display data. */
function writeReport(packet) {
  if (packet.json !== undefined) console.log(JSON.stringify(packet.json, null, 2));
  else for (const line of packet.text) console.log(line);
  for (const line of packet.errors) console.error(line);
}

function emit(args, json, textLines, view, errorLines = []) {
  const packet = { json, text: textLines, errors: errorLines, view };
  if (args.report) args.report(packet);
  else writeReport(packet);
}

module.exports = { emit, writeReport };
