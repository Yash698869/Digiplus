import fs from 'node:fs/promises';
import {
  BUSY_FRACTION,
  CELL_STATUS,
  EPOCH_START_MS,
  FULL_AVAIL_SEC,
  INTERVAL_MS,
  SLEEPING_JSON_PATH,
  SLEEP_MAX_CALL_ATTEMPTS,
  SLEEP_MAX_DAY1_OVERLAP_FRAC,
  SLEEP_MAX_MISSING_PER_DAY,
  SLEEP_MAX_RRC,
  SLEEP_MIN_AVAIL_300_RATIO,
  SLEEP_MIN_BASELINE_VOL,
  SLEEP_MIN_RUN_INTERVALS,
  SLEEP_RATIO,
  SLOTS_PER_DAY,
  TOTAL_SLOTS,
} from '../pipeline/config.js';

function median(values) {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function computeNetworkBusyMask(cells) {
  const netMedian = new Float64Array(TOTAL_SLOTS);
  for (let s = 0; s < TOTAL_SLOTS; s += 1) {
    const vols = [];
    for (const cell of cells.values()) {
      if (cell.status[s] !== CELL_STATUS.MISSING && cell.volume[s] > 0) {
        vols.push(cell.volume[s]);
      }
    }
    netMedian[s] = median(vols);
  }

  let peakMedian = 0;
  for (let s = 0; s < TOTAL_SLOTS; s += 1) {
    if (netMedian[s] > peakMedian) peakMedian = netMedian[s];
  }

  const threshold = peakMedian * BUSY_FRACTION;
  const busyD1 = new Uint8Array(SLOTS_PER_DAY);
  const busyD2 = new Uint8Array(SLOTS_PER_DAY);
  for (let t = 0; t < SLOTS_PER_DAY; t += 1) {
    busyD1[t] = netMedian[t] >= threshold ? 1 : 0;
    busyD2[t] = netMedian[SLOTS_PER_DAY + t] >= threshold ? 1 : 0;
  }

  return { netMedian, peakMedian, threshold, busyD1, busyD2 };
}

function longestSilentRun(cell, dayOffset, busyMask, baselineVol) {
  let bestLen = 0;
  let bestStart = -1;
  let bestEnd = -1;
  let curLen = 0;
  let curStart = -1;

  for (let t = 0; t < SLOTS_PER_DAY; t += 1) {
    if (!busyMask[t]) continue;
    const s = dayOffset + t;
    const isSilent =
      cell.status[s] === CELL_STATUS.UP &&
      cell.volume[s] < SLEEP_RATIO * baselineVol &&
      cell.rrcConn[s] <= SLEEP_MAX_RRC &&
      cell.callAttempts[s] <= SLEEP_MAX_CALL_ATTEMPTS;

    if (isSilent) {
      if (curLen === 0) curStart = t;
      curLen += 1;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
        bestEnd = t;
      }
    } else {
      curLen = 0;
    }
  }

  return { bestLen, bestStart, bestEnd };
}

function buildHourlyArrays(cell, busyD2) {
  const expectedBytes = [];
  const actualBytes = [];
  const hours = [];

  for (let h = 0; h < 24; h += 1) {
    let d1Vol = 0;
    let d2Vol = 0;
    let d1RrcSum = 0;
    let d2RrcSum = 0;
    let d1AttSum = 0;
    let d2AttSum = 0;
    let d1Count = 0;
    let d2Count = 0;
    let busySlots = 0;

    for (let k = 0; k < 12; k += 1) {
      const t = h * 12 + k;
      if (busyD2[t]) busySlots += 1;

      if (cell.status[t] !== CELL_STATUS.MISSING) {
        d1Vol += cell.volume[t];
        d1RrcSum += cell.rrcConn[t];
        d1AttSum += cell.callAttempts[t];
        d1Count += 1;
      }
      const s2 = SLOTS_PER_DAY + t;
      if (cell.status[s2] !== CELL_STATUS.MISSING) {
        d2Vol += cell.volume[s2];
        d2RrcSum += cell.rrcConn[s2];
        d2AttSum += cell.callAttempts[s2];
        d2Count += 1;
      }
    }

    expectedBytes.push(d1Vol);
    actualBytes.push(d2Vol);
    hours.push({
      hourUtc: h,
      busySlots,
      expectedBytes: d1Vol,
      actualBytes: d2Vol,
      expectedRrcAvg: d1Count > 0 ? Number((d1RrcSum / d1Count).toFixed(2)) : 0,
      actualRrcAvg: d2Count > 0 ? Number((d2RrcSum / d2Count).toFixed(2)) : 0,
      expectedCallAttemptsAvg: d1Count > 0 ? Number((d1AttSum / d1Count).toFixed(2)) : 0,
      actualCallAttemptsAvg: d2Count > 0 ? Number((d2AttSum / d2Count).toFixed(2)) : 0,
    });
  }

  return { expectedBytes, actualBytes, hours };
}

export async function detectSleepingCells(cells, incidents, options = {}) {
  const writeOutput = options.writeOutput ?? true;
  const outputPath = options.outputPath ?? SLEEPING_JSON_PATH;

  const incidentCells = new Set();
  for (const inc of incidents) {
    for (const cid of inc.cells) incidentCells.add(cid);
  }

  const { peakMedian, busyD1, busyD2 } = computeNetworkBusyMask(cells);

  const candidates = [];

  for (const cell of cells.values()) {
    if (!cell.meta || cell.meta.status !== 'active' || cell.meta.decommissioned_at) continue;
    if (incidentCells.has(cell.cellId)) continue;

    let missD1 = 0;
    let missD2 = 0;
    let presentD1 = 0;
    let presentD2 = 0;
    let avail300D1 = 0;
    let avail300D2 = 0;

    for (let t = 0; t < SLOTS_PER_DAY; t += 1) {
      if (cell.status[t] === CELL_STATUS.MISSING) {
        missD1 += 1;
      } else {
        presentD1 += 1;
        if (cell.availSec[t] === FULL_AVAIL_SEC) avail300D1 += 1;
      }

      const s2 = SLOTS_PER_DAY + t;
      if (cell.status[s2] === CELL_STATUS.MISSING) {
        missD2 += 1;
      } else {
        presentD2 += 1;
        if (cell.availSec[s2] === FULL_AVAIL_SEC) avail300D2 += 1;
      }
    }

    if (missD1 > SLEEP_MAX_MISSING_PER_DAY || missD2 > SLEEP_MAX_MISSING_PER_DAY) continue;
    if (presentD2 === 0 || avail300D2 / presentD2 < SLEEP_MIN_AVAIL_300_RATIO) continue;

    const d1BusyVols = [];
    for (let t = 0; t < SLOTS_PER_DAY; t += 1) {
      if (busyD1[t] && cell.status[t] === CELL_STATUS.UP) {
        d1BusyVols.push(cell.volume[t]);
      }
    }
    const baselineVolD1 = median(d1BusyVols);
    if (baselineVolD1 < SLEEP_MIN_BASELINE_VOL) continue;

    const runD2 = longestSilentRun(cell, SLOTS_PER_DAY, busyD2, baselineVolD1);
    const runD1 = longestSilentRun(cell, 0, busyD1, baselineVolD1);

    let d1OverlapSilent = 0;
    let d1OverlapTotal = 0;
    let d1WinVolSum = 0;
    let d2WinVolSum = 0;
    let d1WinRrcSum = 0;
    let d1WinAttSum = 0;
    let d2WinRrcMax = 0;
    let d2WinAttMax = 0;
    let d2WinPresent = 0;

    if (runD2.bestLen > 0) {
      for (let t = runD2.bestStart; t <= runD2.bestEnd; t += 1) {
        if (!busyD2[t]) continue;
        const s2 = SLOTS_PER_DAY + t;
        if (cell.status[s2] !== CELL_STATUS.MISSING) {
          d2WinPresent += 1;
          d2WinVolSum += cell.volume[s2];
          if (cell.rrcConn[s2] > d2WinRrcMax) d2WinRrcMax = cell.rrcConn[s2];
          if (cell.callAttempts[s2] > d2WinAttMax) d2WinAttMax = cell.callAttempts[s2];
        }
        if (cell.status[t] !== CELL_STATUS.MISSING) {
          d1OverlapTotal += 1;
          d1WinVolSum += cell.volume[t];
          d1WinRrcSum += cell.rrcConn[t];
          d1WinAttSum += cell.callAttempts[t];
          if (
            cell.volume[t] < SLEEP_RATIO * baselineVolD1 &&
            cell.rrcConn[t] <= SLEEP_MAX_RRC &&
            cell.callAttempts[t] <= SLEEP_MAX_CALL_ATTEMPTS
          ) {
            d1OverlapSilent += 1;
          }
        }
      }
    }

    const startUtc =
      runD2.bestLen > 0
        ? new Date(EPOCH_START_MS + (SLOTS_PER_DAY + runD2.bestStart) * INTERVAL_MS).toISOString()
        : null;
    const endUtc =
      runD2.bestLen > 0
        ? new Date(EPOCH_START_MS + (SLOTS_PER_DAY + runD2.bestEnd + 1) * INTERVAL_MS).toISOString()
        : null;

    const d1OverlapFrac = d1OverlapTotal > 0 ? d1OverlapSilent / d1OverlapTotal : 1;
    const flagged =
      runD2.bestLen >= SLEEP_MIN_RUN_INTERVALS &&
      d1OverlapFrac <= SLEEP_MAX_DAY1_OVERLAP_FRAC &&
      d1WinVolSum > SLEEP_MIN_BASELINE_VOL;

    candidates.push({
      cell,
      cellId: cell.cellId,
      site: cell.meta.site_id,
      cluster: cell.meta.cluster,
      vendor: cell.meta.vendor,
      bandMhz: cell.meta.band_mhz,
      d2Run: runD2.bestLen,
      d1Run: runD1.bestLen,
      d1OverlapSilent,
      d1OverlapTotal,
      d1OverlapFrac,
      startSlot: runD2.bestStart >= 0 ? SLOTS_PER_DAY + runD2.bestStart : null,
      endSlot: runD2.bestEnd >= 0 ? SLOTS_PER_DAY + runD2.bestEnd : null,
      startUtc,
      endUtc,
      durationMin: runD2.bestLen * 5,
      baselineVolD1,
      d1WinVolSum,
      d2WinVolSum,
      d2WinPresent,
      d1WinRrcAvg: d1OverlapTotal > 0 ? d1WinRrcSum / d1OverlapTotal : 0,
      d1WinAttAvg: d1OverlapTotal > 0 ? d1WinAttSum / d1OverlapTotal : 0,
      d2WinRrcMax,
      d2WinAttMax,
      availDay1: `${avail300D1}/${presentD1}`,
      availDay2: `${avail300D2}/${presentD2}`,
      avail300D1,
      presentD1,
      avail300D2,
      presentD2,
      flagged,
    });
  }

  candidates.sort((a, b) => b.d2Run - a.d2Run || b.d1WinVolSum - a.d1WinVolSum);

  const top25 = candidates.slice(0, 25).map((c) => ({
    cellId: c.cellId,
    d2Run: c.d2Run,
    d1Run: c.d1Run,
    d1SilentSameHrs: `${c.d1OverlapSilent}/${c.d1OverlapTotal}`,
    windowUtc: c.startUtc ? `${c.startUtc.slice(11, 16)}..${c.endUtc.slice(11, 16)}` : '-',
    d1WinVolMB: Number((c.d1WinVolSum / 1e6).toFixed(1)),
    d2WinVolMB: Number((c.d2WinVolSum / 1e6).toFixed(2)),
    d1RrcAvg: Number(c.d1WinRrcAvg.toFixed(1)),
    d2RrcMax: c.d2WinRrcMax,
    d1AttAvg: Number(c.d1WinAttAvg.toFixed(1)),
    d2AttMax: c.d2WinAttMax,
    availD2: c.availDay2,
    flagged: c.flagged,
  }));

  const suspects = candidates
    .filter((c) => c.flagged)
    .map((c) => {
      const hourly = buildHourlyArrays(c.cell, busyD2);
      const availAllDay = {
        day1Full300: c.avail300D1,
        day1Present: c.presentD1,
        day2Full300: c.avail300D2,
        day2Present: c.presentD2,
        day2Ratio: Number((c.avail300D2 / c.presentD2).toFixed(4)),
        all300Day2: c.avail300D2 === c.presentD2,
      };
      const explanation =
        `Reported avail_sec=300 on ${c.availDay2} Day-2 rows (${(availAllDay.day2Ratio * 100).toFixed(1)}%), ` +
        `but carried ${(c.d2WinVolSum / 1e6).toFixed(2)} MB (RRC max=${c.d2WinRrcMax}, attempts max=${c.d2WinAttMax}) ` +
        `for ${c.d2Run} busy intervals (${c.startUtc.slice(11, 16)}–${c.endUtc.slice(11, 16)} UTC) vs ` +
        `${(c.d1WinVolSum / 1e6).toFixed(1)} MB (RRC avg=${c.d1WinRrcAvg.toFixed(1)}, attempts avg=${c.d1WinAttAvg.toFixed(1)}) on Day 1.`;

      return {
        cellId: c.cellId,
        site: c.site,
        cluster: c.cluster,
        vendor: c.vendor,
        bandMhz: c.bandMhz,
        silentWindow: {
          start: c.startUtc,
          end: c.endUtc,
          startSlot: c.startSlot,
          endSlot: c.endSlot,
          intervals: c.d2Run,
          durationMin: c.durationMin,
        },
        availAllDay,
        day1SilentRun: c.d1Run,
        day2SilentRun: c.d2Run,
        day1OverlapSilent: c.d1OverlapSilent,
        day1OverlapTotal: c.d1OverlapTotal,
        day1WindowBytes: c.d1WinVolSum,
        day2WindowBytes: c.d2WinVolSum,
        hourlyExpectedBytes: hourly.expectedBytes,
        hourlyActualBytes: hourly.actualBytes,
        hourly: hourly.hours,
        explanation,
      };
    });

  if (writeOutput) {
    await fs.writeFile(
      outputPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          peakNetworkMedianBytes: peakMedian,
          busyFraction: BUSY_FRACTION,
          minSilentRunIntervals: SLEEP_MIN_RUN_INTERVALS,
          suspectCount: suspects.length,
          suspects,
        },
        null,
        2,
      ),
    );
  }

  return {
    suspects,
    top25,
    outputPath,
    peakNetworkMedianBytes: peakMedian,
  };
}
