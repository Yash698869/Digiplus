import { parentPort, workerData } from 'node:worker_threads';
import {
  CELL_STATUS,
  DEFAULT_PRB_SCALE,
  DEFAULT_RULES,
  EPOCH_START_MS,
  INTERVAL_MS,
  TOTAL_SLOTS,
  VALID_AVAIL_MAX,
  VALID_AVAIL_MIN,
} from './config.js';

const rules = workerData.rules || DEFAULT_RULES;
const INCLUDE_READINGS = Boolean(workerData.includeReadings);
const WATERMARK_MS = rules.WATERMARK_MS ?? rules.WATERMARK_MIN * 60 * 1000;
const VENDOR_PRB_SCALE = rules.VENDOR_PRB_SCALE || DEFAULT_RULES.VENDOR_PRB_SCALE;
const DOWN_AVAIL_MAX_SEC = rules.DOWN_AVAIL_MAX_SEC ?? DEFAULT_RULES.DOWN_AVAIL_MAX_SEC;
const DEDUP_KEEP = rules.DEDUP_KEEP || DEFAULT_RULES.DEDUP_KEEP;

const cellVendorMap = new Map(workerData.cellVendors);
const tsCache = new Map();
const cells = new Map();

function getOrCreateCell(cellId) {
  let cell = cells.get(cellId);
  if (cell) return cell;

  const vendor = cellVendorMap.get(cellId) || null;
  const vendorScale = vendor && VENDOR_PRB_SCALE[vendor] !== undefined ? VENDOR_PRB_SCALE[vendor] : DEFAULT_PRB_SCALE;

  const prb = new Float32Array(TOTAL_SLOTS);
  prb.fill(NaN);
  const rrcConn = new Float32Array(TOTAL_SLOTS);
  rrcConn.fill(NaN);
  const callAttempts = new Float32Array(TOTAL_SLOTS);
  callAttempts.fill(NaN);

  cell = {
    cellId,
    vendorScale,
    pending: new Map(),
    minPendingTsMs: Infinity,
    prevDlBytes: null,
    lastFlushedTsMs: -Infinity,
    cleanReadingCount: 0,
    totalBytes: 0,
    prbSum: 0,
    prbCount: 0,
    restarts: 0,
    duplicatesDropped: 0,
    status: new Uint8Array(TOTAL_SLOTS),
    availSec: new Uint16Array(TOTAL_SLOTS),
    volume: new Float64Array(TOTAL_SLOTS),
    prb,
    rrcConn,
    callAttempts,
    ingestSeqArr: INCLUDE_READINGS ? new Float64Array(TOTAL_SLOTS).fill(NaN) : null,
    dlBytesArr: INCLUDE_READINGS ? new Float64Array(TOTAL_SLOTS).fill(NaN) : null,
    rawPrbArr: INCLUDE_READINGS ? new Float32Array(TOTAL_SLOTS).fill(NaN) : null,
    dropCallsArr: INCLUDE_READINGS ? new Float32Array(TOTAL_SLOTS).fill(NaN) : null,
  };
  cells.set(cellId, cell);
  return cell;
}

function parseTsMs(tsStr) {
  let tsMs = tsCache.get(tsStr);
  if (tsMs !== undefined) return tsMs;
  tsMs = Date.parse(tsStr);
  if (Number.isFinite(tsMs)) {
    tsCache.set(tsStr, tsMs);
  }
  return tsMs;
}

function flushCellUpTo(cell, cutoffMs) {
  if (cell.pending.size === 0 || cell.minPendingTsMs > cutoffMs) return;

  const ready = [];
  let nextMin = Infinity;

  for (const entry of cell.pending.values()) {
    if (entry.tsMs <= cutoffMs) {
      ready.push(entry);
    } else if (entry.tsMs < nextMin) {
      nextMin = entry.tsMs;
    }
  }

  if (ready.length === 0) {
    cell.minPendingTsMs = nextMin;
    return;
  }

  ready.sort((a, b) => a.tsMs - b.tsMs);

  for (let i = 0; i < ready.length; i += 1) {
    const entry = ready[i];
    cell.pending.delete(entry.slot);
    cell.lastFlushedTsMs = entry.tsMs;
    cell.cleanReadingCount += 1;

    // R3: counter delta & restart detection in ts order after dedup
    let vol = 0;
    if (cell.prevDlBytes === null) {
      vol = 0;
    } else if (entry.dlBytes < cell.prevDlBytes) {
      cell.restarts += 1;
      vol = entry.dlBytes;
    } else {
      vol = entry.dlBytes - cell.prevDlBytes;
    }
    cell.prevDlBytes = entry.dlBytes;
    cell.volume[entry.slot] = vol;
    cell.totalBytes += vol;

    // Availability status
    cell.status[entry.slot] = entry.availSec > DOWN_AVAIL_MAX_SEC ? CELL_STATUS.UP : CELL_STATUS.DOWN;
    cell.availSec[entry.slot] = entry.availSec;

    // R7: PRB scaled by vendor, null/empty excluded from mean
    if (Number.isFinite(entry.prbScaled)) {
      cell.prb[entry.slot] = entry.prbScaled;
      cell.prbSum += entry.prbScaled;
      cell.prbCount += 1;
    }

    cell.rrcConn[entry.slot] = entry.rrcConn;
    cell.callAttempts[entry.slot] = entry.callAttempts;

    if (INCLUDE_READINGS) {
      cell.ingestSeqArr[entry.slot] = entry.ingestSeq;
      cell.dlBytesArr[entry.slot] = entry.dlBytes;
      cell.rawPrbArr[entry.slot] = entry.rawPrb;
      cell.dropCallsArr[entry.slot] = entry.dropCalls;
    }
  }

  cell.minPendingTsMs = nextMin;
}

function processLine(line) {
  const c1 = line.indexOf(',');
  if (c1 === -1) return;
  const c2 = line.indexOf(',', c1 + 1);
  if (c2 === -1) return;
  const c3 = line.indexOf(',', c2 + 1);
  if (c3 === -1) return;
  const c4 = line.indexOf(',', c3 + 1);
  if (c4 === -1) return;
  const c5 = line.indexOf(',', c4 + 1);
  if (c5 === -1) return;
  const c6 = line.indexOf(',', c5 + 1);
  if (c6 === -1) return;
  const c7 = line.indexOf(',', c6 + 1);
  if (c7 === -1) return;
  const c8 = line.indexOf(',', c7 + 1);
  if (c8 === -1) return;

  const ingestSeq = Number(line.slice(0, c1));
  const tsStr = line.slice(c1 + 1, c2);
  const cellId = line.slice(c2 + 1, c3);
  const dlBytes = Number(line.slice(c3 + 1, c4));
  const prbStr = line.slice(c4 + 1, c5);
  const rrcConn = Number(line.slice(c5 + 1, c6));
  const dropCalls = Number(line.slice(c6 + 1, c7));
  const callAttempts = Number(line.slice(c7 + 1, c8));
  const availSec = Number(line.slice(c8 + 1));

  if (!cellId || !Number.isFinite(ingestSeq) || !Number.isFinite(dlBytes) || dlBytes < 0) return;
  if (!Number.isFinite(availSec) || availSec < VALID_AVAIL_MIN || availSec > VALID_AVAIL_MAX) return;
  if (!Number.isFinite(rrcConn) || rrcConn < 0 || !Number.isFinite(dropCalls) || dropCalls < 0 || !Number.isFinite(callAttempts) || callAttempts < 0) return;

  const tsMs = parseTsMs(tsStr);
  if (!Number.isFinite(tsMs)) return;

  const slot = (tsMs - EPOCH_START_MS) / INTERVAL_MS;
  if (!Number.isInteger(slot) || slot < 0 || slot >= TOTAL_SLOTS) return;

  const cell = getOrCreateCell(cellId);

  let rawPrb = NaN;
  let prbScaled = NaN;
  if (prbStr !== '') {
    const prbVal = Number(prbStr);
    if (Number.isFinite(prbVal) && prbVal >= 0) {
      rawPrb = prbVal;
      prbScaled = prbVal * cell.vendorScale;
    }
  }

  // R1: Deduplicate by (cell_id, ts) according to DEDUP_KEEP rule
  const existing = cell.pending.get(slot);
  if (existing) {
    cell.duplicatesDropped += 1;
    let shouldReplace = false;
    if (DEDUP_KEEP === 'highest_seq') shouldReplace = ingestSeq > existing.ingestSeq;
    else if (DEDUP_KEEP === 'lowest_seq') shouldReplace = ingestSeq < existing.ingestSeq;
    else if (DEDUP_KEEP === 'last') shouldReplace = true;
    else if (DEDUP_KEEP === 'first') shouldReplace = false;

    if (shouldReplace) {
      existing.ingestSeq = ingestSeq;
      existing.dlBytes = dlBytes;
      existing.rawPrb = rawPrb;
      existing.prbScaled = prbScaled;
      existing.rrcConn = rrcConn;
      existing.dropCalls = dropCalls;
      existing.callAttempts = callAttempts;
      existing.availSec = availSec;
    }
    return;
  }

  if (tsMs <= cell.lastFlushedTsMs) {
    cell.duplicatesDropped += 1;
    return;
  }

  cell.pending.set(slot, {
    ingestSeq,
    tsMs,
    slot,
    dlBytes,
    rawPrb,
    prbScaled,
    rrcConn,
    dropCalls,
    callAttempts,
    availSec,
  });

  if (tsMs < cell.minPendingTsMs) {
    cell.minPendingTsMs = tsMs;
  }
}

parentPort.on('message', (msg) => {
  if (msg.type === 'batch') {
    const { lines, latestTsSeenMs } = msg;
    for (let i = 0; i < lines.length; i += 1) {
      processLine(lines[i]);
    }
    const cutoffMs = latestTsSeenMs - WATERMARK_MS;
    for (const cell of cells.values()) {
      if (cell.minPendingTsMs <= cutoffMs) {
        flushCellUpTo(cell, cutoffMs);
      }
    }
    return;
  }

  if (msg.type === 'end') {
    let cleanReadingCount = 0;
    let totalBytes = 0;
    let prbSum = 0;
    let prbCount = 0;
    let restarts = 0;
    let duplicatesDropped = 0;

    const cellResults = [];
    const transferList = [];

    for (const cell of cells.values()) {
      flushCellUpTo(cell, Infinity);

      cleanReadingCount += cell.cleanReadingCount;
      totalBytes += cell.totalBytes;
      prbSum += cell.prbSum;
      prbCount += cell.prbCount;
      restarts += cell.restarts;
      duplicatesDropped += cell.duplicatesDropped;

      const cellOut = {
        cellId: cell.cellId,
        cleanReadingCount: cell.cleanReadingCount,
        totalBytes: cell.totalBytes,
        prbSum: cell.prbSum,
        prbCount: cell.prbCount,
        restarts: cell.restarts,
        duplicatesDropped: cell.duplicatesDropped,
        status: cell.status,
        availSec: cell.availSec,
        volume: cell.volume,
        prb: cell.prb,
        rrcConn: cell.rrcConn,
        callAttempts: cell.callAttempts,
      };

      transferList.push(
        cell.status.buffer,
        cell.availSec.buffer,
        cell.volume.buffer,
        cell.prb.buffer,
        cell.rrcConn.buffer,
        cell.callAttempts.buffer,
      );

      if (INCLUDE_READINGS) {
        cellOut.ingestSeqArr = cell.ingestSeqArr;
        cellOut.dlBytesArr = cell.dlBytesArr;
        cellOut.rawPrbArr = cell.rawPrbArr;
        cellOut.dropCallsArr = cell.dropCallsArr;
        transferList.push(
          cell.ingestSeqArr.buffer,
          cell.dlBytesArr.buffer,
          cell.rawPrbArr.buffer,
          cell.dropCallsArr.buffer,
        );
      }

      cellResults.push(cellOut);
    }

    parentPort.postMessage(
      {
        type: 'done',
        cleanReadingCount,
        totalBytes,
        prbSum,
        prbCount,
        restarts,
        duplicatesDropped,
        cells: cellResults,
      },
      transferList,
    );
  }
});
