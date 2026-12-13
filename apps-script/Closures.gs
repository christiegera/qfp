function qfpClosureRowDate_(sheet, row) {
  const date = sheet.getRange(row, 1).getValue();
  return date instanceof Date ? Utilities.formatDate(date, sheet.getParent().getSpreadsheetTimeZone(), 'yyyy-MM-dd') : '';
}

function qfpClosureInput_(request) {
  const task = qfpTask_('closures');
  if (!task.valid) qfpFail_('setup', 'The Closures tab must start with Date, Holiday and Emailed.');
  const reason = request.remove ? '' : qfpCellValue_(request.reason).trim();
  if (reason.length > 160) qfpFail_('reason', 'Use 160 characters or fewer for the closure reason.');
  const key = String(request.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) qfpFail_('date', 'Choose a closure date.');
  const zone = task.sheet.getParent().getSpreadsheetTimeZone();
  const date = Utilities.parseDate(key, zone, 'yyyy-MM-dd');
  if (Utilities.formatDate(date, zone, 'yyyy-MM-dd') !== key) qfpFail_('date', 'Choose a valid closure date.');
  if (!request.remove && (!reason || key < Utilities.formatDate(new Date(), zone, 'yyyy-MM-dd'))) {
    qfpFail_('date', 'Choose today or a future date and enter a reason.');
  }
  const row = request.row;
  let previous = ['', '', ''];
  if (row !== null) {
    if (!Number.isInteger(row) || row <= 1 || row > task.sheet.getLastRow()) qfpFail_('changed', 'Reload Closures and try again.');
    const range = task.sheet.getRange(row, 1, 1, 3);
    previous = range.getDisplayValues()[0];
    if (range.getFormulas()[0].some(Boolean) || qfpDigest_(JSON.stringify(previous)) !== request.version) {
      qfpFail_('changed', 'This closure changed. Reload Closures and try again.');
    }
    if (previous[2] && !request.remove && String(previous[0]).trim()) {
      const oldDate = range.getValues()[0][0];
      if (!(oldDate instanceof Date) || Utilities.formatDate(oldDate, zone, 'yyyy-MM-dd') !== key) {
        qfpFail_('notified', 'A closure that has notification history must keep its date.');
      }
    }
  }
  const duplicate = task.sheet.getDataRange().getValues().slice(1).some((values, index) =>
    index + 2 !== row && values[0] instanceof Date && Utilities.formatDate(values[0], zone, 'yyyy-MM-dd') === key);
  if (!request.remove && duplicate) qfpFail_('duplicate', 'A closure already exists for that date.');
  return { task, reason, date, key, row, previous };
}

function qfpClosureRecipients_(input) {
  if (typeof closureRecipients_ !== 'function' || typeof closureGroup_ !== 'function' ||
      typeof closureProcessRow_ !== 'function' || qfpProperties_().getProperty('CLOSURE_INTEGRATION') !== 'ready') {
    qfpFail_('setup', 'The pantry closure email integration is not set up.');
  }
  return closureGroup_(closureRecipients_(input.date));
}

function qfpClosureVersion_(input, who) {
  return qfpDigest_(JSON.stringify([input.key, input.reason, input.row, input.previous, who]));
}

function qfpClosurePreview_(request) {
  const input = qfpClosureInput_(request);
  if (input.previous[2] || qfpProperties_().getProperty('closure-notified:' + input.key)) qfpFail_('notified', 'This closure already has notification history.');
  const who = qfpClosureRecipients_(input);
  return { ...who, confirmation: qfpClosureVersion_(input, who) };
}

function qfpClosureSave_(request, actor) {
  return qfpWithLock_(() => {
    const input = qfpClosureInput_(request);
    const sheet = input.task.sheet;
    const audit = qfpOpsSheet_('MASTER_ID', 'Operations Activity');
    const row = input.row === null ? sheet.getLastRow() + 1 : input.row;
    if (request.remove && input.row === null) qfpFail_('changed', 'Select a closure to remove.');
    let who;
    if (request.confirmation) {
      if (request.remove || input.previous[2] || qfpProperties_().getProperty('closure-notified:' + input.key)) qfpFail_('notified', 'This closure is ineligible for notification.');
      if (qfpProperties_().getProperty('ENABLE_CLOSURE_EMAILS') !== 'true') {
        qfpFail_('read-only', 'Closure email is disabled for this environment.');
      }
      who = qfpClosureRecipients_(input);
      if (qfpClosureVersion_(input, who) !== request.confirmation) {
        qfpFail_('changed', 'The closure or recipients changed. Preview again before sending.');
      }
    }
    const id = Utilities.getUuid();
    const after = request.remove ? ['', '', input.previous[2]] : [input.key, input.reason, input.previous[2]];
    qfpAudit_(audit, actor, 'closures', 'Closure pending', row, input.previous, after, id);
    const range = sheet.getRange(row, 1, 1, 2);
    if (request.remove) {
      const oldKey = qfpClosureRowDate_(sheet, row);
      if (input.previous[2] && oldKey) qfpProperties_().setProperty('closure-notified:' + oldKey, 'true');
      range.clearContent();
    }
    else range.setValues([[input.date, input.reason]]);
    if (who) {
      // The patched legacy sender accepts the approved recipients and uses our held ScriptLock.
      qfpProperties_().setProperty('closure-notified:' + input.key, 'true');
      closureProcessRow_(sheet, row, who);
      after[2] = sheet.getRange(row, 3).getDisplayValue();
    }
    qfpAudit_(audit, actor, 'closures', request.remove ? 'Closure removed' : 'Closure saved', row, input.previous, after, id);
    return { notification: after[2] };
  });
}
