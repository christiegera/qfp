// Only fields confirmed in the existing readers and sheet headers are editable.
// Operations whose business rules depend on existing triggers remain read-only.
const QFP_TASKS = {
  scheduling: ['MASTER_ID', 'Signups', 1, ['Timestamp', 'First Name', 'Last Name', 'Email', 'Phone number', 'Shift Date', 'Column 1', 'Column 2'], []],
  directory: ['MASTER_ID', 'Volunteers', 2, [], []],
  applications: ['MASTER_ID', 'Applications', 1, ['Submitted', 'Email', 'Name'], []],
  bags: ['MASTER_ID', 'Bag Packers', 1, ['Day', 'Week', 'Packer', 'Phone', 'Email', 'Backup', 'Backup Phone', 'Backup Email'], [2, 3, 4, 5, 6, 7]],
  drivers: ['MASTER_ID', 'GAH Driver Schedule', 2, ['Store', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], [1, 2, 3, 4, 5]],
  helpers: ['MASTER_ID', 'GAH Helper Schedule', 1, ['Shift Day', 'Shift Date', 'Volunteer Name', 'Email', 'Phone', 'Status'], []],
  supervisors: ['MASTER_ID', 'Supervisors', 1, ['Day', 'Group', 'Supervisor Name', 'Supervisor Phone', 'Supervisor Email', 'Backup Name', 'Backup Phone', 'Backup Email'], [1, 2, 3, 4, 5, 6, 7]],
  hours: ['MASTER_ID', 'Volunteer Shift Sign-in', 1, ['Timestamp', 'First name', 'Last name', 'Email address', 'Phone number', 'Date', 'Sign-in method', 'Action'], []],
  communications: ['MASTER_ID', 'Opt-outs', 1, ['Timestamp', 'Email address'], []],
  closures: ['MASTER_ID', 'Closures', 1, ['Date', 'Holiday', 'Emailed'], []],
  menu: ['MENU_ID', 'Sheet1', 1, ['Week Of', 'Category', 'Items', 'Notes'], [0, 1, 2, 3], true],
  announcements: ['ANNOUNCEMENTS_ID', 'Sheet1', 1, ['Message', 'Show from', 'Show until', 'QR'], [0, 1, 2, 3], true],
  drives: ['ANNOUNCEMENTS_ID', 'Drives', 1, ['Date', 'Group', 'Time', 'Notes'], [0, 1, 2, 3], true],
  fund: ['ANNOUNCEMENTS_ID', 'Fund', 0, [], []]
};

function qfpGoogle_(accessToken) {
  if (typeof accessToken !== 'string' || accessToken.length > 4096 || !accessToken) qfpFail_('google', 'Sign in with Google.');
  const client = qfpProperties_().getProperty('GOOGLE_CLIENT_ID');
  if (!client) qfpFail_('setup', 'Google sign-in is not configured.');
  const response = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(accessToken),
    { muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) qfpFail_('google', 'Google sign-in expired. Sign in again.');
  const details = JSON.parse(response.getContentText());
  if ((details.azp || details.aud || details.issued_to) !== client) qfpFail_('google', 'Sign in from the Operations Center.');
  const identity = UrlFetchApp.fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + accessToken }, muteHttpExceptions: true
  });
  if (identity.getResponseCode() !== 200) qfpFail_('google', 'Your Google account could not be verified.');
  const user = JSON.parse(identity.getContentText());
  if (user.email_verified !== true || typeof user.email !== 'string') qfpFail_('google', 'Use a verified Google email address.');
  return user.email.trim().toLowerCase();
}

function qfpAdminIdentity_(request) {
  const actor = qfpGoogle_(request.googleToken);
  const rows = qfpRows_('Administrators');
  const header = (rows.shift() || []).map(value => value.trim().toLowerCase());
  const email = header.indexOf('google email');
  const active = header.indexOf('active');
  if (email < 0 || active < 0 || !rows.some(row => row[email].trim().toLowerCase() === actor &&
      /^(true|yes|active)$/i.test(row[active].trim()))) qfpFail_('denied', 'This Google account is not on the active administrator list.');
  return actor;
}

function qfpAdmin_(request) {
  const actor = qfpAdminIdentity_(request);
  switch (request.action) {
    case 'adminSession': return { actor };
    case 'adminRead': return qfpAdminRead_(request);
    case 'adminSave': return qfpAdminSave_(request, actor);
    case 'closurePreview': return qfpClosurePreview_(request);
    case 'closureSave': return qfpClosureSave_(request, actor);
    case 'adminUndo': return qfpAdminUndo_(request, actor);
    default: qfpFail_('unknown', 'Unknown pantry operation.');
  }
}

function qfpTask_(task) {
  if (!Object.prototype.hasOwnProperty.call(QFP_TASKS, task)) qfpFail_('unknown', 'Unknown pantry task.');
  const [source, name, header, expected, editable, create] = QFP_TASKS[task];
  const sheet = qfpOpsSheet_(source, name);
  if (task === 'fund') {
    const valid = sheet.getRange('A1').getDisplayValue().trim().toLowerCase() === 'raised';
    return { sheet, header: 0, labels: ['Fundraising measure', 'Amount raised ($)'], columns: 2,
      editable: valid ? [1] : [], valid, fixedRows: 1 };
  }
  const columns = expected.length || sheet.getLastColumn();
  const labels = header && columns ? sheet.getRange(header, 1, 1, columns).getDisplayValues()[0] :
    Array.from({ length: columns }, (_, index) => 'Column ' + (index + 1));
  if (task === 'directory') {
    // The existing kiosk writes the current phone to D and email to E.
    const keys = labels.map(label => label.toLowerCase().replace(/[^a-z]/g, ''));
    const valid = ['first', 'firstname'].includes(keys[0]) && ['last', 'lastname'].includes(keys[1]) &&
      ['phone', 'cell', 'cellphone', 'mobilephone', 'phonenumber', 'cellnumber'].includes(keys[3]) &&
      ['email', 'emailaddress'].includes(keys[4]);
    return { sheet, header, labels, columns, editable: valid ? [3, 4] : [], create: false, valid };
  }
  const valid = expected.every((value, index) => labels[index].trim().toLowerCase() === value.toLowerCase());
  return { sheet, header, labels, columns, editable: valid ? editable : [], create: valid && !!create, valid };
}

function qfpAdminRead_(request) {
  if (request.task === 'history') {
    const sheet = qfpOpsSheet_('MASTER_ID', 'Operations Activity');
    const end = sheet.getLastRow();
    const start = Math.max(2, end - 49);
    const rows = end < 2 ? [] : sheet.getRange(start, 1, end - start + 1, 8).getDisplayValues().reverse();
    return { labels: ['When', 'Administrator', 'Task', 'Operation', 'Row', 'Before', 'After'],
      rows: rows.map(row => ({ values: row.slice(0, 7), id: row[7].split(':')[0] })), editable: [] };
  }
  const task = qfpTask_(request.task);
  const start = task.header + 1;
  const count = task.fixedRows || Math.max(task.sheet.getLastRow() - task.header, 0);
  const query = String(request.query || '').trim().toLowerCase();
  const offset = Math.min(Math.max(Number(request.offset) || 0, 0), count);
  const values = count && task.columns ? task.sheet.getRange(start, 1, count, task.columns).getDisplayValues() : [];
  const matches = values.map((row, index) => ({ values: row, row: start + index }))
    .filter(item => request.task !== 'closures' || (request.upcoming ? qfpUpcoming_(item.values[0]) : item.values[0] || item.values[1]))
    .filter(item => request.task !== 'scheduling' || qfpUpcoming_(item.values[5], item.values[7]))
    .filter(item => item.values.some(value => value && (!query || value.toLowerCase().includes(query))));
  const dateColumn = request.task === 'scheduling' ? 5 : request.task === 'closures' && request.upcoming ? 0 : -1;
  if (dateColumn >= 0) matches.sort((a, b) => new Date(a.values[dateColumn]) - new Date(b.values[dateColumn]));
  return { labels: task.labels, rows: matches.slice(offset, offset + 30).map(item => ({
    ...item, version: qfpDigest_(JSON.stringify(item.values)),
    ...(request.task === 'closures' ? { closureDate: qfpClosureRowDate_(task.sheet, item.row) } : {})
  })), total: matches.length, editable: task.editable, create: task.create, valid: task.valid };
}

function qfpWithLock_(operation) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return operation(); }
  finally { lock.releaseLock(); }
}

function qfpCellValue_(value) {
  if (typeof value !== 'string' || value.length > 4000 || /^=/.test(value.trim())) {
    qfpFail_('value', 'Use plain text of 4,000 characters or fewer.');
  }
  return value;
}

function qfpAudit_(sheet, actor, task, operation, row, before, after, id) {
  sheet.appendRow([new Date(), actor, task, operation, row, JSON.stringify(before), JSON.stringify(after), id]);
  SpreadsheetApp.flush();
}

function qfpAdminSave_(request, actor) {
  return qfpWithLock_(() => {
    const task = qfpTask_(request.task);
    const audit = qfpOpsSheet_('MASTER_ID', 'Operations Activity');
    if (!task.editable.length) qfpFail_('read-only', 'This task is available for review only.');
    const isNew = request.row === null;
    if (isNew && !task.create) qfpFail_('read-only', 'This task does not support adding records.');
    const row = isNew ? task.sheet.getLastRow() + 1 : request.row;
    if (!Number.isInteger(row) || row <= task.header || row > (task.fixedRows || task.sheet.getLastRow()) + Number(isNew)) {
      qfpFail_('changed', 'Reload the task before making this edit.');
    }
    const range = task.sheet.getRange(row, 1, 1, task.columns);
    const display = range.getDisplayValues()[0];
    if (!isNew && qfpDigest_(JSON.stringify(display)) !== request.version) {
      qfpFail_('changed', 'This record changed. Reload it before saving.');
    }
    const values = range.getValues()[0];
    const formulas = range.getFormulas()[0];
    const before = {};
    const after = {};
    for (const [column, value] of Object.entries(request.changes || {})) {
      const index = Number(column);
      if (!task.editable.includes(index) || formulas[index]) qfpFail_('protected', 'This field cannot be edited here.');
      if (display[index] === value) continue;
      before[index] = qfpEncodeCell_(values[index]);
      after[index] = qfpEncodeCell_(qfpTaskValue_(request.task, index, qfpCellValue_(value)));
    }
    if (!Object.keys(after).length) return {};
    const id = Utilities.getUuid();
    qfpAudit_(audit, actor, request.task, 'Pending', row, before, after, id);
    qfpWriteCells_(task, row, after);
    const actual = range.getValues()[0];
    for (const index of Object.keys(after)) after[index] = qfpEncodeCell_(actual[index]);
    qfpAudit_(audit, actor, request.task, 'Saved', row, before, after, id + ':' + qfpDigest_(JSON.stringify(actual.map(qfpEncodeCell_))));
    return {};
  });
}

function qfpTaskValue_(task, column, value) {
  if (task === 'directory') {
    const contact = value.trim();
    if (column === 4 && contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) && !/^(none|no email|n\/a|na)$/i.test(contact)) {
      qfpFail_('email', 'Enter a valid email address or leave it blank.');
    }
    if (column === 3 && contact && !/^[+()0-9. x-]+$/i.test(contact) && !/^(none|n\/a|na)$/i.test(contact)) {
      qfpFail_('phone', 'Enter a phone number or leave it blank.');
    }
    return contact;
  }
  if (task === 'fund') {
    if (value === '') return '';
    const amount = Number(value.replace(/[$,]/g, ''));
    if (Number.isFinite(amount) && amount >= 0) return amount;
    qfpFail_('amount', 'Enter a nonnegative fundraising amount.');
  }
  const dateColumn = ((task === 'menu' || task === 'drives') && column === 0) ||
    (task === 'announcements' && [1, 2].includes(column));
  if (!dateColumn || !value) return value;
  const formats = ['yyyy-MM-dd', 'M/d/yyyy'];
  for (const format of formats) {
    const pattern = format === 'yyyy-MM-dd' ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{1,2}\/\d{1,2}\/\d{4}$/;
    if (!pattern.test(value)) continue;
    const parsed = Utilities.parseDate(value, QFP_TIME_ZONE, format);
    if (Utilities.formatDate(parsed, QFP_TIME_ZONE, format) === value.replace(/^0(\d)\//, '$1/').replace(/\/0(\d)\//, '/$1/')) return parsed;
  }
  qfpFail_('date', 'Enter a valid date as YYYY-MM-DD.');
}

function qfpEncodeCell_(value) {
  return value instanceof Date ? { date: value.toISOString() } : value;
}

function qfpWriteCells_(task, row, changes) {
  for (const [index, value] of Object.entries(changes)) {
    const cell = task.sheet.getRange(row, Number(index) + 1);
    if (value === '') cell.clearContent();
    else cell.setValue(value && value.date ? new Date(value.date) : value);
  }
  SpreadsheetApp.flush();
}

function qfpAdminUndo_(request, actor) {
  return qfpWithLock_(() => {
    const audit = qfpOpsSheet_('MASTER_ID', 'Operations Activity');
    const records = audit.getDataRange().getDisplayValues().slice(1).filter(row => row[7].split(':')[0] === request.id);
    const saved = records.find(row => row[3] === 'Saved');
    if (!saved || records.some(row => /^Undo/.test(row[3]))) qfpFail_('undo', 'This edit is unavailable for undo.');
    const task = qfpTask_(saved[2]);
    const row = Number(saved[4]);
    const before = JSON.parse(saved[5]);
    const after = JSON.parse(saved[6]);
    const range = task.sheet.getRange(row, 1, 1, task.columns);
    const current = range.getValues()[0];
    const formulas = range.getFormulas()[0];
    if (saved[7].split(':')[1] !== qfpDigest_(JSON.stringify(current.map(qfpEncodeCell_))) || Object.keys(after).some(index => !task.editable.includes(Number(index)) || formulas[index] ||
        JSON.stringify(qfpEncodeCell_(current[index])) !== JSON.stringify(after[index]))) {
      qfpFail_('changed', 'The record changed after this edit. Undo was skipped.');
    }
    qfpAudit_(audit, actor, saved[2], 'Undo pending', row, after, before, request.id);
    qfpWriteCells_(task, row, before);
    qfpAudit_(audit, actor, saved[2], 'Undone', row, after, before, request.id);
    return {};
  });
}
