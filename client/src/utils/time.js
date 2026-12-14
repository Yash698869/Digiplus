export const EPOCH_START_MS = Date.parse('2026-12-07T00:00:00Z');
export const INTERVAL_MS = 5 * 60 * 1000;
export const TOTAL_SLOTS = 576;
export const IST_OFFSET_MS = 330 * 60 * 1000;

export const GRID_STATUS_META = [
  { code: 0, key: 'up', label: 'Up', color: '#22c55e', rgb: [34, 197, 94] },
  { code: 1, key: 'down', label: 'Down (Unplanned)', color: '#ef4444', rgb: [239, 68, 68] },
  { code: 2, key: 'missing', label: 'Missing', color: '#475569', rgb: [71, 85, 105] },
  { code: 3, key: 'decommissioned', label: 'Decommissioned', color: '#1e293b', rgb: [30, 41, 59] },
  { code: 4, key: 'sleeping', label: 'Sleeping Suspect', color: '#a855f7', rgb: [168, 85, 247] },
  { code: 5, key: 'planned_down', label: 'Planned Down', color: '#f59e0b', rgb: [245, 158, 11] },
];

export function formatMs(ms, tz = 'UTC') {
  const offset = tz === 'IST' ? IST_OFFSET_MS : 0;
  const d = new Date(ms + offset);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} ${tz}`;
}

export function formatIso(isoStr, tz = 'UTC') {
  return formatMs(Date.parse(isoStr), tz);
}

export function slotToMs(slot) {
  return EPOCH_START_MS + slot * INTERVAL_MS;
}

export function slotToLabel(slot, tz = 'UTC') {
  return formatMs(slotToMs(slot), tz);
}

export function formatInt(n) {
  return Number(n || 0).toLocaleString();
}
