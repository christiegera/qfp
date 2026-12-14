// Runs the repository Apps Script handlers with isolated spreadsheet and mail adapters.
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function createStagingRuntime() {
  const zone = 'America/New_York';
  const iso = date => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(date);
  const shiftDate = new Date(Date.now() + 3 * 86400000);
  while ([0, 6].includes(shiftDate.getUTCDay())) shiftDate.setUTCDate(shiftDate.getUTCDate() + 1);
  const date = iso(shiftDate);
  const rows = {
    Administrators: [['Name', 'Google Email', 'Active'], ['Test Coordinator', 'coordinator@example.invalid', 'TRUE']],
    'Operations Activity': [['When', 'Administrator', 'Task', 'Operation', 'Row', 'Before', 'After', 'ID']],
    Closures: [['Date', 'Holiday', 'Emailed']],
    Supervisors: [['Day', 'Group', 'Supervisor Name', 'Supervisor Phone', 'Supervisor Email', 'Backup Name', 'Backup Phone', 'Backup Email']],
    Signups: [
      ['Timestamp', 'First Name', 'Last Name', 'Email', 'Phone number', 'Shift Date', 'Column 1', 'Column 2'],
      ['', 'Avery', 'Example', 'avery@example.invalid', '', date, '', ''],
      ['', 'Jordan', 'Example', '', '215-555-0100', date, '', '']
    ],
    Volunteers: [['Volunteer directory'], ['First Name', 'Last Name', 'Home Phone', 'Cell Phone', 'Email'], ['Avery', 'Example', '', '', 'avery@example.invalid']],
    menu: [['Week Of', 'Category', 'Items', 'Notes'], [date, 'Produce', 'Apples and carrots', '']],
    announcements: [['Message', 'Show from', 'Show until', 'QR'], ['Please bring reusable bags.', '', '', '']],
    Drives: [['Date', 'Group', 'Time', 'Notes'], [date, 'Example Community Center', '10 a.m.', '']],
    Fund: [['raised', 125]]
  };
  const outbox = [];
  const properties = new Map([
    ['MASTER_ID', 'master'], ['MENU_ID', 'menu'], ['ANNOUNCEMENTS_ID', 'announcements'],
    ['GOOGLE_CLIENT_ID', 'staging-client'], ['ENABLE_CLOSURE_EMAILS', 'true'], ['CLOSURE_INTEGRATION', 'ready']
  ]);
  function format(value) { return value instanceof Date ? iso(value) : String(value ?? ''); }

  function sheet(table) {
    function getRange(row, column, height = 1, width = 1) {
      if (row === 'A1') return getRange(1, 1);
      function grid(read) {
        return Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => read(row + y - 1, column + x - 1)));
      }
      function write(y, x, value) {
        table[y] ||= [];
        table[y][x] = value;
      }
      const values = () => grid((y, x) => table[y]?.[x] ?? '');
      return {
        getValues: values,
        getValue: () => values()[0][0],
        getDisplayValues: () => values().map(r => r.map(format)),
        getDisplayValue: () => format(values()[0][0]),
        getFormulas: () => grid(() => ''),
        setValue: value => write(row - 1, column - 1, value),
        setValues: data => grid((y, x) => write(y, x, data[y - row + 1][x - column + 1])),
        clearContent: () => grid((y, x) => write(y, x, ''))
      };
    }
    const getLastColumn = () => Math.max(...table.map(row => row?.length || 0), 1);
    return {
      getRange, getLastColumn,
      getLastRow: () => table.length,
      getDataRange: () => getRange(1, 1, table.length, getLastColumn()),
      getParent: () => ({ getSpreadsheetTimeZone: () => zone }),
      appendRow: row => table.push(row)
    };
  }

  const context = vm.createContext({
    Date,
    console,
    SpreadsheetApp: {
      openById: id => ({ getSheetByName: name => {
        const table = rows[id === 'master' || name !== 'Sheet1' ? name : id];
        return table ? sheet(table) : null;
      } }),
      flush() {}
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key), setProperty: (key, value) => properties.set(key, value),
      deleteProperty: key => properties.delete(key)
    }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (_, value) => createHash('sha256').update(value).digest(),
      base64EncodeWebSafe: bytes => bytes.toString('base64url'),
      getUuid: randomUUID,
      formatDate: iso,
      parseDate: value => new Date(value + 'T12:00:00Z')
    },
    UrlFetchApp: { fetch: (url, options) => {
      if (!url.startsWith('https://oauth2.googleapis.com/') && !url.startsWith('https://openidconnect.googleapis.com/')) {
        throw new Error('Staging cannot make external requests.');
      }
      const token = options.headers?.Authorization || new URL(url).searchParams.get('access_token');
      return {
        getResponseCode: () => /^(Bearer )?staging-test$/.test(token) ? 200 : 401,
        getContentText: () => JSON.stringify({ aud: 'staging-client', email: 'coordinator@example.invalid', email_verified: true })
      };
    } },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: body => ({
      setMimeType: () => body
    }) },
    closureRecipients_: day => rows.Signups.slice(1).filter(row => row[5] === iso(day) && row[7] !== 'Cancelled'),
    closureGroup_: signups => ({
      groups: signups.filter(row => row[3]).map(row => ({ email: row[3], firsts: [row[1]], roles: ['Volunteer shift'] })),
      noEmail: signups.filter(row => !row[3]).map(row => ({ first: row[1], last: row[2], phone: row[4], role: 'Volunteer shift' }))
    }),
    closureProcessRow_: (tab, row, recipients) => {
      outbox.push(...recipients.groups);
      tab.getRange(row, 3).setValue('Test outbox: ' + recipients.groups.length + ' captured');
    }
  });
  for (const file of ['Code.gs', 'Operations.gs', 'Closures.gs']) {
    vm.runInContext(readFileSync(join(__dirname, '../apps-script', file), 'utf8'), context, { filename: file });
  }
  return {
    date, outbox, rows,
    post: request => JSON.parse(context.qfpOpsDoPost({ postData: { contents: JSON.stringify(request) } }))
  };
}

module.exports = { createStagingRuntime };
