/** Pure searchable tree state shared by the terminal picker and behavioral tests. */
const { closeResources } = require('../shared/resource-selection');
function createTree(inventory, initial = [], kits = [], flat = false, dependencyInventory = inventory) {
  const nodes = [{ id: '*', label: 'Select All', parent: null, depth: 0 }];
  const order = [...new Set([...kits.map(kit => kit.id || kit), ...inventory.map(item => item.kit)])];
  if (flat) nodes.push(...inventory.map(item => ({ ...item, parent: "*", depth: 0, leaf: true })));
  for (const kit of flat ? [] : order) {
    if (!inventory.some(item => item.kit === kit)) continue;
    nodes.push({ id: kit, label: kit, parent: '*', depth: 0 });
    for (const category of ['skills', 'rules', 'agents']) {
      const items = inventory.filter(item => item.kit === kit && item.category === category);
      if (!items.length) continue;
      const parent = `${kit}/${category}`;
      nodes.push({ id: parent, label: category, parent: kit, depth: 1 });
      nodes.push(...items.map(item => ({ ...item, parent, depth: 2, leaf: true })));
    }
  }
  const selected = new Set(closeResources(initial, dependencyInventory));
  return { nodes, inventory, dependencyInventory, explicit: new Set(initial), selected,
    expanded: new Set(), query: '', focus: '*', notice: '' };
}
function descendants(tree, id) {
  return tree.nodes.filter(node => node.leaf && (id === '*' || node.id.startsWith(id + '/') || node.id === id));
}
function visibleNodes(tree) {
  const query = tree.query.toLowerCase();
  const matches = new Set(tree.nodes.filter(node => node.leaf &&
    `${node.label} ${node.id}`.toLowerCase().includes(query)).map(node => node.id));
  return tree.nodes.filter(node => {
    if (node.id === '*') return true;
    if (query) return node.leaf ? matches.has(node.id)
      : [...matches].some(id => id.startsWith(node.id + '/'));
    let parent = node.parent;
    while (parent && parent !== '*') {
      if (!tree.expanded.has(parent)) return false;
      parent = tree.nodes.find(entry => entry.id === parent)?.parent;
    }
    return true;
  });
}
function marker(tree, node) {
  const items = descendants(tree, node.id);
  const count = items.filter(item => tree.selected.has(item.id)).length;
  return count === 0 ? '○' : count === items.length ? '●' : '◐';
}
function handleKey(tree, text, key = {}) {
  const visible = visibleNodes(tree);
  let index = Math.max(0, visible.findIndex(node => node.id === tree.focus));
  const node = visible[index];
  tree.focus = node.id;
  tree.notice = '';
  if (key.ctrl && key.name === 'c') return 'cancel';
  if (key.name === 'escape') {
    if (!tree.query) return 'cancel';
    tree.query = '';
  } else if (key.name === 'return') {
    if (tree.selected.size) return 'submit';
    tree.notice = 'Select at least one item.';
  } else if (key.name === 'up' || key.name === 'down') {
    index = Math.max(0, Math.min(visible.length - 1, index + (key.name === 'up' ? -1 : 1)));
    tree.focus = visible[index].id;
  } else if (key.name === 'right' && !node.leaf && node.id !== '*') {
    tree.expanded.add(node.id);
    tree.focus = visibleNodes(tree).find(entry => entry.parent === node.id)?.id || node.id;
  } else if (key.name === 'left') {
    if (tree.expanded.has(node.id) && !node.leaf) tree.expanded.delete(node.id);
    else if (node.parent && node.parent !== '*') {
      tree.focus = node.parent;
      tree.expanded.delete(node.parent);
    }
  } else if (key.name === 'space' || text === ' ') {
    const items = descendants(tree, node.id);
    const remove = items.every(item => tree.selected.has(item.id));
    if (remove) {
      const removed = new Set(items.map(item => item.id));
      for (const root of tree.explicit)
        if (closeResources([root], tree.dependencyInventory).some(id => removed.has(id))) tree.explicit.delete(root);
    } else {
      for (const item of items) tree.explicit.add(item.id);
    }
    const before = new Set(tree.selected);
    tree.selected = new Set(closeResources([...tree.explicit], tree.dependencyInventory));
    const added = [...tree.selected].filter(id => !before.has(id) && !tree.explicit.has(id));
    if (added.length) tree.notice = `Required items included: ${added.map(id => id.split('/').pop()).join(', ')}`;
  } else if (key.name === 'backspace') tree.query = tree.query.slice(0, -1);
  else if (!key.ctrl && !key.meta && text && !/[\x00-\x1f\x7f]/.test(text)) tree.query += text;
  if (!visibleNodes(tree).some(entry => entry.id === tree.focus)) tree.focus = '*';
  return 'continue';
}
module.exports = { createTree, descendants, visibleNodes, marker, handleKey };
