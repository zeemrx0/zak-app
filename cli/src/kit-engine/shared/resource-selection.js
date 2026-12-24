/** Canonical selectable resources; skills always include their complete bundle. */
const fs = require('node:fs');
const { ITEM_NAME } = require('../../shared/kit-layout');
const ID = new RegExp(`^[a-z][a-z0-9-]*/(skills|rules|agents)/${ITEM_NAME.source.slice(1)}`);
function normalizeResources(ids) {
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !ID.test(id)))
    throw new Error('invalid resource selection');
  return [...new Set(ids)].sort();
}
function reconcileResources(ids, inventory) {
  const available = new Set(inventory.map(item => item.id));
  return normalizeResources(ids).filter(id => available.has(id));
}
function resourceId(rel, kit) {
  if (!kit) return null;
  const parts = rel.split('/');
  return `${kit}/${parts[0]}/${parts[1]}`;
}
function resourceInventory(source) {
  const entries = new Map();
  for (const [rel, meta] of Object.entries(source)) {
    const id = resourceId(rel, meta.kit);
    if (!id) continue;
    if (!entries.has(id)) entries.set(id, { id, kit: meta.kit, category: rel.split('/')[0],
      label: rel.split('/')[1].replace(/\.md$/, ''), files: [], requires: [] });
    entries.get(id).files.push(rel);
  }
  const refs = new Map();
  for (const item of entries.values()) refs.set(`${item.category}/${item.files[0].split('/')[1]}`, item.id);
  for (const item of entries.values()) {
    const needed = new Set();
    for (const rel of item.files.filter(file => file.endsWith('.md'))) {
      const text = fs.readFileSync(source[rel].srcAbs, 'utf8');
      for (const match of text.matchAll(/\b(skill|rule):\/\/([A-Za-z0-9_][\w.-]*)/g)) {
        const category = match[1] === 'skill' ? 'skills' : 'rules';
        const find = name => category === 'skills' ? refs.get(`skills/${name}`)
          : refs.get(`rules/${name}.md`) || refs.get(`rules/${name}`);
        // The exact name wins over the same name with its sentence dots stripped.
        const dependency = find(match[2]) || find(match[2].replace(/(?<!\.)\.+$/, ''));
        if (!dependency || dependency === item.id) continue;
        // Cross-kit references are conditional; kits stay independent.
        if (entries.get(dependency).kit !== item.kit) continue;
        needed.add(dependency);
      }
    }
    item.requires = [...needed].sort();
  }
  return [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
}
function closeResources(ids, inventory) {
  const available = new Map(inventory.map(item => [item.id, item]));
  const selected = new Set();
  function add(id) {
    if (!available.has(id)) throw new Error(`unknown resource: ${id}`);
    if (selected.has(id)) return;
    selected.add(id);
    for (const dependency of available.get(id).requires || []) add(dependency);
  }
  if (!Array.isArray(ids) || ids.some(id => typeof id !== "string")) throw new Error("invalid resource selection");
  for (const id of ids) add(id);
  return [...selected].sort();
}
function filterResources(source, ids) {
  if (ids === undefined) return source;
  const selected = new Set(closeResources(normalizeResources(ids), resourceInventory(source)));
  return Object.fromEntries(Object.entries(source).filter(([rel, meta]) =>
    !meta.kit || selected.has(resourceId(rel, meta.kit))));
}
module.exports = { normalizeResources, reconcileResources, resourceId, resourceInventory, closeResources, filterResources };
