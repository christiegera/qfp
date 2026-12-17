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
    Volunteers: [['Directory'], ['First Name', 'Last Name', 'Home Phone', 'Cell Phone', 'Email'],
      ['Fixture Person', 'Sample', '', '215-555-0100', 'fixture@example.invalid']],
    Administrators: [['Name', 'Google Email', 'Active'], ['Fixture Admin', 'admin@example.invalid', 'TRUE']]
  };
  const cache = new Map();
  const submissions = [];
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
    UrlFetchApp: { fetch: (url, options) => {
      if (url === 'https://docs.google.com/forms/d/e/fixture/formResponse') {
        submissions.push(options.payload);
        return { getResponseCode: () => 200 };
      }
      const details = url.startsWith('https://oauth2.googleapis.com/') ? { aud: 'fixture-client' } :
        url.startsWith('https://openidconnect.googleapis.com/') ? { email: 'admin@example.invalid', email_verified: true } : null;
      assert.ok(details, 'Fixture must not call a real form');
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(details) };
    } }
  });
  for (const file of ['Code.gs']) {
    vm.runInContext(readFileSync(join(__dirname, '../apps-script', file), 'utf8'), context, { filename: file });
  }
  context.qfpPrivateHandbook_ = () => ({ contacts: "Fictional contact details" });
  return { dispatch: context.qfpDispatch_, config, sheets, submissions };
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
  const kiosk = dispatch({ action:'unlock', scope:'attendance', code:'fixture-kiosk' });
  assert.throws(() => dispatch({ action:'attendanceWrite', token:kiosk.token }), /read-only testing/);
  assert.throws(() => dispatch({ action:'signup' }), /read-only testing/);
});

test('public visitors and board devices cannot access restricted handbook content', () => {
  const { dispatch } = fixture();
  assert.throws(() => dispatch({ action: 'handbook' }), /access code/);
  const board = dispatch({ action: 'unlock', scope: 'board', code: 'fixture-board' });
  assert.throws(() => dispatch({ action: 'handbook', token: board.token }), /access code/);
  const volunteer = dispatch({ action: 'unlock', scope: 'attendance', code: 'fixture-volunteer' });
  assert.equal(dispatch({ action: 'handbook', token: volunteer.token }).contacts, 'Fictional contact details');
  dispatch({ action: 'forget', token: volunteer.token });
  assert.throws(() => dispatch({ action: 'handbook', token: volunteer.token }), /access code/);
});

test('attendance requires a session and kiosk enrollment is single-use', () => {
  const { dispatch, sheets } = fixture();
  sheets['Volunteer Shift Sign-in'] = [['First Name', 'Action'], ['Fictional Volunteer', 'In']];
  const attendance = { action: 'csv', scope: 'kiosk', sheet: '3407479' };
  assert.throws(() => dispatch(attendance), /access code/);
  assert.throws(() => dispatch({ action: 'unlock', scope: 'kiosk', code: 'fixture-volunteer' }), /did not match/);
  const kiosk = dispatch({ action: 'unlock', scope: 'kiosk', code: 'fixture-kiosk' });
  assert.throws(() => dispatch({ action: 'unlock', scope: 'attendance', code: 'fixture-kiosk' }), /did not match/);
  assert.match(dispatch({ ...attendance, token: kiosk.token }), /Fictional Volunteer/);
  const volunteer = dispatch({ action: 'unlock', scope: 'attendance', code: 'fixture-volunteer' });
  assert.throws(() => dispatch({ ...attendance, token: volunteer.token }), /access code/);
  assert.throws(() => dispatch({ ...attendance, scope: 'attendance', token: volunteer.token }), /unavailable/);
  assert.throws(() => dispatch({ action: 'attendanceWrite', token: volunteer.token }), /access code/);
  dispatch({ action: 'forget', token: kiosk.token });
  assert.throws(() => dispatch({ ...attendance, token: kiosk.token }), /access code/);
});

test('a volunteer can submit their own check-in or check-out without fetching attendance', () => {
  const { dispatch, config, submissions } = fixture();
  config.set('ENABLE_FORM_WRITES', 'true');
  config.set('ATTENDANCE_FORM_URL', 'https://docs.google.com/forms/d/e/fixture/formResponse');
  const request = {
    action: 'personalAttendance', first: 'Fixture Person', last: 'Sample',
    contact: 'fixture@example.invalid', direction: 'In'
  };
  const { token } = dispatch({ action: 'unlock', scope: 'attendance', code: 'fixture-volunteer' });
  assert.equal(dispatch({ action: 'session', scope: 'attendance', token }).kiosk, false);
  assert.throws(() => dispatch({ ...request, contact: 'other@example.invalid' }), /could not match/);
  assert.equal(Object.keys(dispatch(request)).length, 0);
  assert.equal(Object.keys(dispatch({ ...request, contact: '(215) 555-0100', direction: 'Out' })).length, 0);
  assert.equal(submissions.length, 2);
  assert.equal(submissions[0]['entry.164624243'], 'Fixture Person');
  assert.equal(submissions[0]['entry.1969595392'], 'fixture@example.invalid');
  assert.deepEqual(submissions.map(payload => payload['entry.1229588030']), ['In', 'Out']);
});
