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
