import fs from 'node:fs';
import readline from 'node:readline';
import {
  CELL_STATUS,
  EPOCH_START_MS,
  INTERVAL_MS,
  IST_OFFSET_MIN,
  MAINTENANCE_CSV,
  TOTAL_SLOTS,
  getRuntimeConfig,
} from '../pipeline/config.js';

export function parseIstToUtcMs(istStr) {
  const [datePart, timePart] = istStr.trim().split(' ');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = timePart.split(':').map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - IST_OFFSET_MIN * 60 * 1000;
}

export async function loadMaintenanceWindows(maintenancePath = MAINTENANCE_CSV) {
  const windows = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(maintenancePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let isFirst = true;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isFirst) {
      isFirst = false;
      if (line.startsWith('ticket,')) continue;
    }

    const [ticket, site_id, activity, start_ist, end_ist] = line.split(',');
    const startMs = parseIstToUtcMs(start_ist);
    const endMs = parseIstToUtcMs(end_ist);
    windows.push({
      ticket,
      site_id,
      activity,
      start_ist,
      end_ist,
      startMs,
      endMs,
      startUtc: new Date(startMs).toISOString(),
      endUtc: new Date(endMs).toISOString(),
    });
  }
  return windows;
}

function extractCellIncidents(cells, { minIntervals, halfOpenEnd }) {
  const bySite = new Map();

  for (const cell of cells.values()) {
    const status = cell.status;
    const site = cell.meta ? cell.meta.site_id : 'UNKNOWN';

    let runStart = -1;
    for (let slot = 0; slot <= TOTAL_SLOTS; slot += 1) {
      const isDown = slot < TOTAL_SLOTS && status[slot] === CELL_STATUS.DOWN;
      if (isDown) {
        if (runStart === -1) runStart = slot;
      } else if (runStart !== -1) {
        const runLen = slot - runStart;
        if (runLen >= minIntervals) {
          const firstDownSlot = runStart;
          const lastDownSlot = slot - 1;
          const startMs = EPOCH_START_MS + firstDownSlot * INTERVAL_MS;
          const lastDownMs = EPOCH_START_MS + lastDownSlot * INTERVAL_MS;
          const endMs = halfOpenEnd ? lastDownMs + INTERVAL_MS : lastDownMs;

          let list = bySite.get(site);
          if (!list) {
            list = [];
            bySite.set(site, list);
          }
          list.push({
            site,
            cellId: cell.cellId,
            startMs,
            endMs,
          });
        }
        runStart = -1;
      }
    }
  }

  return bySite;
}

function mergeSiteIncidents(bySite, { mergeTouching }) {
  const merged = [];

  for (const [site, rawList] of bySite.entries()) {
    rawList.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

    let current = null;
    for (const item of rawList) {
      if (!current) {
        current = {
          site,
          cells: new Set([item.cellId]),
          startMs: item.startMs,
          endMs: item.endMs,
        };
        continue;
      }

      const overlaps = mergeTouching
        ? item.startMs <= current.endMs
        : item.startMs < current.endMs;

      if (overlaps) {
        current.cells.add(item.cellId);
        if (item.endMs > current.endMs) current.endMs = item.endMs;
      } else {
        merged.push(current);
        current = {
          site,
          cells: new Set([item.cellId]),
          startMs: item.startMs,
          endMs: item.endMs,
        };
      }
    }
    if (current) merged.push(current);
  }

  merged.sort((a, b) => a.startMs - b.startMs || a.site.localeCompare(b.site));
  return merged;
}

function classifyIncidents(mergedSites, maintenanceWindows, { boundaryInclusive }) {
  const winBySite = new Map();
  for (const w of maintenanceWindows) {
    let arr = winBySite.get(w.site_id);
    if (!arr) {
      arr = [];
      winBySite.set(w.site_id, arr);
    }
    arr.push(w);
  }

  const matchedTickets = new Set();
  const incidents = mergedSites.map((inc, idx) => {
    const siteWindows = winBySite.get(inc.site) || [];
    let matchedWin = null;

    for (const w of siteWindows) {
      const fits = boundaryInclusive
        ? w.startMs <= inc.startMs && inc.endMs <= w.endMs
        : w.startMs < inc.startMs && inc.endMs < w.endMs;
      if (fits) {
        matchedWin = w;
        matchedTickets.add(w.ticket);
        break;
      }
    }

    const planned = matchedWin !== null;
    return {
      id: `INC-${String(idx + 1).padStart(3, '0')}`,
      site: inc.site,
      cells: [...inc.cells].sort(),
      start: new Date(inc.startMs).toISOString(),
      end: new Date(inc.endMs).toISOString(),
      durationMin: (inc.endMs - inc.startMs) / 60000,
      planned,
      ticket: planned ? matchedWin.ticket : null,
      activity: planned ? matchedWin.activity : null,
    };
  });

  const unmatchedMaintenance = maintenanceWindows.filter((w) => !matchedTickets.has(w.ticket));
  const plannedCount = incidents.filter((i) => i.planned).length;
  const unplannedCount = incidents.length - plannedCount;

  return {
    incidents,
    totalCount: incidents.length,
    plannedCount,
    a3: unplannedCount,
    unmatchedMaintenance,
  };
}

export async function detectIncidents(cells, options = {}) {
  const cfg = options.config || getRuntimeConfig();
  const minIntervals = options.minIntervals ?? cfg.INCIDENT_MIN_INTERVALS;
  const mergeTouching = options.mergeTouching ?? cfg.MERGE_TOUCHING;
  const boundaryInclusive = options.boundaryInclusive ?? cfg.BOUNDARY_INCLUSIVE;
  const halfOpenEnd = options.halfOpenEnd ?? cfg.INCIDENT_HALF_OPEN;
  const maintenanceWindows =
    options.maintenanceWindows ?? (await loadMaintenanceWindows(options.maintenancePath));

  const runVariant = (variantMergeTouching, variantHalfOpenEnd) => {
    const bySite = extractCellIncidents(cells, {
      minIntervals,
      halfOpenEnd: variantHalfOpenEnd,
    });
    const merged = mergeSiteIncidents(bySite, {
      mergeTouching: variantMergeTouching,
    });
    return classifyIncidents(merged, maintenanceWindows, { boundaryInclusive });
  };

  const primary = runVariant(mergeTouching, halfOpenEnd);

  const sensitivity = [
    { mergeTouching: false, endRule: 'lastDownTs + 5m', ...runVariant(false, true) },
    { mergeTouching: true, endRule: 'lastDownTs + 5m', ...runVariant(true, true) },
    { mergeTouching: false, endRule: 'lastDownTs', ...runVariant(false, false) },
    { mergeTouching: true, endRule: 'lastDownTs', ...runVariant(true, false) },
  ].map((s) => ({
    mergeTouching: s.mergeTouching,
    endRule: s.endRule,
    total: s.totalCount,
    planned: s.plannedCount,
    a3: s.a3,
  }));

  return {
    ...primary,
    sensitivity,
    maintenanceWindows,
  };
}
