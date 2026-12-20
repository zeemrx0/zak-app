const test = require('node:test');
const assert = require('node:assert/strict');
const toolbar = require('../ui/models-toolbar.js');
const review = require('../ui/models-review.js');
test('net review counts profile renames, activation, groups and duplicates', () => {
  const base = { activeProfile: 'A', profiles: { A: { aliases: { agent: { model: 'x' } } }, B: { aliases: {} } }, groups: { items: [{ id: 'g', name: 'Group' }], membership: {} } };
  const renamed = structuredClone(base); renamed.profiles.C = renamed.profiles.A; delete renamed.profiles.A; renamed.activeProfile = 'C';
  assert.equal(review.changeCount(base, renamed, [{ op: 'renameProfile', profile: 'A', name: 'C' }]), 1);
  assert.equal(review.changeCount(base, base, [{ op: 'setActiveProfile', profile: 'B' }, { op: 'setActiveProfile', profile: 'A' }]), 0);
  const group = structuredClone(base); group.groups.items[0].name = 'New'; assert.equal(review.changeCount(base, group), 1);
  const duplicate = structuredClone(base); duplicate.profiles.C = structuredClone(base.profiles.A); assert.equal(review.changeCount(base, duplicate, [{ op: 'duplicateProfile', from: 'A', name: 'C' }]), 1);
});
test('joint pane constraint preserves the table on drag, restore and resize', () => {
  for (const [windowWidth, sidebar, inspector, preferred] of [[860,400,300,'sidebar'], [860,400,560,'inspector'], [1000,350,500,'inspector'], [860,220,300,'inspector']]) {
    const result = toolbar.paneWidths(windowWidth, sidebar, inspector, preferred);
    assert.ok(windowWidth - result.sidebar - result.inspector >= 396);
    assert.ok(result.sidebar >= 160 && result.inspector >= 240);
  }
});
test('group counts and action availability reflect current state', () => {
  assert.equal(toolbar.groupCount(1, 15), '1 of 15');
  assert.equal(toolbar.groupCount(15, 15), '15');
  assert.deepEqual(toolbar.menuRules('A', 'A', 1, null, 0), { activeDisabled: true, deleteDisabled: true, pasteDisabled: true, groupChainDisabled: true });
  assert.deepEqual(toolbar.menuRules('A', 'B', 2, [], 1), { activeDisabled: false, deleteDisabled: false, pasteDisabled: false, groupChainDisabled: false });
});
test('menu placement stays inside the viewport', () => {
  assert.deepEqual(toolbar.clampMenu(790, 590, 200, 150, 800, 600), { x: 600, y: 450 });
  assert.deepEqual(toolbar.clampMenu(-2, -1, 900, 700, 800, 600), { x: 0, y: 0 });
});

test('new profile selection preserves the viewed profile on cancel', () => {
  const profiles = ['Default', 'Work'];
  const result = toolbar.profileSelection(toolbar.newProfileValue, 'Default', profiles);
  assert.deepEqual(result, { profile: 'Default', create: true });
  assert.equal(profiles.includes(toolbar.newProfileValue), false);
  assert.equal(toolbar.validProfileName(toolbar.newProfileValue, profiles), false);
  assert.deepEqual(toolbar.profileSelection('Work', result.profile, profiles), { profile: 'Work', create: false });
  assert.equal(toolbar.validProfileName('default', profiles), false);
  assert.equal(toolbar.validProfileName('New profile', profiles), true);
});

test('group operations validate names and preserve selection', () => {
  const groups = [{ id: 'a', name: 'Agent Kit' }, { id: 'other', name: 'Other' }, { id: 'z', name: 'Z' }];
  assert.equal(toolbar.groupDestination(groups, 'a'), 'other');
  assert.equal(toolbar.groupDestination(groups.filter(g => g.id !== 'other'), 'a'), 'z');
  assert.deepEqual(toolbar.groupNameOp(groups, null, ' New Group '), { op: 'addGroup', id: 'new-group', name: 'New Group' });
  assert.deepEqual(toolbar.groupNameOp(groups, 'a', 'Renamed'), { op: 'renameGroup', id: 'a', name: 'Renamed' });
  assert.equal(toolbar.groupNameOp(groups, null, 'other'), null);
  assert.equal(toolbar.groupNameOp(groups, 'a', '  '), null);
  assert.equal(toolbar.groupNameOp(groups, null, 'bad/name'), null);
  assert.deepEqual(toolbar.groupDeleteOp(groups, 'a', 'other'), { op: 'deleteGroup', id: 'a', moveTo: 'other' });
  assert.equal(toolbar.groupDeleteOp(groups, 'a', 'a'), null);
  assert.equal(toolbar.groupSelectionAfterDelete(groups, 'a'), 'other');
  assert.equal(toolbar.groupSelectionAfterDelete(groups, 'z'), 'other');
});

test("profile row rules use the target and distinguish activation labels", () => {
  assert.deepEqual(toolbar.profileOp("active", "other"), { op: "setActiveProfile", profile: "other" });
  assert.deepEqual(toolbar.profileOp("duplicate", "other", "copy"), { op: "duplicateProfile", from: "other", name: "copy" });
  assert.deepEqual(toolbar.profileOp("rename", "other", "new"), { op: "renameProfile", profile: "other", name: "new" });
  assert.deepEqual(toolbar.profileOp("delete", "other"), { op: "deleteProfile", profile: "other" });
  assert.deepEqual(toolbar.profileRules("other", "active", "pending", 2), { activeDisabled: false, deleteDisabled: false });
  assert.equal(toolbar.profileRules("active", "active", "pending", 2).activeDisabled, true);
  assert.equal(toolbar.profileRules("pending", "active", "pending", 2).activeDisabled, true);
  assert.equal(toolbar.profileRules("other", "active", "pending", 1).deleteDisabled, true);
  assert.deepEqual(toolbar.profileRows({ Default: {}, Zebra: {}, Alpha: {} }, "Default", "Zebra", "Alpha"), [
    { name: "Default", active: true, pendingActive: false, viewed: false, accessibleName: "Default, active" },
    { name: "Zebra", active: false, pendingActive: true, viewed: false, accessibleName: "Zebra, active after save" },
    { name: "Alpha", active: false, pendingActive: false, viewed: true, accessibleName: "Alpha" },
  ]);
  assert.equal(toolbar.profileRows({ Default: {} }, "Default", "Default", "Default")[0].pendingActive, false);
});

test('profile rows preserve configuration order and expose activation state', () => {
  const rows = toolbar.profileRows({ Default: {}, Work: {}, Alpha: {} }, 'Default', 'Work', 'Work');
  assert.deepEqual(rows.map(row => row.name), ['Default', 'Work', 'Alpha']);
  assert.equal(rows[0].accessibleName, 'Default, active');
  assert.equal(rows[1].accessibleName, 'Work, active after save');
  assert.equal(rows[1].viewed, true);
  assert.equal(rows[2].accessibleName, 'Alpha');
});
