const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function fixture() {
  const config = new Map([
    ['VOLUNTEER_CODE', 'fixture-volunteer'], ['COORDINATOR_CODE', 'fixture-staff'],
    ['BOARD_SETUP_CODE', 'fixture-board'], ['KIOSK_SETUP_CODE', 'fixture-kiosk'],
    ['MASTER_ID', 'fixture-master'], ['GOOGLE_CLIENT_ID', 'fixture-client'],
    ['DIRECTORY_KEY', 'fixture-directory']
  ]);
  const sheets = {
    Closures: [['Date', 'Holiday', 'Emailed'], ['2099-05-05', 'Weather', 'Private delivery info']],
    Supervisors: [['Day', 'Group', 'Supervisor'], ['Monday', 'Fixture Group', 'Fixture Supervisor']],
    Signups: [
      ['Timestamp', 'First Name', 'Last Name', 'Email', 'Phone number', 'Shift Date', 'Column 1', 'Column 2'],
      ['', 'Fixture Person', 'Sample', 'fixture@example.invalid', '2155550100', '2099-05-04', '', ''],
      ['', 'Cancelled', 'Sample', 'other@example.invalid', '', '2099-05-04', '', 'Cancelled']
    ],
    Administrators: [['Name', 'Google Email', 'Active'], ['Fixture Admin', 'admin@example.invalid', 'TRUE']]
  };
  const cache = new Map();
  const context = vm.createContext({
    Utilities: {
      DigestAlgorithm: { SHA_256:'sha256' },
      computeDigest: (algorithm, value) => createHash(algorithm).update(value).digest(),
      base64EncodeWebSafe: value => value.toString('base64url'),
      getUuid: randomUUID,
      formatDate: (date, timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(date)
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => config.get(key), setProperty: (key, value) => config.set(key, value),
      deleteProperty: key => config.delete(key)
    }) },
    CacheService: { getScriptCache: () => ({
      put: (key, value) => cache.set(key, value), get: key => cache.get(key), remove: key => cache.delete(key)
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { openById: id => {
      assert.equal(id, 'fixture-master');
      return { getSheetByName: name => ({
        getDataRange: () => ({ getDisplayValues: () => structuredClone(sheets[name]) })
      }) };
    } },
    UrlFetchApp: { fetch: url => {
      const details = url.startsWith('https://oauth2.googleapis.com/') ? { aud: 'fixture-client' } :
        url.startsWith('https://openidconnect.googleapis.com/') ? { email: 'admin@example.invalid', email_verified: true } : null;
      assert.ok(details, 'Fixture must not call a real form');
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(details) };
    } }
  });
  for (const file of ['Code.gs', 'Operations.gs', 'Closures.gs']) {
    vm.runInContext(readFileSync(join(__dirname, '../apps-script', file), 'utf8'), context, { filename: file });
  }
  return { dispatch: context.qfpDispatch_, config, sheets };
}

test('calendar redacts identities for the public and returns initials for volunteers', () => {
  const { dispatch } = fixture();
  const calendar = dispatch({ action: 'calendar' });
  assert.equal(calendar.roster, false);
  assert.equal(calendar.closures[0].join(' / '), '2099-05-05 / Weather');
  assert.doesNotMatch(JSON.stringify(calendar), /Private delivery info/);
  assert.equal(calendar.signups[1][1], '');
  assert.equal(calendar.supervisors[1][1], 'Group reservation');
  assert.doesNotMatch(JSON.stringify(calendar), /Fixture|example\.invalid|2155550100/);
  const { token } = dispatch({ action:'unlock', scope:'attendance', code:'fixture-volunteer' });
  const roster = dispatch({ action:'calendar', token });
  assert.equal(roster.signups[1][1], 'Fixture Person');
  assert.equal(roster.signups[1][2], 'S');
  assert.doesNotMatch(JSON.stringify(roster), /example\.invalid|2155550100/);
  dispatch({ action:'forget', token });
  assert.throws(() => dispatch({ action:'session', scope:'attendance', token }), /access code/);
});

test('board and coordinator authorization are separate from volunteer access', () => {
  const { dispatch } = fixture();
  const { token } = dispatch({ action:'unlock', scope:'board', code:'fixture-board' });
  assert.throws(() => dispatch({ action:'unlock', scope:'board', code:'fixture-board' }), /did not match/);
  assert.throws(() => dispatch({ action:'csv', scope:'board', sheet:'3407479', token }), /unavailable/);
  assert.throws(() => dispatch({ action:'session', scope:'attendance', token }), /access code/);
  const volunteer = dispatch({ action:'unlock', scope:'attendance', code:'fixture-volunteer' });
  assert.throws(() => dispatch({ action:'staffUnlock', token:volunteer.token, code:'fixture-volunteer' }), /did not match/);
  assert.equal(typeof dispatch({ action:'staffUnlock', code:'fixture-staff' }).token, 'string');
});

test('self-cancellation returns matching dates only and the write switch blocks form requests', () => {
  const { dispatch } = fixture();
  const { token } = dispatch({ action:'unlock', scope:'attendance', code:'fixture-volunteer' });
  const [person] = dispatch({ action:'ownShiftDirectory', token });
  assert.equal(person.n, 1);
  assert.doesNotMatch(JSON.stringify(person), /example\.invalid|2155550100/);
  assert.equal(dispatch({ action:'ownShifts', token, person:person.key, proof:'9999' }).length, 0);
  const [shift] = dispatch({ action:'ownShifts', token, person:person.key, proof:'0100' });
  assert.equal(shift.date, '2099-05-04');
  assert.throws(() => dispatch({ action:'cancelShift', token, person:person.key, proof:'0100', row:shift.row }), /read-only testing/);
  assert.throws(() => dispatch({ action:'attendanceWrite', token }), /read-only testing/);
  assert.throws(() => dispatch({ action:'signup' }), /read-only testing/);
});

test('an administrator is checked against the current allowlist on subsequent requests', () => {
  const { dispatch, sheets } = fixture();
  assert.equal(dispatch({ action:'adminSession', googleToken:'fixture-google' }).actor, 'admin@example.invalid');
  sheets.Administrators[1][2] = 'FALSE';
  assert.throws(() => dispatch({ action:'adminRead', googleToken:'fixture-google', task:'scheduling' }), /active administrator/);
});

test('closure preview is read-only and sending requires a fresh preview and explicit enablement', () => {
  const script = readFileSync(join(__dirname, '../apps-script/Closures.gs'), 'utf8');
  const rows = [[new Date('2030-02-10T00:00:00Z'), 'Snow', '']];
  const audits = [];
  const sends = [];
  const config = new Map([['CLOSURE_INTEGRATION', 'ready']]);
  let groups = [{ email: 'fixture@example.invalid', roles: ['Shift'] }];
  const sheet = {
    getParent: () => ({ getSpreadsheetTimeZone: () => 'UTC' }),
    getLastRow: () => rows.length + 1,
    getDataRange: () => ({ getValues: () => [[], ...rows] }),
    getRange: (row, column) => ({
      getValue: () => rows[row - 2][column - 1],
      getDisplayValue: () => rows[row - 2][column - 1],
      getValues: () => [rows[row - 2]],
      getDisplayValues: () => [rows[row - 2].map(String)],
      getFormulas: () => [['', '', '']],
      setValues: ([values]) => rows[row - 2].splice(0, 2, ...values)
    })
  };
  const context = vm.createContext({
    Date, Utilities: {
      parseDate: key => new Date(key + 'T00:00:00Z'),
      formatDate: date => date.toISOString().slice(0, 10),
      getUuid: randomUUID
    },
    qfpProperties_: () => ({ getProperty: key => config.get(key), setProperty: (key, value) => config.set(key, value) }),
    qfpTask_: () => ({ valid: true, sheet }),
    qfpCellValue_: value => value,
    qfpFail_: (_, message) => { throw new Error(message); },
    qfpDigest_: value => createHash('sha256').update(value).digest('hex'),
    qfpWithLock_: fn => fn(),
    qfpOpsSheet_: () => ({}),
    qfpAudit_: (...args) => audits.push(args),
    closureRecipients_: () => groups,
    closureGroup_: list => ({ groups: list, noEmail: [] }),
    closureProcessRow_: (_, row, who) => {
      sends.push(who);
      rows[row - 2][2] = 'Emailed 1';
    }
  });
  vm.runInContext(script, context);
  const request = {
    row: 2, date: '2030-02-10', reason: 'Ice',
    version: context.qfpDigest_(JSON.stringify(rows[0].map(String)))
  };
  const reviewed = context.qfpClosurePreview_(request);
  assert.equal(rows[0][1], 'Snow');
  assert.equal(audits.length, 0);
  assert.equal(sends.length, 0);
  assert.throws(() => context.qfpClosureSave_({ ...request, confirmation: reviewed.confirmation }), /disabled/);
  config.set('ENABLE_CLOSURE_EMAILS', 'true');
  groups = [{ email: 'another@example.invalid', roles: ['Shift'] }];
  assert.throws(() => context.qfpClosureSave_({ ...request, confirmation: reviewed.confirmation }), /recipients changed/);
  const fresh = context.qfpClosurePreview_(request);
  assert.equal(context.qfpClosureSave_({ ...request, confirmation: fresh.confirmation }).notification, 'Emailed 1');
  assert.equal(sends.length, 1);
  assert.equal(sends[0].groups[0].email, 'another@example.invalid');
  assert.throws(() => context.qfpClosurePreview_({
    ...request, version: context.qfpDigest_(JSON.stringify(rows[0].map(String)))
  }), /notification history/);
});
