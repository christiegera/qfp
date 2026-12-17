window.QFPHome = {
  async request(action, fields = {}) {
    const endpoint = window.QFP_HOME_CONFIG.api;
    if (!endpoint) throw new Error('The volunteer service is temporarily unavailable.');
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      body: JSON.stringify({ ...fields, action })
    });
    if (!response.ok) throw new Error('The volunteer service is temporarily unavailable.');
    const result = await response.json();
    if (!result.ok) throw new Error(result.message);
    return result.data;
  }
};
