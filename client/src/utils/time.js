export const EPOCH_START_MS = Date.parse('2026-12-07T00:00:00Z');
export const INTERVAL_MS = 5 * 60 * 1000;
export const TOTAL_SLOTS = 576;
export const IST_OFFSET_MS = 330 * 60 * 1000;

export const GRID_STATUS_META = [
  { code: 0, key: 'up', label: 'Healthy', color: '#DCE8E3', rgb: [220, 232, 227] },
  { code: 1, key: 'down', label: 'Down, unplanned', color: '#C0392B', rgb: [192, 57, 43] },
  { code: 5, key: 'planned_down', label: 'Down, planned', color: '#51606B', rgb: [81, 96, 107] },
  { code: 2, key: 'missing', label: 'Missing', color: '#9AA6AC', rgb: [154, 166, 172] },
  { code: 3, key: 'decommissioned', label: 'Decommissioned', color: '#F3F5F4', rgb: [243, 245, 244] },
  { code: 4, key: 'sleeping', label: 'Sleeping suspect', color: '#5B4B9A', rgb: [91, 75, 154] },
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
