import { clean, HOST_LABELS } from './ui-session.jsx';
import { createTree, descendants, visibleNodes, marker, handleKey } from './resource-tree.js';
import { renderCheckboxTree, promptCheckboxTree } from '../../zak/ui/checkbox-tree.js';
const adapter = { descendants, visibleNodes, marker, handleKey };
export function renderTree(tree, message, rows, columns, colors) {
  return renderCheckboxTree(tree, message, rows, columns, colors, adapter);
}
export async function promptTree({ inventory, dependencyInventory = inventory, initial = [], kits = [], flat = false, ...prompt }) {
  const tree = createTree(inventory, initial, kits, flat, dependencyInventory);
  const result = await promptCheckboxTree({ ...prompt, tree, adapter });
  return result === null ? null : result.sort();
}
export async function selectResources({ inventory, dependencyInventory = inventory, kits, targets, scope, operation, installedResources }) {
  const initial = installedResources ?? [];
  return promptTree({ inventory, dependencyInventory, initial, kits,
    message: clean(`${targets.map(target => HOST_LABELS[target] || target).join(', ')}: select skills, rules and agents · ${operation} · ${scope}`) });
}
