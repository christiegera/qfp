(function () {
  'use strict';
  const key = 'qfp-access-token';
  const preview = new URLSearchParams(location.search).has('preview');
  let token = '';
  try { if (!preview) token = localStorage.getItem(key) || ''; } catch (_) {}

  async function request(action, fields = {}) {
    if (preview) throw new Error('Preview does not connect to pantry data.');
    const endpoint = window.QFP_CONFIG.api;
    if (!endpoint) throw new Error('The pantry service has not been configured.');
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      body: JSON.stringify({ ...fields, action, token })
    });
    if (!response.ok) throw new Error('The pantry service is unavailable.');
    const result = await response.json();
    if (!result.ok) {
      const error = new Error(result.message);
      error.code = result.code;
      throw error;
    }
    return result.data;
  }

  function message(parent, text) {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = text;
    parent.append(status);
    return status;
  }

  function controls(parent, scope, unlocked) {
    const form = document.createElement('form');
    form.className = 'qfp-access';
    const button = document.createElement('button');
    button.type = 'submit';
    form.append(button);
    let input;
    if (unlocked) {
      button.textContent = 'Forget access on this device';
    } else {
      const label = document.createElement('label');
      label.textContent = scope === 'board' ? 'Smart board setup code' :
        scope === 'kiosk' ? 'Pantry kiosk setup code' : 'Volunteer access code';
      input = document.createElement('input');
      input.type = 'password';
      input.required = true;
      label.append(input);
      form.prepend(label);
      button.textContent = 'Unlock';
    }
    const status = message(form, '');
    parent.append(form);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      button.disabled = true;
      try {
        if (unlocked) {
          try { await request('forget'); } finally {
            token = '';
            localStorage.removeItem(key);
            Object.keys(localStorage).filter(key => /^qfp_(checkins|infoskip)_/.test(key)).forEach(key => localStorage.removeItem(key));
            location.reload();
          }
        } else {
          const result = await request('unlock', { scope, code: input.value });
          localStorage.setItem(key, result.token);
          location.reload();
        }
      } catch (error) {
        status.textContent = error.message;
        button.disabled = false;
      }
    });
  }

  async function gate(scope, start, personal) {
    const panel = document.getElementById('qfp-gate');
    const content = document.getElementById('qfp-protected');
    if (preview) {
      panel.hidden = true;
      content.hidden = false;
      start();
      return;
    }
    try {
      if (!token) throw new Error('Enter the pantry access code to continue.');
      await request('session', { scope });
      panel.hidden = true;
      content.hidden = false;
      start();
    } catch (error) {
      if (personal) {
        panel.hidden = true;
        personal();
      } else {
        message(panel, error.message);
        controls(panel, scope, false);
      }
    }
  }

  window.addEventListener('storage', event => {
    if (event.key === key && event.newValue !== token) location.reload();
  });

  window.QFP = {
    preview, request, controls, gate,
    hasToken: () => Boolean(token),
    csv: (scope, sheet) => request('csv', { scope, sheet })
  };
})();
