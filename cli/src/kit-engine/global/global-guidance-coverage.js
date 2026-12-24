/** Source-verified hook-context coverage for inherited global guidance. */
const { hashBytes } = require("../core/install-lock");
const { HOOK_EVENTS, hookRels, isSigned, isOwnedHandler } = require("../hosts/shared/codex-hook-assets");
const { ownedEvents } = require("../hosts/shared/hooks-json-edit");

/** Whether the global hook can run: a kit-signed script and an owned handler for every event in hooks.json. */
function hookDelivers(rels, capture) {
  const registration = capture(rels.hooksJson);
  try {
    return isSigned(capture(rels.script), "script") && !!registration &&
      ownedEvents(registration.toString("utf8"), HOOK_EVENTS, isOwnedHandler).length === HOOK_EVENTS.length;
  } catch { return false; }
}
function verifyGuidance({ target, prior, expected, capture, issues }) {
  // Claude loads each user rule natively; the per-kit rule hashes already prove coverage.
  if (target.name === "claude") return;
  const rels = hookRels(target), rel = rels.context;
  const bytes = capture(rel), wanted = expected.files[rel];
  // A source with no rules has no context file, so there is nothing to cover.
  if (!wanted && !bytes && !prior.hooks?.context) return;
  if (!bytes || !prior.hooks?.context || !wanted || hashBytes(bytes) !== wanted.hash || !hookDelivers(rels, capture))
    issues.push("global startup coverage is missing or edited");
}
module.exports = { verifyGuidance };
