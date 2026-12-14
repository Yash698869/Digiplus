import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.resolve(__dirname, '../../../data');
export const CELLS_CSV = path.join(DATA_DIR, 'cells.csv');
export const KPI_CSV = path.join(DATA_DIR, 'kpi_5min.csv');
export const MAINTENANCE_CSV = path.join(DATA_DIR, 'maintenance.csv');

// Time & watermark rules
export const WATERMARK_MIN = 125;
export const WATERMARK_MS = WATERMARK_MIN * 60 * 1000;

export const INTERVAL_MIN = 5;
export const INTERVAL_MS = INTERVAL_MIN * 60 * 1000;
export const TOTAL_SLOTS = 576;

export const EPOCH_START_ISO = '2026-12-07T00:00:00Z';
export const EPOCH_START_MS = Date.parse(EPOCH_START_ISO);

// Worker & batching rules
export const DEFAULT_WORKERS = 4;
export const BATCH_SIZE = 5000;
export const STREAM_HIGH_WATER_MARK = 256 * 1024;

// Vendor PRB scaling rules (CHARLIE sends 0..1 ratio; ALPHA & BRAVO send 0..100 percentages)
export const VENDOR_PRB_SCALE = Object.freeze({
  ALPHA: 1,
  BRAVO: 1,
  CHARLIE: 100,
});
export const DEFAULT_PRB_SCALE = 1;

// Availability / status encoding in per-cell Uint8Array(TOTAL_SLOTS)
export const CELL_STATUS = Object.freeze({
  MISSING: 0,
  UP: 1,
  DOWN: 2,
});

export const VALID_AVAIL_MIN = 0;
export const VALID_AVAIL_MAX = 300;
export const DOWN_AVAIL_MAX_SEC = 0;
export const FULL_AVAIL_SEC = 300;

// Incident detection rules (R4, R5, R6)
export const INCIDENT_MIN_INTERVALS = 2;
export const MERGE_TOUCHING = false;
export const BOUNDARY_INCLUSIVE = true;
export const IST_OFFSET_MIN = 330;

// Sleeping cell detection rules
export const SLOTS_PER_DAY = 288;
export const BUSY_FRACTION = 0.5;
export const SLEEP_RATIO = 0.05;
export const SLEEP_MAX_RRC = 1;
export const SLEEP_MAX_CALL_ATTEMPTS = 1;
export const SLEEP_MIN_AVAIL_300_RATIO = 0.98;
export const SLEEP_MAX_MISSING_PER_DAY = 15;
export const SLEEP_MIN_BASELINE_VOL = 1000;
export const SLEEP_MIN_RUN_INTERVALS = 12;
export const SLEEP_MAX_DAY1_OVERLAP_FRAC = 0.25;
export const SLEEPING_JSON_PATH = path.resolve(__dirname, '../../../sleeping.json');

// Grid status encoding (480 x 576 Uint8Array)
export const GRID_CODE = Object.freeze({
  UP: 0,
  DOWN: 1,
  MISSING: 2,
  DECOMMISSIONED: 3,
  SLEEPING: 4,
  PLANNED_DOWN: 5,
});

export function getConfigSnapshot() {
  return {
    WATERMARK_MIN,
    INTERVAL_MIN,
    TOTAL_SLOTS,
    EPOCH_START_ISO,
    DEFAULT_WORKERS,
    BATCH_SIZE,
    VENDOR_PRB_SCALE,
    DOWN_AVAIL_MAX_SEC,
    FULL_AVAIL_SEC,
    INCIDENT_MIN_INTERVALS,
    MERGE_TOUCHING,
    BOUNDARY_INCLUSIVE,
    IST_OFFSET_MIN,
    BUSY_FRACTION,
    SLEEP_RATIO,
    SLEEP_MAX_RRC,
    SLEEP_MAX_CALL_ATTEMPTS,
    SLEEP_MIN_AVAIL_300_RATIO,
    SLEEP_MAX_MISSING_PER_DAY,
    SLEEP_MIN_BASELINE_VOL,
    SLEEP_MIN_RUN_INTERVALS,
    SLEEP_MAX_DAY1_OVERLAP_FRAC,
  };
}
