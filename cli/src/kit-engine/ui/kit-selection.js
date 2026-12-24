/** Inventory is supplied by the installer; this module owns only picker option validation. */
export function kitOptions(kits) {
  if (!Array.isArray(kits) || !kits.length) throw new TypeError("Available kits are required.");
  const options = kits.map((kit) => typeof kit === "string" ? { id: kit, label: kit } : kit);
  const ids = options.map((kit) => kit?.id);
  if (ids.some((id) => typeof id !== "string" || !id) || new Set(ids).size !== ids.length) {
    throw new TypeError("Kit ids must be unique non-empty strings.");
  }
  return options.map(({ id, label }) => ({ id, label: label || id }));
}
