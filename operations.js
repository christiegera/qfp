'use strict';

const tasks = {
  scheduling: 'Volunteer scheduling', directory: 'Volunteer directory', applications: 'Applications',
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
  closures: 'Use the existing closure workflow to change a closure or notify volunteers.',
  previews: 'Previews use sample data and do not submit attendance or send messages.'
};

const byId = id => document.getElementById(id);
const status = byId('status');
let googleToken = '';
let currentTask = 'scheduling';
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
for (const [task, name] of Object.entries(tasks)) {
  const button = document.createElement('button');
  button.textContent = name;
  button.dataset.task = task;
  button.onclick = () => {
    currentTask = task;
    offset = 0;
    byId('query').value = '';
    load();
  };
  byId('tasks').append(button);
}

async function load() {
  const revision = ++latest;
  const task = currentTask;
  const records = byId('records');
  records.replaceChildren();
  status.textContent = '';
  byId('title').textContent = tasks[task];
  byId('guidance').textContent = guidance[task] || '';
  byId('pagination').hidden = true;
  byId('search').hidden = ['history', 'previews'].includes(task);
  byId('add').hidden = true;
  for (const item of byId('tasks').children) {
    if (item.dataset.task === task) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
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
    status.textContent = !result.rows.length ? 'No records found.' :
      result.valid === false ? 'The sheet layout needs review. Editing is disabled.' :
      !result.editable.length && task !== 'history' ? 'Available for review only.' : '';
    byId('add').hidden = !result.create;
    byId('add').onclick = () => edit(null, result);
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
      if (result.editable.length) article.append(actionButton('Edit record', () => edit(record, result)));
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
  byId('edit-title').textContent = record ? 'Edit record' : 'Add record';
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
byId('prev').onclick = () => { offset -= 30; load(); };
byId('next').onclick = () => { offset += 30; load(); };
