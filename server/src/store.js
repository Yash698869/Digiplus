import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import {
  CELL_STATUS,
  DEFAULT_WORKERS,
  EPOCH_START_MS,
  GRID_CODE,
  INTERVAL_MS,
  KPI_CSV,
  SLOTS_PER_DAY,
  TOTAL_SLOTS,
  getRuntimeConfig,
} from './pipeline/config.js';
import { runPipeline } from './pipeline/index.js';
import {
  BASE_STATE_SNAPSHOT_PATH,
  CHANGE_REQUEST_PATH,
  OUTPUT_DIR,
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

const maintenanceSchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    ticket: { type: String, required: true },
    site_id: { type: String, required: true, index: true },
    activity: { type: String, required: true },
    start_ist: { type: String, required: true },
    end_ist: { type: String, required: true },
    startMs: { type: Number, required: true },
    endMs: { type: Number, required: true },
    startUtc: { type: String, required: true },
    endUtc: { type: String, required: true },
  },
  { versionKey: false },
);

const qualitySchema = new Schema(
  {
    runId: { type: Schema.Types.ObjectId, required: true, index: true },
    generatedAt: String,
    totalRows: Number,
    cleanRows: Number,
    duplicates: Number,
    identicalDuplicates: Number,
    differingDuplicates: Number,
    rawDecreases: Number,
    postDedupRestarts: Number,
    postDedupRestartCells: Number,
    maxLatenessMs: Number,
    maxLatenessLabel: String,
    lateRowCount: Number,
    lateGt2hCount: Number,
    availEq0: Number,
    availEq300: Number,
    availPartial: Number,
    missingIntervalsOwn: Number,
    missingIntervalsGlobal: Number,
    emptyPrbCount: Number,
    malformedLines: Number,
    unknownCellCount: Number,
    rowsAfterDecommissioned: Number,
    vendorPrb: [Schema.Types.Mixed],
    lateAudit: { type: Schema.Types.Mixed, default: null },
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
export const MaintenanceModel =
  mongoose.models.Maintenance || mongoose.model('Maintenance', maintenanceSchema, 'maintenance_windows');
export const QualityModel =
  mongoose.models.Quality || mongoose.model('Quality', qualitySchema, 'quality');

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

function buildQualityDoc(runId, orderedCells, { cleanReadingCount, duplicatesDropped, restarts, lateAudit }) {
  const auditPath = path.join(OUTPUT_DIR, 'audit.json');
  let baseAudit = null;
  if (fs.existsSync(auditPath)) {
    try {
      baseAudit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    } catch {
      baseAudit = null;
    }
  }

  if (baseAudit) {
    return {
      ...baseAudit,
      runId,
      lateAudit: lateAudit || null,
    };
  }

  // Fallback synthesized quality summary when audit.json isn't present
  let availEq0 = 0;
  let availEq300 = 0;
  let availPartial = 0;
  let emptyPrbCount = 0;
  for (const c of orderedCells) {
    for (let s = 0; s < TOTAL_SLOTS; s += 1) {
      if (c.status[s] === CELL_STATUS.MISSING) continue;
      if (c.availSec[s] === 0) availEq0 += 1;
      else if (c.availSec[s] === 300) availEq300 += 1;
      else availPartial += 1;
      if (!Number.isFinite(c.prb[s])) emptyPrbCount += 1;
    }
  }

  return {
    runId,
    generatedAt: new Date().toISOString(),
    totalRows: cleanReadingCount + duplicatesDropped,
    cleanRows: cleanReadingCount,
    duplicates: duplicatesDropped,
    postDedupRestarts: restarts,
    availEq0,
    availEq300,
    availPartial,
    emptyPrbCount,
    vendorPrb: [],
    lateAudit: lateAudit || null,
  };
}

export async function persistRunResults({
  cellsMap,
  incResult,
  sleepResult,
  cleanReadingCount,
  totalBytes,
  prbMean,
  duplicatesDropped,
  restarts,
  benchInfo,
  finalCfg,
  changeRequest,
  lateAudit = null,
  recordWorkerBench = true,
}) {
  const orderedCells = [...cellsMap.values()].sort((a, b) => {
    const siteA = a.meta?.site_id || '';
    const siteB = b.meta?.site_id || '';
    return siteA.localeCompare(siteB) || a.cellId.localeCompare(b.cellId);
  });

  const prevRun = await RunModel.findOne().sort({ createdAt: -1 }).lean();
  const benchByWorkers = {
    ...(prevRun?.benchByWorkers || {}),
    ...(recordWorkerBench ? { [String(benchInfo.workers)]: benchInfo.rowsPerSec } : {}),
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
  const maintenanceDocs = (incResult.maintenanceWindows || []).map((w) => ({ ...w, runId }));
  const qualityDoc = buildQualityDoc(runId, orderedCells, {
    cleanReadingCount,
    duplicatesDropped,
    restarts,
    lateAudit,
  });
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
    maintenanceDocs.length > 0
      ? MaintenanceModel.insertMany(maintenanceDocs, { ordered: false })
      : Promise.resolve(),
    QualityModel.create(qualityDoc),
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
    MaintenanceModel.deleteMany({ runId: { $ne: runId } }),
    QualityModel.deleteMany({ runId: { $ne: runId } }),
    CellModel.deleteMany({ runId: { $ne: runId } }),
    CellSeriesModel.deleteMany({ runId: { $ne: runId } }),
    GridModel.deleteMany({ runId: { $ne: runId } }),
  ]);

  return runPayload;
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

    if (shouldApplyLate) {
      const hasBaseSnapshot =
        fs.existsSync(BASE_STATE_SNAPSHOT_PATH) || fs.existsSync(STATE_SNAPSHOT_PATH);
      if (!fs.existsSync(LATE_CSV) || (!hasBaseSnapshot && !fs.existsSync(KPI_CSV))) {
        const err = new Error(
          'Source CSV files (data/*.csv) are not present on this server; cannot re-run ingest from disk.',
        );
        err.statusCode = 400;
        throw err;
      }

      const startMs = performance.now();
      const lateRes = await applyLateIncremental({
        latePath: LATE_CSV,
        saveSnapshot: true,
        configOverrides: cfg,
      });
      const elapsedMs = performance.now() - startMs;

      return await persistRunResults({
        cellsMap: lateRes.cells,
        incResult: lateRes.incResult,
        sleepResult: lateRes.sleepResult,
        cleanReadingCount: lateRes.totals.cleanReadingCount,
        totalBytes: lateRes.totals.totalBytes,
        prbMean: lateRes.prbMean,
        duplicatesDropped: lateRes.totals.duplicatesDropped,
        restarts: lateRes.totals.restarts,
        benchInfo: {
          workers,
          rawRowsRead: lateRes.audit.rowCount,
          elapsedMs: Number(elapsedMs.toFixed(2)),
          rowsPerSec:
            elapsedMs > 0 ? Math.round((lateRes.totals.cleanReadingCount / elapsedMs) * 1000) : 0,
        },
        finalCfg: lateRes.config,
        changeRequest: {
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
        },
        lateAudit: lateRes.audit,
        recordWorkerBench: false,
      });
    }

    if (!fs.existsSync(KPI_CSV)) {
      const err = new Error(
        'Source CSV files (data/*.csv) are not present on this server; cannot re-run ingest from disk.',
      );
      err.statusCode = 400;
      throw err;
    }

    const pipeline = await runPipeline({ workers, config: cfg, includeReadings: true });
    const snapshot = buildSnapshotFromPipeline(pipeline, { lateApplied: false });
    saveStateSnapshot(snapshot, BASE_STATE_SNAPSHOT_PATH);
    saveStateSnapshot(snapshot, STATE_SNAPSHOT_PATH);

    const incResult = await detectIncidents(pipeline.cells, { config: cfg });
    const sleepResult = await detectSleepingCells(pipeline.cells, incResult.incidents, {
      config: cfg,
    });

    return await persistRunResults({
      cellsMap: pipeline.cells,
      incResult,
      sleepResult,
      cleanReadingCount: pipeline.cleanReadingCount,
      totalBytes: pipeline.totalBytes,
      prbMean: pipeline.prbMean,
      duplicatesDropped: pipeline.duplicatesDropped,
      restarts: pipeline.restarts,
      benchInfo: {
        workers: pipeline.workers,
        rawRowsRead: pipeline.rawRowsRead,
        elapsedMs: Number(pipeline.elapsedMs.toFixed(2)),
        rowsPerSec: Math.round(pipeline.rowsPerSec),
      },
      finalCfg: cfg,
      changeRequest: { applied: false },
      lateAudit: null,
      recordWorkerBench: true,
    });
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

export async function getLatestMaintenance() {
  const run = await getLatestRun();
  if (!run) return null;
  return MaintenanceModel.find({ runId: run._id }, { _id: 0, runId: 0 })
    .sort({ startMs: 1, ticket: 1 })
    .lean();
}

export async function getLatestQuality() {
  const run = await getLatestRun();
  if (!run) return null;
  return QualityModel.findOne({ runId: run._id }, { _id: 0, runId: 0 }).lean();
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
