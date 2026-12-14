async function requestJson(url, options = {}) {
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(body?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export function fetchSummary() {
  return requestJson('/api/summary');
}

export function fetchHourly() {
  return requestJson('/api/hourly');
}

export function fetchIncidents({ status = '', q = '' } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (q) params.set('q', q);
  const qs = params.toString();
  return requestJson(`/api/incidents${qs ? `?${qs}` : ''}`);
}

export function fetchCells() {
  return requestJson('/api/cells');
}

export async function fetchGrid() {
  const res = await fetch('/api/grid');
  if (!res.ok) {
    throw new Error(`Failed to fetch /api/grid (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return {
    rows: Number(res.headers.get('x-grid-rows') || 480),
    cols: Number(res.headers.get('x-grid-cols') || 576),
    data: new Uint8Array(buf),
  };
}

export function fetchSuspects() {
  return requestJson('/api/suspects');
}

export function fetchCellSeries(cellId) {
  return requestJson(`/api/cell/${encodeURIComponent(cellId)}/series`);
}

export function fetchMaintenance() {
  return requestJson('/api/maintenance');
}

export function fetchQuality() {
  return requestJson('/api/quality');
}

export function triggerRun(workers) {
  return requestJson('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workers }),
  });
}
