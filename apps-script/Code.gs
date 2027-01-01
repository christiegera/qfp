const QFP_TIME_ZONE = 'America/New_York';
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

function qfpCalendar_() {
  const groupSchedule = qfpRows_('Supervisors').slice(1)
    .filter(row => row[1] && row[1].trim() && row[1].trim() !== 'NA')
    .map(row => row[0]);
  const counts = new Map();
  for (const row of qfpRows_('Signups').slice(1)) {
    const date = row[5];
    if (date && String(row[7]).trim() !== 'Cancelled') counts.set(date, (counts.get(date) || 0) + 1);
  }
  const closureRows = qfpRows_('Closures');
  if (String(closureRows[0]?.[0]).trim().toLowerCase() !== 'date') {
    qfpFail_('setup', 'The closure calendar is not configured.');
  }
  const closures = closureRows.slice(1).filter(row => row[0]).map(row => [row[0], row[1] || 'Closed']);
  return { groupSchedule, signupCounts: Array.from(counts), closures };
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
    case 'calendar': return qfpCalendar_();
    case 'personalAttendance': return qfpPersonalAttendance_(request);
    case 'signup':
      return qfpForm_('SIGNUP_FORM_URL', request.fields,
        ['entry.871319408', 'entry.1622497140', 'entry.1333360871', 'entry.747210424', 'entry.579980168']);
    default: qfpFail_('unknown', 'Unknown volunteer request.');
  }
}

function qfpAttendanceForm_(fields) {
  return qfpForm_('ATTENDANCE_FORM_URL', fields,
    ['entry.164624243', 'entry.998393206', 'entry.1969595392', 'entry.1477145411', 'entry.699347849', 'entry.1207670877', 'entry.1229588030']);
}

function qfpFullSurname_(value){ return /^\p{L}[\p{L}\p{M} .’'-]*\p{L}\p{M}*$/u.test(String(value||'').trim().normalize('NFC')); }
function qfpPersonalAttendance_(request) {
  const normalize = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
  const phone = value => String(value || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const first = normalize(request.first);
  const last = normalize(request.last);
  const contact = normalize(request.contact);
  if (!qfpFullSurname_(request.last)) qfpFail_('details', 'Please enter your full last name, not just your last initial.');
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
  const sameName = row => normalize(row[0]) === first && normalize(row[1]) === last;
  const masterMatches = directory.filter(sameName);
  const candidates = (masterMatches.length ? masterMatches :
    qfpRows_('Signups').slice(1).filter(row => normalize(row[7]) !== 'cancelled')
      .map(row => [row[1], row[2], row[3], row[4]])).filter(matches);
  const distinct = new Map(candidates.map(row => [JSON.stringify(row.map(normalize)), row]));
  const person = distinct.size === 1 ? distinct.values().next().value : null;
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
