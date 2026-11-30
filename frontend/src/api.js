const API_BASE = import.meta.env.VITE_API_URL || '';
export async function request(path, method = 'GET', body, headers = {}) {
  const response = await fetch(API_BASE + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || data.message || data.error || `Request failed (${response.status})`);
  return data;
}
export async function sampleCsv() {
  const response = await fetch(API_BASE + '/api/sample');
  if (!response.ok) throw new Error('Sample statement is unavailable.');
  return response.text();
}
