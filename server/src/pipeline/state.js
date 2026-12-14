import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CELL_STATUS,
  DEFAULT_PRB_SCALE,
  EPOCH_START_MS,
  INTERVAL_MS,
  TOTAL_SLOTS,
  getRuntimeConfig,
} from './config.js';
import { runPipeline } from './index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const OUTPUT_DIR = path.resolve(__dirname, '../../output');
export const STATE_SNAPSHOT_PATH = path.join(OUTPUT_DIR, 'state.json');
export const BASE_STATE_SNAPSHOT_PATH = path.join(OUTPUT_DIR, 'base_state.json');
export const CHANGE_REQUEST_PATH = path.join(OUTPUT_DIR, 'change_request.json');

export function buildSnapshotFromPipeline(pipeline, { lateApplied = false } = {}) {
  const cells = {};
  for (const [cellId, cell] of pipeline.cells.entries()) {
    const readings = [];
    for (let slot = 0; slot < TOTAL_SLOTS; slot += 1) {
      if (cell.status[slot] === CELL_STATUS.MISSING) continue;
      const rawPrb = cell.rawPrbArr ? cell.rawPrbArr[slot] : cell.prb[slot];
      readings.push([
        slot,
        cell.ingestSeqArr ? cell.ingestSeqArr[slot] : null,
        cell.dlBytesArr ? cell.dlBytesArr[slot] : null,
        Number.isFinite(rawPrb) ? rawPrb : null,
        Number.isFinite(cell.rrcConn[slot]) ? cell.rrcConn[slot] : 0,
        cell.dropCallsArr && Number.isFinite(cell.dropCallsArr[slot]) ? cell.dropCallsArr[slot] : 0,
        Number.isFinite(cell.callAttempts[slot]) ? cell.callAttempts[slot] : 0,
        cell.availSec[slot],
      ]);
    }
    cells[cellId] = {
      meta: cell.meta,
      cleanReadingCount: cell.cleanReadingCount,
      totalBytes: cell.totalBytes,
      prbSum: cell.prbSum,
      prbCount: cell.prbCount,
      restarts: cell.restarts,
      duplicatesDropped: cell.duplicatesDropped,
      readings,
    };
  }

  return {
    version: 1,
    lateApplied,
    createdAt: new Date().toISOString(),
    baseSeqMin: pipeline.minSeq,
    baseSeqMax: pipeline.maxSeq,
    latestTsMs: pipeline.latestTsSeenMs,
    totals: {
      cleanReadingCount: pipeline.cleanReadingCount,
      totalBytes: pipeline.totalBytes,
      prbSum: pipeline.prbSum,
      prbCount: pipeline.prbCount,
      restarts: pipeline.restarts,
      duplicatesDropped: pipeline.duplicatesDropped,
    },
    cells,
  };
}

export function saveStateSnapshot(snapshot, outPath = STATE_SNAPSHOT_PATH) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(snapshot));
  return outPath;
}

export function loadStateSnapshot(snapshotPath = STATE_SNAPSHOT_PATH) {
  return JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
}

export async function ensureBaseSnapshot(cfg = getRuntimeConfig()) {
  if (fs.existsSync(BASE_STATE_SNAPSHOT_PATH)) {
    return loadStateSnapshot(BASE_STATE_SNAPSHOT_PATH);
  }
  if (fs.existsSync(STATE_SNAPSHOT_PATH)) {
    const existing = loadStateSnapshot(STATE_SNAPSHOT_PATH);
    if (!existing.lateApplied) {
      saveStateSnapshot(existing, BASE_STATE_SNAPSHOT_PATH);
      return existing;
    }
  }
  const pipeline = await runPipeline({
    workers: cfg.DEFAULT_WORKERS,
    config: cfg,
    includeReadings: true,
  });
  const snapshot = buildSnapshotFromPipeline(pipeline, { lateApplied: false });
  saveStateSnapshot(snapshot, BASE_STATE_SNAPSHOT_PATH);
  saveStateSnapshot(snapshot, STATE_SNAPSHOT_PATH);
  return snapshot;
}

export function recomputeCellArrays(cellEntry, cfg) {
  const readings = [...cellEntry.readings].sort((a, b) => a[0] - b[0]);
  cellEntry.readings = readings;

  const vendor = cellEntry.meta?.vendor || null;
  const vendorScale =
    vendor && cfg.VENDOR_PRB_SCALE[vendor] !== undefined
      ? cfg.VENDOR_PRB_SCALE[vendor]
      : DEFAULT_PRB_SCALE;

  const status = new Uint8Array(TOTAL_SLOTS);
  const availSec = new Uint16Array(TOTAL_SLOTS);
  const volume = new Float64Array(TOTAL_SLOTS);
  const prb = new Float32Array(TOTAL_SLOTS).fill(NaN);
  const rrcConn = new Float32Array(TOTAL_SLOTS).fill(NaN);
  const callAttempts = new Float32Array(TOTAL_SLOTS).fill(NaN);

  let prevDlBytes = null;
  let totalBytes = 0;
  let prbSum = 0;
  let prbCount = 0;
  let restarts = 0;

  for (let i = 0; i < readings.length; i += 1) {
    const [slot, _seq, dlBytes, rawPrb, rrc, _drop, att, avail] = readings[i];

    let vol = 0;
    if (prevDlBytes === null) {
      vol = 0;
    } else if (dlBytes < prevDlBytes) {
      restarts += 1;
      vol = dlBytes;
    } else {
      vol = dlBytes - prevDlBytes;
    }
    prevDlBytes = dlBytes;

    volume[slot] = vol;
    totalBytes += vol;

    availSec[slot] = avail;
    status[slot] = avail <= cfg.DOWN_AVAIL_MAX_SEC ? CELL_STATUS.DOWN : CELL_STATUS.UP;

    if (rawPrb !== null && Number.isFinite(rawPrb)) {
      const scaled = rawPrb * vendorScale;
      prb[slot] = scaled;
      prbSum += scaled;
      prbCount += 1;
    }

    rrcConn[slot] = rrc;
    callAttempts[slot] = att;
  }

  cellEntry.cleanReadingCount = readings.length;
  cellEntry.totalBytes = totalBytes;
  cellEntry.prbSum = prbSum;
  cellEntry.prbCount = prbCount;
  cellEntry.restarts = restarts;

  return {
    cellId: cellEntry.meta?.cell_id || null,
    meta: cellEntry.meta || null,
    cleanReadingCount: readings.length,
    totalBytes,
    prbSum,
    prbCount,
    restarts,
    duplicatesDropped: cellEntry.duplicatesDropped,
    status,
    availSec,
    volume,
    prb,
    rrcConn,
    callAttempts,
  };
}

export function buildCellsMapFromSnapshot(snapshot, cfg) {
  const cells = new Map();
  for (const [cellId, cellEntry] of Object.entries(snapshot.cells)) {
    const computed = recomputeCellArrays(cellEntry, cfg);
    cells.set(cellId, { ...computed, cellId });
  }
  return cells;
}

export function slotToIso(slot) {
  return new Date(EPOCH_START_MS + slot * INTERVAL_MS).toISOString();
}
