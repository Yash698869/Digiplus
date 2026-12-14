import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  CELLS_CSV,
  DATA_DIR,
  EPOCH_START_MS,
  INTERVAL_MS,
  TOTAL_SLOTS,
  VALID_AVAIL_MAX,
  VALID_AVAIL_MIN,
  getRuntimeConfig,
} from './config.js';
import {
  CHANGE_REQUEST_PATH,
  STATE_SNAPSHOT_PATH,
  buildCellsMapFromSnapshot,
  ensureBaseSnapshot,
  recomputeCellArrays,
  saveStateSnapshot,
} from './state.js';
import { detectIncidents } from '../detect/incidents.js';
import { detectSleepingCells } from '../detect/sleeping.js';

export const LATE_CSV = path.join(DATA_DIR, 'kpi_late.csv');

function formatDurationMs(ms) {
  const abs = Math.abs(ms);
  const totalSec = Math.floor(abs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return `${h}h ${m}m (${(ms / 3600000).toFixed(2)}h)`;
}

async function loadCellsCsvMeta(cellsPath = CELLS_CSV) {
  const map = new Map();
  const rl = readline.createInterface({
    input: fs.createReadStream(cellsPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let first = true;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    if (first) {
      first = false;
      if (line.startsWith('cell_id,')) continue;
    }
    const [cell_id, site_id, cluster, vendor, band_mhz, status, decommissioned_at = ''] =
      line.split(',');
    map.set(cell_id, {
      cell_id,
      site_id,
      cluster,
      vendor,
      band_mhz: Number(band_mhz),
      status,
      decommissioned_at: decommissioned_at || null,
    });
  }
  return map;
}

export function diffIncidentSets(beforeList, afterList) {
  const created = [];
  const removed = [];
  const split = [];
  const shortened = [];
  const extended = [];

  const beforeBySite = new Map();
  const afterBySite = new Map();

  for (const inc of beforeList) {
    if (!beforeBySite.has(inc.site)) beforeBySite.set(inc.site, []);
    beforeBySite.get(inc.site).push(inc);
  }
  for (const inc of afterList) {
    if (!afterBySite.has(inc.site)) afterBySite.set(inc.site, []);
    afterBySite.get(inc.site).push(inc);
  }

  const overlap = (a, b) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);

  const allSites = new Set([...beforeBySite.keys(), ...afterBySite.keys()]);
  for (const site of [...allSites].sort()) {
    const bList = beforeBySite.get(site) || [];
    const aList = afterBySite.get(site) || [];

    for (const b of bList) {
      const hits = aList.filter((a) => overlap(b, a));
      if (hits.length === 0) {
        removed.push(b);
      } else if (hits.length > 1) {
        split.push({ before: b, after: hits });
      } else {
        const a = hits[0];
        if (a.start !== b.start || a.end !== b.end) {
          if (a.durationMin > b.durationMin) extended.push({ before: b, after: a });
          else if (a.durationMin < b.durationMin) shortened.push({ before: b, after: a });
        }
      }
    }

    for (const a of aList) {
      const hits = bList.filter((b) => overlap(b, a));
      if (hits.length === 0) {
        created.push(a);
      }
    }
  }

  return { created, removed, split, shortened, extended };
}

export async function applyLateIncremental({
  latePath = LATE_CSV,
  cellsPath = CELLS_CSV,
  saveSnapshot = true,
  configOverrides = {},
} = {}) {
  const cfg = getRuntimeConfig(configOverrides);
  const snapshot = await ensureBaseSnapshot(cfg);
  let cellsCsvMeta;
  if (fs.existsSync(cellsPath)) {
    cellsCsvMeta = await loadCellsCsvMeta(cellsPath);
  } else {
    cellsCsvMeta = new Map(
      Object.entries(snapshot.cells).map(([cid, entry]) => [cid, entry.meta || { cell_id: cid }]),
    );
  }

  // Build initial cells Map from snapshot BEFORE applying late rows
  const cellsMap = buildCellsMapFromSnapshot(snapshot, cfg);

  // Also capture baseline summary & rule=3-only summary on base data before mutating snapshot
  const baseInc2 = await detectIncidents(cellsMap, { config: { ...cfg, INCIDENT_MIN_INTERVALS: 2 } });
  const baseSleep = await detectSleepingCells(cellsMap, baseInc2.incidents, {
    config: cfg,
    writeOutput: false,
  });

  const rule3Inc = await detectIncidents(cellsMap, { config: { ...cfg, INCIDENT_MIN_INTERVALS: 3 } });
  const rule3Sleep = await detectSleepingCells(cellsMap, rule3Inc.incidents, {
    config: cfg,
    writeOutput: false,
  });

  const baseTotals = { ...snapshot.totals };

  // Stream kpi_late.csv line-by-line
  const rl = readline.createInterface({
    input: fs.createReadStream(latePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let rowCount = 0;
  let malformedRows = 0;
  let lateSeqMin = Infinity;
  let lateSeqMax = -Infinity;
  let fillCount = 0;
  let replaceCandidateCount = 0;
  let replaceWinCount = 0;
  let replaceIgnoredCount = 0;
  let intraLateDuplicates = 0;
  let rowsAfterDecommissioned = 0;
  const unknownCells = new Set();
  const seenLatePairs = new Set();
  const parsedLateRows = [];

  let isFirst = true;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isFirst) {
      isFirst = false;
      if (line.startsWith('ingest_seq,')) continue;
    }

    rowCount += 1;
    const cols = line.split(',');
    if (cols.length !== 9) {
      malformedRows += 1;
      continue;
    }

    const [rawSeq, rawTs, cellId, rawDl, rawPrb, rawRrc, rawDrop, rawAtt, rawAvail] = cols;
    const ingestSeq = Number(rawSeq);
    const tsMs = Date.parse(rawTs);
    const dlBytes = Number(rawDl);
    const prbVal = rawPrb === '' ? null : Number(rawPrb);
    const rrcConn = Number(rawRrc);
    const dropCalls = Number(rawDrop);
    const callAttempts = Number(rawAtt);
    const availSec = Number(rawAvail);

    if (
      !cellId ||
      !Number.isFinite(ingestSeq) ||
      !Number.isFinite(tsMs) ||
      !Number.isFinite(dlBytes) ||
      dlBytes < 0 ||
      (prbVal !== null && (!Number.isFinite(prbVal) || prbVal < 0)) ||
      !Number.isFinite(rrcConn) ||
      rrcConn < 0 ||
      !Number.isFinite(dropCalls) ||
      dropCalls < 0 ||
      !Number.isFinite(callAttempts) ||
      callAttempts < 0 ||
      !Number.isFinite(availSec) ||
      availSec < VALID_AVAIL_MIN ||
      availSec > VALID_AVAIL_MAX
    ) {
      malformedRows += 1;
      continue;
    }

    const slot = (tsMs - EPOCH_START_MS) / INTERVAL_MS;
    if (!Number.isInteger(slot) || slot < 0 || slot >= TOTAL_SLOTS) {
      malformedRows += 1;
      continue;
    }

    if (ingestSeq < lateSeqMin) lateSeqMin = ingestSeq;
    if (ingestSeq > lateSeqMax) lateSeqMax = ingestSeq;

    const meta = cellsCsvMeta.get(cellId);
    if (!meta) {
      unknownCells.add(cellId);
    } else if (meta.decommissioned_at && tsMs > Date.parse(meta.decommissioned_at)) {
      rowsAfterDecommissioned += 1;
    }

    const pairKey = `${cellId}|${slot}`;
    if (seenLatePairs.has(pairKey)) {
      intraLateDuplicates += 1;
    } else {
      seenLatePairs.add(pairKey);
    }

    parsedLateRows.push([
      slot,
      ingestSeq,
      dlBytes,
      prbVal,
      rrcConn,
      dropCalls,
      callAttempts,
      availSec,
      cellId,
      tsMs,
    ]);
  }

  // Compute min lateness vs overall latest ts
  let latestOverallTsMs = snapshot.latestTsMs || -Infinity;
  for (const r of parsedLateRows) {
    if (r[9] > latestOverallTsMs) latestOverallTsMs = r[9];
  }
  let minLatenessMs = Infinity;
  let minFillLatenessMs = Infinity;
  let maxLatenessMs = 0;
  for (const r of parsedLateRows) {
    const lateness = latestOverallTsMs - r[9];
    if (lateness < minLatenessMs) minLatenessMs = lateness;
    if (lateness > maxLatenessMs) maxLatenessMs = lateness;
    if (r[9] < latestOverallTsMs && lateness < minFillLatenessMs) {
      minFillLatenessMs = lateness;
    }
  }

  // Apply R1 per (cell, slot) and collect dirty cells
  const dirtyCells = new Set();
  const slotMapByCell = new Map();

  for (const row of parsedLateRows) {
    const [slot, ingestSeq, dlBytes, prbVal, rrcConn, dropCalls, callAttempts, availSec, cellId] =
      row;

    let cellEntry = snapshot.cells[cellId];
    if (!cellEntry) {
      cellEntry = {
        meta: cellsCsvMeta.get(cellId) || { cell_id: cellId },
        cleanReadingCount: 0,
        totalBytes: 0,
        prbSum: 0,
        prbCount: 0,
        restarts: 0,
        duplicatesDropped: 0,
        readings: [],
      };
      snapshot.cells[cellId] = cellEntry;
    }

    let slotMap = slotMapByCell.get(cellId);
    if (!slotMap) {
      slotMap = new Map(cellEntry.readings.map((r) => [r[0], r]));
      slotMapByCell.set(cellId, slotMap);
    }

    const existing = slotMap.get(slot);
    if (!existing) {
      fillCount += 1;
      const newTuple = [
        slot,
        ingestSeq,
        dlBytes,
        prbVal,
        rrcConn,
        dropCalls,
        callAttempts,
        availSec,
      ];
      slotMap.set(slot, newTuple);
      dirtyCells.add(cellId);
    } else {
      replaceCandidateCount += 1;
      cellEntry.duplicatesDropped += 1;
      snapshot.totals.duplicatesDropped += 1;

      if (ingestSeq > existing[1]) {
        replaceWinCount += 1;
        slotMap.set(slot, [
          slot,
          ingestSeq,
          dlBytes,
          prbVal,
          rrcConn,
          dropCalls,
          callAttempts,
          availSec,
        ]);
        dirtyCells.add(cellId);
      } else {
        replaceIgnoredCount += 1;
      }
    }
  }

  // Recompute ONLY dirty cells from their stored readings and adjust global totals by delta
  for (const cellId of dirtyCells) {
    const cellEntry = snapshot.cells[cellId];
    const oldClean = cellEntry.cleanReadingCount;
    const oldBytes = cellEntry.totalBytes;
    const oldPrbSum = cellEntry.prbSum;
    const oldPrbCount = cellEntry.prbCount;
    const oldRestarts = cellEntry.restarts;

    cellEntry.readings = [...slotMapByCell.get(cellId).values()];
    const updatedCell = recomputeCellArrays(cellEntry, cfg);
    cellsMap.set(cellId, { ...updatedCell, cellId });

    snapshot.totals.cleanReadingCount += updatedCell.cleanReadingCount - oldClean;
    snapshot.totals.totalBytes += updatedCell.totalBytes - oldBytes;
    snapshot.totals.prbSum += updatedCell.prbSum - oldPrbSum;
    snapshot.totals.prbCount += updatedCell.prbCount - oldPrbCount;
    snapshot.totals.restarts += updatedCell.restarts - oldRestarts;
  }

  snapshot.lateApplied = true;
  snapshot.updatedAt = new Date().toISOString();
  if (saveSnapshot) {
    saveStateSnapshot(snapshot, STATE_SNAPSHOT_PATH);
  }

  // Late rows only (min_intervals = 2)
  const lateOnlyInc2 = await detectIncidents(cellsMap, {
    config: { ...cfg, INCIDENT_MIN_INTERVALS: 2 },
  });
  const lateOnlySleep = await detectSleepingCells(cellsMap, lateOnlyInc2.incidents, {
    config: cfg,
    writeOutput: false,
  });

  // Both applied (late rows + min_intervals = 3)
  const bothCfg = { ...cfg, INCIDENT_MIN_INTERVALS: 3 };
  const bothInc3 = await detectIncidents(cellsMap, { config: bothCfg });
  const bothSleep = await detectSleepingCells(cellsMap, bothInc3.incidents, {
    config: bothCfg,
    writeOutput: true,
  });

  const basePrbMean = baseTotals.prbCount > 0 ? baseTotals.prbSum / baseTotals.prbCount : 0;
  const updatedPrbMean =
    snapshot.totals.prbCount > 0 ? snapshot.totals.prbSum / snapshot.totals.prbCount : 0;

  const mkCol = (totals, prbMean, incRes, sleepRes) => ({
    A1: totals.cleanReadingCount,
    A2: Number((totals.totalBytes / cfg.GB_BYTES).toFixed(2)),
    A2_exact: totals.totalBytes / cfg.GB_BYTES,
    totalBytes: totals.totalBytes,
    A3: incRes.a3,
    A3_total: incRes.totalCount,
    A3_planned: incRes.plannedCount,
    A4: Number(prbMean.toFixed(2)),
    A4_exact: prbMean,
    A5: sleepRes.suspects.length,
    restarts: totals.restarts,
    duplicates: totals.duplicatesDropped,
    suspects: sleepRes.suspects.map((s) => s.cellId).sort(),
  });

  const table = {
    base: mkCol(baseTotals, basePrbMean, baseInc2, baseSleep),
    lateOnly: mkCol(snapshot.totals, updatedPrbMean, lateOnlyInc2, lateOnlySleep),
    ruleOnly: mkCol(baseTotals, basePrbMean, rule3Inc, rule3Sleep),
    both: mkCol(snapshot.totals, updatedPrbMean, bothInc3, bothSleep),
  };

  // Incident diff: late rows effect under rule=3 (rule3Inc -> bothInc3) AND under rule=2 (baseInc2 -> lateOnlyInc2)
  const incidentDiffUnderRule3 = diffIncidentSets(rule3Inc.incidents, bothInc3.incidents);
  const incidentDiffFromBase = diffIncidentSets(baseInc2.incidents, bothInc3.incidents);

  const sleepingChanged =
    JSON.stringify(table.base.suspects) !== JSON.stringify(table.both.suspects);

  const audit = {
    rowCount,
    malformedRows,
    baseSeqMin: snapshot.baseSeqMin,
    baseSeqMax: snapshot.baseSeqMax,
    lateSeqMin,
    lateSeqMax,
    fillCount,
    replaceCandidateCount,
    replaceWinCount,
    replaceIgnoredCount,
    intraLateDuplicates,
    unknownCells: [...unknownCells],
    rowsAfterDecommissioned,
    latestOverallTs: new Date(latestOverallTsMs).toISOString(),
    minLatenessMs,
    minLatenessLabel: formatDurationMs(minLatenessMs),
    minFillLatenessMs,
    minFillLatenessLabel: Number.isFinite(minFillLatenessMs) ? formatDurationMs(minFillLatenessMs) : 'N/A',
    maxLatenessMs,
    maxLatenessLabel: formatDurationMs(maxLatenessMs),
    dirtyCellCount: dirtyCells.size,
  };

  const changeRequestSummary = {
    applied: true,
    appliedAt: new Date().toISOString(),
    lateFile: 'kpi_late.csv',
    ruleMinIntervals: 3,
    audit,
    table,
    A6: table.both.A2,
    A7: table.both.A3,
    incidentDiffUnderRule3,
    incidentDiffFromBase,
    sleepingChanged,
  };

  if (saveSnapshot) {
    fs.mkdirSync(path.dirname(CHANGE_REQUEST_PATH), { recursive: true });
    fs.writeFileSync(CHANGE_REQUEST_PATH, JSON.stringify(changeRequestSummary, null, 2));
  }

  return {
    ...changeRequestSummary,
    cells: cellsMap,
    incResult: bothInc3,
    sleepResult: bothSleep,
    totals: snapshot.totals,
    prbMean: updatedPrbMean,
    config: bothCfg,
  };
}
