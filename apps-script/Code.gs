const QFP_TIME_ZONE = 'America/New_York';
const QFP_SHEETS = {
  '502386465': 'Supervisors',
  '1435555973': 'Signups',
  '346028719': 'Volunteers',
  '1531693386': 'Bag Packers',
  '1136888994': 'GAH Driver Schedule',
  '3407479': 'Volunteer Shift Sign-in',
  'Holiday Donation Station': 'Holiday Donation Station',
  'GAH Helper Schedule': 'GAH Helper Schedule'
};
const QFP_SCOPES = {
  board: ['502386465', '1435555973', '1531693386', '1136888994'],
  kiosk: Object.keys(QFP_SHEETS)
};

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents);
    return qfpJson_({ ok: true, data: qfpDispatch_(request) });
  } catch (error) {
    if (!error.qfpCode) console.error('QFP request failed: ' + error.name);
    return qfpJson_({
      ok: false, code: error.qfpCode || 'unavailable',
      message: error.qfpCode ? error.message : 'The pantry service could not complete this request.'
    });
  }
}

function qfpJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function qfpFail_(code, message) {
  const error = new Error(message);
  error.qfpCode = code;
  throw error;
}

function qfpProperties_() {
  return PropertiesService.getScriptProperties();
}

function qfpOpsSheet_(property, name) {
  const id = qfpProperties_().getProperty(property);
  if (!id) qfpFail_('setup', 'A pantry data source is not configured.');
  const sheet = SpreadsheetApp.openById(id).getSheetByName(name);
  if (!sheet) qfpFail_('setup', 'A required pantry tab is missing.');
  return sheet;
}

function qfpRows_(name) {
  return qfpOpsSheet_('MASTER_ID', name).getDataRange().getDisplayValues();
}

function qfpDigest_(value) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value));
}

function qfpTokenKey_(token) {
  return 'session:' + qfpDigest_(token);
}

function qfpIssue_(role, lifetime) {
  const token = Utilities.getUuid() + Utilities.getUuid();
  qfpProperties_().setProperty(qfpTokenKey_(token), JSON.stringify({ role, expires: Date.now() + lifetime }));
  return { token };
}

function qfpSession_(token) {
  if (typeof token !== 'string' || !/^[a-f0-9-]{72}$/i.test(token)) return null;
  const properties = qfpProperties_();
  const key = qfpTokenKey_(token);
  const saved = properties.getProperty(key);
  if (!saved) return null;
  const session = JSON.parse(saved);
  if (session.expires > Date.now()) return session;
  properties.deleteProperty(key);
  return null;
}

function qfpCan_(request, scope) {
  const session = qfpSession_(request.token);
  if (!session) return false;
  if (scope === 'attendance') return ['volunteer', 'kiosk'].includes(session.role);
  return ['board', 'kiosk'].includes(scope) && session.role === scope;
}

function qfpRequire_(request, scope) {
  if (!qfpCan_(request, scope)) qfpFail_('locked', 'Enter the pantry access code to continue.');
}

function qfpUnlock_(request, staff) {
  const properties = qfpProperties_();
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const cache = CacheService.getScriptCache();
    const key = staff ? 'staffAttempts' : 'accessAttempts';
    const attempt = Number(cache.get(key) || 0);
    if (attempt >= 15) qfpFail_('wait', 'Too many attempts. Try again in five minutes.');
    const input = String(request.code || '').trim();
    const options = staff ? [['staff', 'COORDINATOR_CODE']] : request.scope === 'board' ?
      [['board', 'BOARD_SETUP_CODE']] : request.scope === 'kiosk' ? [['kiosk', 'KIOSK_SETUP_CODE']] :
      [['volunteer', 'VOLUNTEER_CODE'], ['kiosk', 'KIOSK_SETUP_CODE']];
    for (const [role, property] of options) {
      const expected = properties.getProperty(property);
      if (!expected || !input || qfpDigest_(input) !== qfpDigest_(expected)) continue;
      cache.remove(key);
      if (role === 'board' || role === 'kiosk') properties.deleteProperty(property);
      return qfpIssue_(role, (staff ? 30 / 1440 : 730) * 86400000);
    }
    cache.put(key, String(attempt + 1), 300);
    qfpFail_('locked', 'That access code did not match.');
  } finally {
    lock.releaseLock();
  }
}

function qfpCalendar_(request) {
  const roster = qfpCan_(request, 'attendance');
  const supervisors = qfpRows_('Supervisors').map((row, index) => index ?
    [row[0], row[1] && row[1].trim() && row[1].trim() !== 'NA' ? 'Group reservation' : ''] : ['Day', 'Group']);
  const signups = qfpRows_('Signups').map((row, index) => {
    if (!index) return ['Timestamp', 'First', 'Initial', 'Email', 'Phone', 'Date', 'Reason', 'Status'];
    return ['', roster ? row[1] : '', roster ? String(row[2] || '').charAt(0) : '', '', '', row[5], '', String(row[7] || '').trim() === 'Cancelled' ? 'Cancelled' : ''];
  });
  const closureRows = qfpRows_('Closures');
  if (String(closureRows[0]?.[0]).trim().toLowerCase() !== 'date') {
    qfpFail_('setup', 'The closure calendar is not configured.');
  }
  const closures = closureRows.slice(1).filter(row => row[0]).map(row => [row[0], row[1] || 'Closed']);
  return { roster, supervisors, signups, closures };
}

function qfpCsv_(rows) {
  return rows.map(row => row.map(value => '"' + String(value).replace(/"/g, '""') + '"').join(',')).join('\n');
}

function qfpForm_(property, fields, allowed) {
  const properties = qfpProperties_();
  if (properties.getProperty('ENABLE_FORM_WRITES') !== 'true') {
    qfpFail_('read-only', 'This environment is configured for read-only testing.');
  }
  const endpoint = properties.getProperty(property);
  if (!/^https:\/\/docs\.google\.com\/forms\/d\/e\/[\w-]+\/formResponse$/.test(endpoint || '')) {
    qfpFail_('setup', 'The pantry form is not configured.');
  }
  const payload = {};
  for (const [key, value] of Object.entries(fields || {})) {
    if (allowed.includes(key.replace(/_(year|month|day)$/, '')) && typeof value === 'string' && value.length < 1500) {
      payload[key] = value;
    }
  }
  const result = UrlFetchApp.fetch(endpoint, { method: 'post', payload, muteHttpExceptions: true });
  if (result.getResponseCode() < 200 || result.getResponseCode() >= 300) {
    qfpFail_('form', 'The pantry form did not confirm receipt.');
  }
  return {};
}

function qfpDispatch_(request) {
  switch (request.action) {
    case 'unlock': return qfpUnlock_(request, false);
    case 'staffUnlock': {
      return { ...qfpUnlock_(request, true), signups: qfpRows_('Signups'), supervisors: qfpRows_('Supervisors') };
    }
    case 'forget':
      if (qfpSession_(request.token)) qfpProperties_().deleteProperty(qfpTokenKey_(request.token));
      return {};
    case 'session':
      qfpRequire_(request, request.scope);
      return { kiosk: qfpCan_(request, 'kiosk') };
    case 'calendar': return qfpCalendar_(request);
    case 'handbook':
      qfpRequire_(request, 'attendance');
      if (typeof qfpPrivateHandbook_ !== 'function') {
        qfpFail_('setup', 'Volunteer resources are temporarily unavailable.');
      }
      return qfpPrivateHandbook_();
    case 'csv':
      qfpRequire_(request, request.scope);
      if (!QFP_SCOPES[request.scope]?.includes(request.sheet)) qfpFail_('locked', 'That data is unavailable.');
      return qfpCsv_(qfpRows_(QFP_SHEETS[request.sheet]));
    case 'attendanceWrite':
      qfpRequire_(request, 'kiosk');
      return qfpAttendanceForm_(request.fields);
    case 'personalAttendance': return qfpPersonalAttendance_(request);
    case 'ownShiftDirectory':
      qfpRequire_(request, 'attendance');
      return qfpMineDirectory_();
    case 'ownShifts':
      qfpRequire_(request, 'attendance');
      return qfpMineShifts_(request);
    case 'cancelShift': return qfpCancel_(request);
    case 'signup':
      return qfpForm_('SIGNUP_FORM_URL', request.fields,
        ['entry.871319408', 'entry.1622497140', 'entry.1333360871', 'entry.747210424', 'entry.579980168']);
    default: qfpFail_('unknown', 'Unknown volunteer request.');
  }
}

function qfpUpcoming_(value, status) {
  if (!value || String(status || '').trim() === 'Cancelled') return false;
  const date = new Date(value);
  if (isNaN(date)) return false;
  const key = Utilities.formatDate(date, 'UTC', 'yyyy-MM-dd');
  return key >= Utilities.formatDate(new Date(), QFP_TIME_ZONE, 'yyyy-MM-dd');
}

function qfpMineKey_(row) {
  const contact = row[3].trim().toLowerCase() || row[4].replace(/\D/g, '') || (row[1] + ' ' + row[2]).toLowerCase();
  const salt = qfpProperties_().getProperty('DIRECTORY_KEY');
  if (!salt) qfpFail_('setup', 'Shift cancellation is not configured.');
  return qfpDigest_(salt + ':' + contact);
}

function qfpMineDirectory_() {
  const people = new Map();
  qfpRows_('Signups').slice(1).forEach(row => {
    if (!qfpUpcoming_(row[5], row[7])) return;
    const key = qfpMineKey_(row);
    const person = people.get(key) || { key, first: row[1], last: row[2], n: 0 };
    person.n++;
    people.set(key, person);
  });
  return Array.from(people.values());
}

function qfpMineShifts_(request) {
  const proof = String(request.proof || '').trim().toLowerCase();
  return qfpRows_('Signups').slice(1).flatMap((row, index) => {
    if (!qfpUpcoming_(row[5], row[7]) || qfpMineKey_(row) !== request.person) return [];
    const matches = proof.includes('@') ? proof === row[3].trim().toLowerCase() :
      /^\d{4}$/.test(proof) && row[4].replace(/\D/g, '').endsWith(proof);
    return matches ? [{ row: index + 1, first: row[1], last: row[2], date: row[5] }] : [];
  });
}

function qfpCancel_(request) {
  const fields = request.fields || {};
  const staff = qfpSession_(request.staffToken);
  if (!staff || staff.role !== 'staff') {
    qfpRequire_(request, 'attendance');
    const matches = qfpMineShifts_(request).find(item => item.row === request.row);
    if (!matches) qfpFail_('locked', 'Verify your signup contact information again.');
    const row = qfpRows_('Signups')[matches.row];
    if (!row || qfpMineKey_(row) !== request.person || row[5] !== matches.date) {
      qfpFail_('changed', 'The signup changed. Please reload your shifts.');
    }
    const date = Utilities.formatDate(new Date(row[5]), 'UTC', 'yyyy-MM-dd');
    const [year, month, day] = date.split('-');
    Object.assign(fields, {
      'entry.1622622794': row[1], 'entry.1525182418': row[2], 'entry.1096350806': row[3],
      'entry.1674683080': row[4], 'entry.989245482': date, 'entry.989245482_year': year,
      'entry.989245482_month': String(Number(month)), 'entry.989245482_day': String(Number(day))
    });
  }
  return qfpForm_('CANCEL_FORM_URL', fields,
    ['entry.1622622794', 'entry.1525182418', 'entry.1096350806', 'entry.1674683080', 'entry.989245482', 'entry.2072131143']);
}

function qfpAttendanceForm_(fields) {
  return qfpForm_('ATTENDANCE_FORM_URL', fields,
    ['entry.164624243', 'entry.998393206', 'entry.1969595392', 'entry.1477145411', 'entry.699347849', 'entry.1207670877', 'entry.1229588030']);
}

function qfpPersonalAttendance_(request) {
  const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
  const phone = value => String(value || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const first = normalize(request.first);
  const last = normalize(request.last);
  const contact = normalize(request.contact);
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
  if (!first || first.length > 80 || !last || last.length > 80 || !contact || contact.length > 180 ||
      !['In', 'Out'].includes(request.direction) ||
      (!email && (!/^[+()0-9 .-]+$/.test(contact) || phone(contact).length !== 10))) {
    qfpFail_('details', 'Enter your name and the email address or full phone number you gave the pantry.');
  }
  const cache = CacheService.getScriptCache();
  const attemptsKey = 'personal-attendance:' + qfpDigest_(JSON.stringify([first, last]));
  const attempts = Number(cache.get(attemptsKey) || 0);
  if (attempts >= 10) qfpFail_('wait', 'Too many attempts. Try again in five minutes.');
  const matches = row => normalize(row[0]) === first && normalize(row[1]) === last &&
    (email ? normalize(row[2]) === contact : row.slice(3).some(number => phone(number) === phone(contact)));
  const directory = qfpRows_('Volunteers').slice(2).map(row => [row[0], row[1], row[4], row[3], row[2]]);
  const person = directory.find(matches) ||
    qfpRows_('Signups').slice(1).filter(row => String(row[7]).trim() !== 'Cancelled')
      .map(row => [row[1], row[2], row[3], row[4]]).find(matches);
  if (!person) {
    cache.put(attemptsKey, String(attempts + 1), 300);
    qfpFail_('details', 'We could not match those details. Check what you gave the pantry or ask your coordinator.');
  }
  cache.remove(attemptsKey);
  const date = Utilities.formatDate(new Date(), QFP_TIME_ZONE, 'yyyy-MM-dd');
  const [year, month, day] = date.split('-');
  return qfpAttendanceForm_({
    'entry.164624243': person[0], 'entry.998393206': person[1],
    'entry.1969595392': /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person[2]) ? person[2] : '',
    'entry.1477145411': person[3] || person[4] || '',
    'entry.699347849': date, 'entry.699347849_year': year,
    'entry.699347849_month': String(Number(month)), 'entry.699347849_day': String(Number(day)),
    'entry.1207670877': 'personal check-in', 'entry.1229588030': request.direction
  });
}
