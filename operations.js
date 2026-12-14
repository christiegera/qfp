'use strict';

const tasks = {
  home: 'Start here', scheduling: 'Volunteer scheduling', directory: 'Volunteer directory', applications: 'Applications',
  bags: 'Bag packing', drivers: 'GAH drivers', helpers: 'GAH helpers', supervisors: 'Supervisors',
  hours: 'Volunteer hours', communications: 'Communications and opt-outs', closures: 'Closures',
  menu: 'Weekly menu', announcements: 'Announcements', drives: 'Food drives', fund: 'Fundraising',
  previews: 'Display previews', history: 'Activity history'
};

const guidance = {
  bags: 'Assignment and backup edits change the recurring schedule. One-time substitutions require the existing workflow.',
  menu: 'Enter a Sunday in Week Of on the first row of a menu. Add following rows in the same order as they should appear on the board.',
  announcements: 'Leave the start or end date blank for an open-ended schedule. Clear the message to remove an announcement from rotation.',
  drives: 'Leave the date blank for an ongoing drive.',
  closures: 'Save a closure to update the calendar. Preview recipients before sending an email. Removing a closure does not email a reopening notice.',
  previews: 'Previews use sample data and do not submit attendance or send messages.'
};

const byId = id => document.getElementById(id);
const status = byId('status');
let googleToken = '';
let currentTask = 'home';
let offset = 0;
let latest = 0;
let recordToEdit;
let labelsToEdit;
let columnsToEdit;

function admin(action, fields = {}) {
  return QFP.request(action, { ...fields, googleToken });
}

function signedOut(message = '') {
  googleToken = '';
  latest++;
  byId('workspace').hidden = true;
  byId('records').replaceChildren();
  byId('login').hidden = false;
  byId('logout').hidden = true;
  if (byId('editor').open) byId('editor').close();
  if (byId("closure-editor").open) byId("closure-editor").close();
  status.textContent = message;
}

function handle(error, target = status) {
  if (['denied', 'google'].includes(error.code)) signedOut(error.message);
  else target.textContent = error.message;
}

const googleScript = document.createElement('script');
googleScript.src = 'https://accounts.google.com/gsi/client';
googleScript.async = true;
if (QFP_CONFIG.googleClientId) document.head.append(googleScript);

byId('login').onclick = () => {
  if (!QFP_CONFIG.googleClientId || !QFP_CONFIG.api) {
    status.textContent = 'Google sign-in and the pantry service must be configured.';
    return;
  }
  if (!window.google?.accounts?.oauth2) {
    status.textContent = 'Google sign-in is still loading. Try again shortly.';
    return;
  }
  google.accounts.oauth2.initTokenClient({
    client_id: QFP_CONFIG.googleClientId,
    scope: 'openid email',
    error_callback: () => { status.textContent = 'Google sign-in did not finish. Try again.'; },
    callback: async result => {
      if (!result.access_token) return signedOut('Google sign-in did not finish.');
      googleToken = result.access_token;
      try {
        const session = await admin('adminSession');
        byId('login').hidden = true;
        byId('logout').hidden = false;
        byId('workspace').hidden = false;
        await load();
        if (googleToken) status.textContent = 'Signed in as ' + session.actor;
      } catch (error) { signedOut(error.message); }
    }
  }).requestAccessToken();
};

byId('logout').onclick = () => signedOut('Signed out.');
const taskGroups = {
  Overview: ['home', 'closures', 'history'],
  Volunteers: ['scheduling', 'directory', 'applications', 'supervisors', 'hours', 'communications'],
  'Food and pickups': ['bags', 'drivers', 'helpers', 'menu', 'drives', 'fund'],
  Displays: ['announcements', 'previews']
};
for (const [label, keys] of Object.entries(taskGroups)) {
  const group = document.createElement('div');
  group.className = 'task-group';
  const heading = document.createElement('h2');
  heading.textContent = label;
  group.append(heading);
  const options = document.createElement('optgroup');
  options.label = label;
  for (const task of keys) {
    const button = actionButton(tasks[task], () => openTask(task));
    button.dataset.task = task;
    group.append(button);
    options.append(new Option(tasks[task], task));
  }
  byId('tasks').append(group);
  byId('task-select').append(options);
}
byId('task-select').onchange = event => openTask(event.target.value);

function openTask(task) {
  currentTask = task;
  offset = 0;
  byId('query').value = '';
  byId('search-panel').open = false;
  load();
  byId('title').focus();
}

const addLabels = { menu:'Add menu item', announcements:'Add announcement', drives:'Add food drive' };
const editLabels = {
  menu:'Edit menu item', announcements:'Edit announcement', drives:'Edit food drive',
  supervisors:'Edit supervisor assignment', bags:'Edit bag-packing assignment',
  directory:'Edit contact information', drivers:'Edit driver assignment', fund:'Update amount raised'
};
const searchLabels = {
  closures:'Search closures', scheduling:'Search volunteer shifts', directory:'Search volunteers',
  menu:'Search menu items', announcements:'Search announcements'
};

async function load() {
  const revision = ++latest;
  const task = currentTask;
  const records = byId('records');
  records.replaceChildren();
  status.textContent = '';
  byId('title').textContent = tasks[task];
  byId('guidance').textContent = guidance[task] || '';
  byId('pagination').hidden = true;
  byId('search-panel').hidden = ['home', 'history', 'previews'].includes(task);
  byId('search-label').textContent = searchLabels[task] || 'Search ' + tasks[task].toLowerCase();
  byId('add').hidden = true;
  byId('task-select').value = task;
  for (const item of byId('tasks').querySelectorAll('[data-task]')) {
    if (item.dataset.task === task) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  if (task === 'home') {
    byId('title').textContent = 'Pantry at a glance';
    await renderHome(records, revision);
    return;
  }
  if (task === 'previews') {
    for (const [file, label] of [['board', 'Open smart board preview'], ['portal', 'Open kiosk preview']]) {
      const link = document.createElement('a');
      link.href = file + '.html?preview';
      link.textContent = label;
      link.target = '_blank';
      link.rel = 'noopener';
      const line = document.createElement('p');
      line.append(link);
      records.append(line);
    }
    return;
  }

  status.textContent = 'Loading records…';
  try {
    const result = await admin('adminRead', { task, offset, query: byId('query').value });
    if (revision !== latest) return;
    status.textContent = !result.rows.length ? (byId('query').value ? 'No matches. Try a different search or clear it.' : 'There are no entries yet.') :
      result.valid === false ? 'The sheet layout needs review. Editing is disabled.' :
      !result.editable.length && !['history', 'closures'].includes(task) ? 'Available for review only.' : '';
    if (task === 'closures' && result.valid) {
      byId('add').hidden = false;
      byId('add').textContent = 'Add closure';
      byId('add').onclick = () => editClosure(null);
    } else {
      byId('add').hidden = !result.create;
      byId('add').textContent = addLabels[task] || 'Add entry';
      byId('add').onclick = () => edit(null, result);
    }
    byId('pagination').hidden = !offset && !(result.total > 30);
    byId('prev').disabled = offset === 0;
    byId('next').disabled = offset + 30 >= result.total;
    byId('page').textContent = (offset + 1) + '–' + Math.min(offset + 30, result.total) + ' of ' + result.total;
    for (const record of result.rows) {
      const article = document.createElement('article');
      const details = document.createElement('dl');
      record.values.forEach((value, index) => {
        if (!value) return;
        const heading = document.createElement('dt');
        heading.textContent = result.labels[index] || 'Column ' + (index + 1);
        const cell = document.createElement('dd');
        cell.textContent = value;
        details.append(heading, cell);
      });
      article.append(details);
      if (task === 'closures' && result.valid) article.append(actionButton('Manage closure', () => editClosure(record)));
      if (result.editable.length) article.append(actionButton(editLabels[task] || 'Edit details', () => edit(record, result)));
      if (task === 'history' && record.values[3] === 'Saved') {
        article.append(actionButton('Undo edit', async event => {
          if (!window.confirm('Undo this edit?')) return;
          event.currentTarget.disabled = true;
          try { await admin('adminUndo', { id: record.id }); await load(); }
          catch (error) { handle(error); }
        }));
      }
      records.append(article);
    }
  } catch (error) { if (revision === latest) handle(error); }
}

async function renderHome(container, revision) {
  const date = document.createElement('p');
  date.className = 'home-date';
  date.textContent = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', dateStyle: 'full'
  }).format(new Date());
  const actions = document.createElement('div');
  actions.className = 'shortcuts';
  const closure = actionButton('Add a closure', () => editClosure(null));
  closure.className = 'primary-action';
  actions.append(closure,
    actionButton('Update the weekly menu', () => openTask('menu')),
    actionButton('Post an announcement', () => openTask('announcements')));
  const cards = document.createElement('div');
  cards.className = 'home-cards';
  container.append(date, actions, cards);

  await Promise.all([
    ['scheduling', 'Upcoming volunteer assignments', 'See the shift list', 'No upcoming assignments listed.', ['Shift Date', 'Shift', 'Volunteer', 'First Name', 'Last Name']],
    ['closures', 'Scheduled closures', 'Manage closures', 'No upcoming closures listed.', ['Date', 'Reason', 'Holiday']]
  ].map(async ([task, heading, action, empty, fields]) => {
    const card = document.createElement('div');
    card.className = 'home-card';
    const title = document.createElement('h3');
    title.textContent = heading;
    const body = document.createElement('div');
    body.textContent = 'Loading…';
    card.append(title, body, actionButton(action, () => openTask(task)));
    cards.append(card);
    try {
      const result = await admin('adminRead', { task, upcoming: true });
      if (revision !== latest) return;
      const today = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
      const rows = task === 'closures'
        ? result.rows.filter(row => row.closureDate && row.closureDate >= today)
          .sort((a, b) => a.closureDate.localeCompare(b.closureDate))
        : result.rows;
      const list = document.createElement('ul');
      for (const row of rows.slice(0, 3)) {
        const item = document.createElement('li');
        item.textContent = fields.map(field => row.values[result.labels.indexOf(field)]).filter(Boolean).join(' · ');
        if (item.textContent) list.append(item);
      }
      body.replaceChildren(list.children.length ? list : document.createTextNode(empty));
    } catch (error) {
      if (revision === latest && ['denied', 'google'].includes(error.code)) handle(error);
      else body.textContent = 'Could not load this list.';
    }
  }));
}

function actionButton(label, click) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = click;
  return button;
}

function edit(record, result) {
  recordToEdit = record;
  labelsToEdit = result.labels;
  columnsToEdit = result.editable;
  byId('edit-title').textContent = record ? (editLabels[currentTask] || 'Edit details') : (addLabels[currentTask] || 'Add entry');
  byId('fields').replaceChildren();
  byId('edit-status').textContent = '';
  for (const index of columnsToEdit) {
    const label = document.createElement('label');
    label.textContent = labelsToEdit[index];
    const input = document.createElement('textarea');
    input.name = index;
    input.rows = labelsToEdit[index] === 'Message' || labelsToEdit[index] === 'Items' ? 3 : 1;
    input.value = record?.values[index] || '';
    input.maxLength = 4000;
    label.append(input);
    byId('fields').append(label);
  }
  byId('editor').showModal();
}

byId('close').onclick = () => byId('editor').close();
byId('edit').onsubmit = async event => {
  event.preventDefault();
  const button = byId('save');
  button.disabled = true;
  const changes = Object.fromEntries(new FormData(event.currentTarget));
  for (const index of columnsToEdit) {
    if (changes[index] === (recordToEdit?.values[index] || '')) delete changes[index];
  }
  try {
    await admin('adminSave', {
      task: currentTask, row: recordToEdit?.row ?? null, version: recordToEdit?.version, changes
    });
    byId('editor').close();
    await load();
  } catch (error) { handle(error, byId('edit-status')); }
  finally { button.disabled = false; }
};
byId('search').onsubmit = event => { event.preventDefault(); offset = 0; load(); };
byId('clear-search').onclick = () => { byId('query').value = ''; offset = 0; load(); };
byId('prev').onclick = () => { offset -= 30; load(); };
byId('next').onclick = () => { offset += 30; load(); };

function editClosure(record) {
  const dialog = byId('closure-editor');
  const form = byId('closure-form');
  const date = byId('closure-date');
  const reason = byId('closure-reason');
  const recipients = byId('closure-recipients');
  const message = byId('closure-status');
  const send = byId('closure-send');
  const remove = byId('closure-remove');
  const preview = byId('closure-preview');
  let confirmation = '';
  let opened = true;
  dialog.onclose = () => { opened = false; };
  date.value = record?.closureDate || '';
  reason.value = record?.values[1] || '';
  date.disabled = Boolean(record?.values[2]);
  remove.hidden = !record;
  preview.hidden = Boolean(record?.values[2]);
  function resetPreview() {
    confirmation = '';
    send.hidden = true;
    recipients.replaceChildren();
    message.textContent = '';
  }
  function fields() {
    return { row: record?.row ?? null, version: record?.version, date: date.value, reason: reason.value };
  }
  async function run(operation) {
    const buttons = [...form.querySelectorAll('button')];
    buttons.forEach(item => { item.disabled = true; });
    try { await operation(); }
    catch (error) { if (opened) handle(error, message); }
    finally { buttons.forEach(item => { item.disabled = false; }); }
  }
  async function save(options = {}) {
    const result = await admin('closureSave', { ...fields(), ...options });
    dialog.close();
    await load();
    status.textContent = options.remove ? 'Closure removed from the calendar.' : result.notification ?
      'Closure saved. ' + result.notification : 'Closure saved to the calendar.';
  }
  form.oninput = resetPreview;
  form.onsubmit = event => {
    event.preventDefault();
    run(() => save());
  };
  byId('closure-close').onclick = () => dialog.close();
  preview.onclick = () => {
    if (!form.reportValidity()) return;
    resetPreview();
    const draft = fields();
    run(async () => {
      const result = await admin('closurePreview', draft);
      if (!opened || date.value !== draft.date || reason.value !== draft.reason) return;
      confirmation = result.confirmation;
      const summary = document.createElement('p');
      summary.textContent = result.groups.length + ' inboxes to email, ' + result.noEmail.length + ' people to call or text.';
      const list = document.createElement('ul');
      for (const group of result.groups) {
        const row = document.createElement('li');
        row.textContent = group.firsts.join(', ') + ' (' + group.email + ') — ' + group.roles.join(', ');
        list.append(row);
      }
      for (const person of result.noEmail) {
        const row = document.createElement('li');
        row.textContent = [person.first, person.last, person.role, person.phone || 'No phone on file'].join(' ');
        list.append(row);
      }
      recipients.append(summary, list);
      send.hidden = false;
    });
  };
  send.onclick = () => {
    if (confirmation && form.reportValidity() && window.confirm('Save this closure and email the reviewed recipients?')) {
      run(() => save({ confirmation }));
    }
  };
  remove.onclick = () => {
    if (window.confirm('Remove this closure from the calendar? No reopening email will be sent.')) {
      run(() => save({ remove: true, date: record.closureDate }));
    }
  };
  resetPreview();
  dialog.showModal();
}
