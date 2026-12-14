import fs from 'node:fs';
import mongoose from 'mongoose';
import {
  CELL_STATUS,
  DEFAULT_WORKERS,
  EPOCH_START_MS,
  GRID_CODE,
  INTERVAL_MS,
  SLOTS_PER_DAY,
  TOTAL_SLOTS,
  getRuntimeConfig,
} from './pipeline/config.js';
import { runPipeline } from './pipeline/index.js';
import {
  BASE_STATE_SNAPSHOT_PATH,
  CHANGE_REQUEST_PATH,
  STATE_SNAPSHOT_PATH,
  buildSnapshotFromPipeline,
  saveStateSnapshot,
} from './pipeline/state.js';
import { LATE_CSV, applyLateIncremental } from './pipeline/late.js';
import { detectIncidents } from './detect/incidents.js';
import { detectSleepingCells } from './detect/sleeping.js';

const { Schema } = mongoose;

const runSchema = new Schema(
  {
    A1: { type: Number, required: true },
    A2: { type: Number, required: true },
    A3: { type: Number, required: true },
    A4: { type: Number, required: true },
    A5: { type: Number, required: true },
    totalBytes: { type: Number, required: true },
    totalIncidents: { type: Number, required: true },
    plannedIncidents: { type: Number, required: true },
    duplicates: { type: Number, required: true },
    restarts: { type: Number, required: true },
    bench: {
      workers: Number,
      rawRowsRead: Number,
      elapsedMs: Number,
      rowsPerSec: Number,
    },
    benchByWorkers: Schema.Types.Mixed,
    config: Schema.Types.Mixed,
    changeRequest: Schema.Types.Mixed,
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

const hourlySchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    hourIndex: { type: Number, required: true },
    ts: { type: String, required: true },
    gb: { type: Number, required: true },
    meanPrb: { type: Number, default: null },
  },
  { versionKey: false },
);

const incidentSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    id: { type: String, required: true },
    site: { type: String, required: true, index: true },
    cells: [String],
    start: { type: String, required: true },
    end: { type: String, required: true },
    durationMin: { type: Number, required: true },
    planned: { type: Boolean, required: true, index: true },
    ticket: { type: String, default: null },
    activity: { type: String, default: null },
  },
  { versionKey: false },
);

const suspectSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    cellId: { type: String, required: true },
    site: String,
    cluster: String,
    vendor: String,
    bandMhz: Number,
    silentWindow: Schema.Types.Mixed,
    availAllDay: Schema.Types.Mixed,
    day1SilentRun: Number,
    day2SilentRun: Number,
    day1OverlapSilent: Number,
    day1OverlapTotal: Number,
    day1WindowBytes: Number,
    day2WindowBytes: Number,
    hourlyExpectedBytes: [Number],
    hourlyActualBytes: [Number],
    hourly: [Schema.Types.Mixed],
    explanation: String,
  },
  { versionKey: false },
);

const cellSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    index: { type: Number, required: true },
    cellId: { type: String, required: true, index: true },
    siteId: String,
    cluster: String,
    vendor: String,
    bandMhz: Number,
    status: String,
    decommissionedAt: { type: String, default: null },
    cleanReadingCount: Number,
    totalBytes: Number,
    prbMean: { type: Number, default: null },
    restarts: Number,
    duplicatesDropped: Number,
  },
  { versionKey: false },
);

const cellSeriesSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    cellId: { type: String, required: true, index: true },
    statusBuf: { type: Buffer, required: true },
    volumeBuf: { type: Buffer, required: true },
    prbBuf: { type: Buffer, required: true },
  },
  { versionKey: false },
);

const gridSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    rows: { type: Number, required: true },
    cols: { type: Number, required: true },
    data: { type: Buffer, required: true },
  },
  { versionKey: false },
);

export const RunModel = mongoose.models.Run || mongoose.model('Run', runSchema, 'runs');
export const HourlyModel = mongoose.models.Hourly || mongoose.model('Hourly', hourlySchema, 'hourly');
export const IncidentModel =
  mongoose.models.Incident || mongoose.model('Incident', incidentSchema, 'incidents');
export const SuspectModel =
  mongoose.models.Suspect || mongoose.model('Suspect', suspectSchema, 'suspects');
export const CellModel = mongoose.models.Cell || mongoose.model('Cell', cellSchema, 'cells');
export const CellSeriesModel =
  mongoose.models.CellSeries || mongoose.model('CellSeries', cellSeriesSchema, 'cell_series');
export const GridModel = mongoose.models.Grid || mongoose.model('Grid', gridSchema, 'grids');

let activeRun = false;

export function isRunInProgress() {
  return activeRun;
}

function buildHourlyRows(orderedCells, runId, gbBytes = 1e9) {
  const totalHours = TOTAL_SLOTS / 12;
  const rows = [];

  for (let h = 0; h < totalHours; h += 1) {
    const slotStart = h * 12;
    const slotEnd = slotStart + 12;
    let bytesSum = 0;
    let prbSum = 0;
    let prbCount = 0;

    for (let i = 0; i < orderedCells.length; i += 1) {
      const cell = orderedCells[i];
      for (let s = slotStart; s < slotEnd; s += 1) {
        bytesSum += cell.volume[s];
        const p = cell.prb[s];
        if (Number.isFinite(p)) {
          prbSum += p;
          prbCount += 1;
        }
      }
    }

    rows.push({
      runId,
      hourIndex: h,
      ts: new Date(EPOCH_START_MS + slotStart * INTERVAL_MS).toISOString(),
      gb: bytesSum / gbBytes,
      meanPrb: prbCount > 0 ? prbSum / prbCount : null,
    });
  }

  return rows;
}

function buildGridAndSeries(orderedCells, incidents, suspects, runId) {
  const numCells = orderedCells.length;
  const gridBytes = new Uint8Array(numCells * TOTAL_SLOTS);

  // Map planned-down slots per cellId
  const plannedSlotsByCell = new Map();
  for (const inc of incidents) {
    if (!inc.planned) continue;
    const startSlot = Math.max(0, Math.floor((Date.parse(inc.start) - EPOCH_START_MS) / INTERVAL_MS));
    const endSlot = Math.min(TOTAL_SLOTS, Math.ceil((Date.parse(inc.end) - EPOCH_START_MS) / INTERVAL_MS));
    for (const cid of inc.cells) {
      let mask = plannedSlotsByCell.get(cid);
      if (!mask) {
        mask = new Uint8Array(TOTAL_SLOTS);
        plannedSlotsByCell.set(cid, mask);
      }
      for (let s = startSlot; s < endSlot; s += 1) {
        mask[s] = 1;
      }
    }
  }

  // Map sleeping silent window per suspect cellId
  const suspectWinByCell = new Map();
  for (const sup of suspects) {
    suspectWinByCell.set(sup.cellId, sup.silentWindow);
  }

  const cellDocs = [];
  const seriesDocs = [];

  for (let rowIdx = 0; rowIdx < numCells; rowIdx += 1) {
    const cell = orderedCells[rowIdx];
    const meta = cell.meta || {};
    const decommMs = meta.decommissioned_at ? Date.parse(meta.decommissioned_at) : null;
    const plannedMask = plannedSlotsByCell.get(cell.cellId) || null;
    const suspectWin = suspectWinByCell.get(cell.cellId) || null;

    const cellGridRow = new Uint8Array(TOTAL_SLOTS);
    const baseOffset = rowIdx * TOTAL_SLOTS;

    for (let s = 0; s < TOTAL_SLOTS; s += 1) {
      const slotTsMs = EPOCH_START_MS + s * INTERVAL_MS;
      let code;

      if (decommMs !== null && slotTsMs >= decommMs) {
        code = GRID_CODE.DECOMMISSIONED;
      } else if (cell.status[s] === CELL_STATUS.MISSING) {
        code = GRID_CODE.MISSING;
      } else if (cell.status[s] === CELL_STATUS.DOWN) {
        code = plannedMask && plannedMask[s] === 1 ? GRID_CODE.PLANNED_DOWN : GRID_CODE.DOWN;
      } else if (
        suspectWin &&
        s >= suspectWin.startSlot &&
        s <= suspectWin.endSlot
      ) {
        code = GRID_CODE.SLEEPING;
      } else {
        code = GRID_CODE.UP;
      }

      cellGridRow[s] = code;
      gridBytes[baseOffset + s] = code;
    }

    cellDocs.push({
      runId,
      index: rowIdx,
      cellId: cell.cellId,
      siteId: meta.site_id || null,
      cluster: meta.cluster || null,
      vendor: meta.vendor || null,
      bandMhz: meta.band_mhz ?? null,
      status: meta.status || null,
      decommissionedAt: meta.decommissioned_at || null,
      cleanReadingCount: cell.cleanReadingCount,
      totalBytes: cell.totalBytes,
      prbMean: cell.prbCount > 0 ? cell.prbSum / cell.prbCount : null,
      restarts: cell.restarts,
      duplicatesDropped: cell.duplicatesDropped,
    });

    seriesDocs.push({
      runId,
      cellId: cell.cellId,
      statusBuf: Buffer.from(cellGridRow),
      volumeBuf: Buffer.from(cell.volume.buffer, cell.volume.byteOffset, cell.volume.byteLength),
      prbBuf: Buffer.from(cell.prb.buffer, cell.prb.byteOffset, cell.prb.byteLength),
    });
  }

  return {
    gridDoc: {
      runId,
      rows: numCells,
      cols: TOTAL_SLOTS,
      data: Buffer.from(gridBytes),
    },
    cellDocs,
    seriesDocs,
  };
}

export async function runAll({
  workers = DEFAULT_WORKERS,
  config: configOverrides = {},
  applyLate = undefined,
} = {}) {
  if (activeRun) {
    const err = new Error('An ingest/detection run is already in progress');
    err.statusCode = 409;
    throw err;
  }

  activeRun = true;
  try {
    const cfg = getRuntimeConfig(configOverrides);
    const shouldApplyLate =
      applyLate !== undefined
        ? Boolean(applyLate)
        : (process.env.APPLY_LATE === 'true' || fs.existsSync(CHANGE_REQUEST_PATH)) &&
          fs.existsSync(LATE_CSV);

    let cellsMap;
    let incResult;
    let sleepResult;
    let cleanReadingCount;
    let totalBytes;
    let prbMean;
    let duplicatesDropped;
    let restarts;
    let benchInfo;
    let finalCfg = cfg;
    let changeRequest = { applied: false };

    if (shouldApplyLate) {
      const startMs = performance.now();
      const lateRes = await applyLateIncremental({
        latePath: LATE_CSV,
        saveSnapshot: true,
        configOverrides: cfg,
      });
      const elapsedMs = performance.now() - startMs;
      cellsMap = lateRes.cells;
      incResult = lateRes.incResult;
      sleepResult = lateRes.sleepResult;
      cleanReadingCount = lateRes.totals.cleanReadingCount;
      totalBytes = lateRes.totals.totalBytes;
      prbMean = lateRes.prbMean;
      duplicatesDropped = lateRes.totals.duplicatesDropped;
      restarts = lateRes.totals.restarts;
      finalCfg = lateRes.config;
      benchInfo = {
        workers,
        rawRowsRead: lateRes.audit.rowCount,
        elapsedMs: Number(elapsedMs.toFixed(2)),
        rowsPerSec: elapsedMs > 0 ? Math.round((cleanReadingCount / elapsedMs) * 1000) : 0,
      };
      changeRequest = {
        applied: true,
        appliedAt: lateRes.appliedAt,
        lateFile: lateRes.lateFile,
        lateRows: lateRes.audit.rowCount,
        dirtyCells: lateRes.audit.dirtyCellCount,
        ruleMinIntervals: lateRes.ruleMinIntervals,
        A6: lateRes.A6,
        A7: lateRes.A7,
        table: lateRes.table,
        incidentDiffUnderRule3: lateRes.incidentDiffUnderRule3,
      };
    } else {
      const pipeline = await runPipeline({ workers, config: cfg, includeReadings: true });
      const snapshot = buildSnapshotFromPipeline(pipeline, { lateApplied: false });
      saveStateSnapshot(snapshot, BASE_STATE_SNAPSHOT_PATH);
      saveStateSnapshot(snapshot, STATE_SNAPSHOT_PATH);

      incResult = await detectIncidents(pipeline.cells, { config: cfg });
      sleepResult = await detectSleepingCells(pipeline.cells, incResult.incidents, { config: cfg });
      cellsMap = pipeline.cells;
      cleanReadingCount = pipeline.cleanReadingCount;
      totalBytes = pipeline.totalBytes;
      prbMean = pipeline.prbMean;
      duplicatesDropped = pipeline.duplicatesDropped;
      restarts = pipeline.restarts;
      benchInfo = {
        workers: pipeline.workers,
        rawRowsRead: pipeline.rawRowsRead,
        elapsedMs: Number(pipeline.elapsedMs.toFixed(2)),
        rowsPerSec: Math.round(pipeline.rowsPerSec),
      };
    }

    const orderedCells = [...cellsMap.values()].sort((a, b) => {
      const siteA = a.meta?.site_id || '';
      const siteB = b.meta?.site_id || '';
      return siteA.localeCompare(siteB) || a.cellId.localeCompare(b.cellId);
    });

    const prevRun = await RunModel.findOne().sort({ createdAt: -1 }).lean();
    const benchByWorkers = {
      ...(prevRun?.benchByWorkers || {}),
      ...(shouldApplyLate ? {} : { [String(benchInfo.workers)]: benchInfo.rowsPerSec }),
    };

    const runId = new mongoose.Types.ObjectId();

    const runPayload = {
      _id: runId,
      A1: cleanReadingCount,
      A2: totalBytes / finalCfg.GB_BYTES,
      A3: incResult.a3,
      A4: prbMean,
      A5: sleepResult.suspects.length,
      totalBytes,
      totalIncidents: incResult.totalCount,
      plannedIncidents: incResult.plannedCount,
      duplicates: duplicatesDropped,
      restarts,
      bench: benchInfo,
      benchByWorkers,
      config: finalCfg,
      changeRequest,
      createdAt: new Date(),
    };

    const hourlyDocs = buildHourlyRows(orderedCells, runId, finalCfg.GB_BYTES);
    const incidentDocs = incResult.incidents.map((inc) => ({ ...inc, runId }));
    const suspectDocs = sleepResult.suspects.map((sup) => ({ ...sup, runId }));
    const { gridDoc, cellDocs, seriesDocs } = buildGridAndSeries(
      orderedCells,
      incResult.incidents,
      sleepResult.suspects,
      runId,
    );

    await RunModel.create(runPayload);
    await Promise.all([
      HourlyModel.insertMany(hourlyDocs, { ordered: false }),
      incidentDocs.length > 0 ? IncidentModel.insertMany(incidentDocs, { ordered: false }) : Promise.resolve(),
      suspectDocs.length > 0 ? SuspectModel.insertMany(suspectDocs, { ordered: false }) : Promise.resolve(),
      CellModel.insertMany(cellDocs, { ordered: false }),
      CellSeriesModel.insertMany(seriesDocs, { ordered: false }),
      GridModel.create(gridDoc),
    ]);

    // Remove older runs after the new run is committed
    await Promise.all([
      RunModel.deleteMany({ _id: { $ne: runId } }),
      HourlyModel.deleteMany({ runId: { $ne: runId } }),
      IncidentModel.deleteMany({ runId: { $ne: runId } }),
      SuspectModel.deleteMany({ runId: { $ne: runId } }),
      CellModel.deleteMany({ runId: { $ne: runId } }),
      CellSeriesModel.deleteMany({ runId: { $ne: runId } }),
      GridModel.deleteMany({ runId: { $ne: runId } }),
    ]);

    return runPayload;
  } finally {
    activeRun = false;
  }
}

export async function getLatestRun() {
  return RunModel.findOne().sort({ createdAt: -1 }).lean();
}

export async function getLatestHourly() {
  const run = await getLatestRun();
  if (!run) return [];
  return HourlyModel.find({ runId: run._id }, { _id: 0, ts: 1, gb: 1, meanPrb: 1 })
    .sort({ hourIndex: 1 })
    .lean();
}

export async function getLatestIncidents({ status, q } = {}) {
  const run = await getLatestRun();
  if (!run) return [];
  const filter = { runId: run._id };
  if (status === 'planned') filter.planned = true;
  else if (status === 'unplanned') filter.planned = false;

  if (q && q.trim()) {
    const regex = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [
      { id: regex },
      { site: regex },
      { ticket: regex },
      { activity: regex },
      { cells: regex },
    ];
  }

  return IncidentModel.find(filter, { _id: 0, runId: 0 }).sort({ start: 1, site: 1 }).lean();
}

export async function getLatestSuspects() {
  const run = await getLatestRun();
  if (!run) return [];
  return SuspectModel.find({ runId: run._id }, { _id: 0, runId: 0 })
    .sort({ day2SilentRun: -1, cellId: 1 })
    .lean();
}

export async function getLatestCells() {
  const run = await getLatestRun();
  if (!run) return [];
  return CellModel.find({ runId: run._id }, { _id: 0, runId: 0 })
    .sort({ index: 1 })
    .lean();
}

export async function getLatestGrid() {
  const run = await getLatestRun();
  if (!run) return null;
  return GridModel.findOne({ runId: run._id }).lean();
}

function toNodeBuffer(val) {
  if (Buffer.isBuffer(val)) return val;
  if (val && Buffer.isBuffer(val.buffer)) return val.buffer;
  if (val && typeof val.value === 'function') return val.value(true);
  return Buffer.from(val);
}

export async function getLatestCellSeries(cellId) {
  const run = await getLatestRun();
  if (!run) return null;

  const [cell, series] = await Promise.all([
    CellModel.findOne({ runId: run._id, cellId }, { _id: 0, runId: 0 }).lean(),
    CellSeriesModel.findOne({ runId: run._id, cellId }).lean(),
  ]);
  if (!cell || !series) return null;

  const statusBuf = toNodeBuffer(series.statusBuf);
  const volumeBuf = toNodeBuffer(series.volumeBuf);
  const prbBuf = toNodeBuffer(series.prbBuf);

  const statusRaw = new Uint8Array(Uint8Array.from(statusBuf).buffer);
  const volumeRaw = new Float64Array(Uint8Array.from(volumeBuf).buffer);
  const prbRaw = new Float32Array(Uint8Array.from(prbBuf).buffer);

  const status = Array.from(statusRaw);
  const volume = Array.from(volumeRaw);
  const prb = Array.from(prbRaw, (v) => (Number.isFinite(v) ? Number(v.toFixed(4)) : null));

  return {
    cell,
    epochStart: new Date(EPOCH_START_MS).toISOString(),
    intervalMin: INTERVAL_MS / 60000,
    slotsPerDay: SLOTS_PER_DAY,
    count: TOTAL_SLOTS,
    status,
    volume,
    prb,
  };
}
