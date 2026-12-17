const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function fixture(date = '2099-04-06') {
  const forms = [];
  const properties = {
    MASTER_ID: 'fixture', ENABLE_FORM_WRITES: 'true',
    ATTENDANCE_FORM_URL: 'https://docs.google.com/forms/d/e/fixture/formResponse',
    SIGNUP_FORM_URL: 'https://docs.google.com/forms/d/e/fixture-signup/formResponse'
  };
  const tables = {
    Supervisors: [['Day', 'Group', 'Supervisor'], ['Monday', 'Private group', 'Private supervisor']],
    Signups: [['Header'], ['', 'Avery', 'Example', 'fixture@example.invalid', '215-555-0100', date, '', ''],
      ['', 'Other', 'Example', 'private@example.invalid', '', date, '', 'Cancelled']],
    Closures: [['Date', 'Holiday', 'Emailed'], ['2099-04-07', 'Weather', 'Private note']],
    Volunteers: [['Directory'], ['First Name', 'Last Name', 'Home Phone', 'Cell Phone', 'Email']]
  };
  const cache = new Map();
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: name => properties[name] }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: name => tables[name] && ({
      getDataRange: () => ({ getDisplayValues: () => tables[name] })
    }) }) },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value), remove: key => cache.delete(key) }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algorithm, value) => createHash(algorithm).update(value).digest(),
      base64EncodeWebSafe: value => value.toString('base64url'),
      formatDate: (value, zone) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(value)
    },
    UrlFetchApp: { fetch: (url, options) => {
      assert.ok([properties.ATTENDANCE_FORM_URL, properties.SIGNUP_FORM_URL].includes(url));
      forms.push(options.payload);
      return { getResponseCode: () => 200 };
    } }
  });
  vm.runInContext(readFileSync(join(__dirname, '../apps-script/Code.gs'), 'utf8'), context);
  return { dispatch: context.qfpDispatch_, forms };
}

test('the home calendar returns counts and generic group rules', () => {
  const { dispatch } = fixture();
  const data = dispatch({ action: 'calendar' });
  assert.equal(JSON.stringify(data.signupCounts), '[["2099-04-06",1]]');
  assert.equal(JSON.stringify(data.groupSchedule), '["Monday"]');
  assert.doesNotMatch(JSON.stringify(data), /Avery|Private|@|215-555/);
  for (const action of ['csv', 'attendanceWrite', 'staffUnlock']) assert.throws(() => dispatch({ action }), /Unknown volunteer request/);
});

test('home check-in and check-out require only matching personal details', () => {
  const { dispatch, forms } = fixture();
  const request = { action: 'personalAttendance', first: 'Avery', last: 'Example', contact: 'fixture@example.invalid' };
  assert.throws(() => dispatch({ ...request, direction: 'In', contact: 'wrong@example.invalid' }), /could not match/);
  dispatch({ ...request, direction: 'In' });
  dispatch({ ...request, direction: 'Out', contact: '(215) 555-0100' });
  assert.deepEqual(forms.map(form => form['entry.1229588030']), ['In','Out']);
});
