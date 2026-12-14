const assert = require('node:assert/strict');
const test = require('node:test');
const { createStagingRuntime } = require('./staging-runtime.cjs');

test('coordinator previews a closure, confirms it, and the public calendar reflects save and removal', () => {
  const stage = createStagingRuntime();
  const post = (action, fields = {}) => stage.post({ action, googleToken: 'staging-test', ...fields });
  const draft = { row: null, date: stage.date, reason: 'Weather closure' };
  assert.equal(stage.post({ action: 'closureSave', ...draft }).code, 'google');
  const preview = post('closurePreview', draft);
  assert.equal(preview.ok, true);
  assert.equal(preview.data.groups.length, 1);
  assert.equal(preview.data.noEmail.length, 1);
  assert.equal(stage.outbox.length, 0);
  assert.deepEqual(stage.post({ action: 'calendar' }).data.closures, []);

  const save = post('closureSave', { ...draft, confirmation: preview.data.confirmation });
  assert.equal(save.ok, true);
  assert.equal(stage.outbox.length, 1);
  assert.deepEqual(stage.post({ action: 'calendar' }).data.closures, [[stage.date, draft.reason]]);
  assert.equal(post('closureSave', { ...draft, confirmation: preview.data.confirmation }).ok, false);
  const [closure] = post('adminRead', { task: 'closures' }).data.rows;
  assert.equal(post('closureSave', { ...draft, row: closure.row, version: closure.version, remove: true }).ok, true);
  assert.deepEqual(stage.post({ action: 'calendar' }).data.closures, []);
  assert.equal(stage.outbox.length, 1);
  assert.equal(post('adminRead', { task: 'history' }).data.rows[0].values[3], 'Closure removed');
});

test('menu edits save, reject stale updates, and can be undone from activity history', () => {
  const stage = createStagingRuntime();
  const post = (action, fields) => stage.post({ action, googleToken: 'staging-test', ...fields });
  const [menu] = post('adminRead', { task: 'menu' }).data.rows;
  const change = { task: 'menu', row: menu.row, version: menu.version, changes: { 2: 'Pears' } };
  assert.equal(post('adminSave', change).ok, true);
  assert.equal(post('adminRead', { task: 'menu' }).data.rows[0].values[2], 'Pears');
  assert.equal(post('adminSave', change).code, 'changed');
  const [saved] = post('adminRead', { task: 'history' }).data.rows;
  assert.equal(post('adminUndo', { id: saved.id }).ok, true);
  assert.equal(post('adminRead', { task: 'menu' }).data.rows[0].values[2], menu.values[2]);
});

test('directory updates validate contact details and protect other volunteer columns', () => {
  const stage = createStagingRuntime();
  const post = (action, fields) => stage.post({ action, googleToken: 'staging-test', task: 'directory', ...fields });
  const [volunteer] = post('adminRead').data.rows;
  const change = { row: volunteer.row, version: volunteer.version };
  assert.equal(post('adminSave', { ...change, changes: { 0: 'Renamed' } }).code, 'protected');
  assert.equal(post('adminSave', { ...change, changes: { 4: 'invalid' } }).code, 'email');
  assert.equal(post('adminSave', { ...change, changes: { 3: '215-555-0101', 4: 'changed@example.invalid' } }).ok, true);
  assert.deepEqual(post('adminRead').data.rows[0].values, ['Avery', 'Example', '', '215-555-0101', 'changed@example.invalid']);
});
