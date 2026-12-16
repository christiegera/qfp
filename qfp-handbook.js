(async function () {
  const sections = document.querySelectorAll('[data-private-handbook]');
  let resources;
  let notice = 'Enter the volunteer access code to view these resources.';
  if (QFP.hasToken()) {
    try {
      resources = await QFP.request('handbook');
    } catch (error) {
      if (error.code !== 'locked') notice = error.message;
    }
  }
  for (const section of sections) {
    if (resources) {
      // Content comes from the pantry-maintained private Apps Script file.
      section.innerHTML = resources[section.dataset.privateHandbook] || '';
    } else {
      const text = document.createElement('p');
      text.textContent = notice;
      section.append(text);
      QFP.controls(section, 'attendance', false);
    }
  }
})();
