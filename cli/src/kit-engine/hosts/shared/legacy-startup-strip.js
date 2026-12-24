/** Removal of the kit's own startup span that earlier installers wrote into AGENTS.md, proven by the lock's recorded hash. */
const { hashBytes } = require("../../core/install-lock");
const BOM = Buffer.from([239, 187, 191]);
const NEWLINE = 10;

const positions = (bytes, token) => {
  const found = [];
  for (let at = bytes.indexOf(token); at !== -1; at = bytes.indexOf(token, at + 1)) found.push(at);
  return found;
};

/**
 * Remove the span between the exact markers `<!-- name:begin -->` and `<!-- name:end -->` (with the newline after the
 * end marker), but only when those bytes hash to the value the installer recorded for it. Missing, repeated or
 * misplaced markers and a different hash leave every byte untouched and report a problem.
 * @returns {{ bytes: Buffer, removed: boolean, problem: string|null, missing?: boolean }} `missing` marks a span that is not in the file at all
 */
function stripSpan(bytes, name, hash) {
  const begin = `<!-- ${name}:begin -->`, end = `<!-- ${name}:end -->`;
  const refuse = (problem, missing = false) => ({ bytes, removed: false, problem, missing });
  const [starts, ends] = [positions(bytes, begin), positions(bytes, end)];
  if (!starts.length && !ends.length) return refuse(`no ${name} markers were found`, true);
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) return refuse(`the ${name} markers are unpaired or repeated`);
  const start = starts[0], finish = ends[0] + end.length + 1;
  const atLineStart = start === 0 || (start === BOM.length && bytes.subarray(0, 3).equals(BOM)) || bytes[start - 1] === NEWLINE;
  if (!atLineStart) return refuse(`the ${name} begin marker is not at the start of a line`);
  if (hashBytes(bytes.subarray(start, finish)) !== hash) return refuse(`the ${name} span differs from the bytes the installer recorded`);
  return { bytes: Buffer.concat([bytes.subarray(0, start), bytes.subarray(finish)]), removed: true, problem: null, missing: false };
}

module.exports = { stripSpan };
