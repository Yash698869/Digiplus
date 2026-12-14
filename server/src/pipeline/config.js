import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.resolve(__dirname, '../../../data');
export const CELLS_CSV = path.join(DATA_DIR, 'cells.csv');
export const KPI_CSV = path.join(DATA_DIR, 'kpi_5min.csv');
export const MAINTENANCE_CSV = path.join(DATA_DIR, 'maintenance.csv');
export const SLEEPING_JSON_PATH = path.resolve(__dirname, '../../../sleeping.json');

export const INTERVAL_MIN = 5;
export const INTERVAL_MS = INTERVAL_MIN * 60 * 1000;
export const TOTAL_SLOTS = 576;
export const SLOTS_PER_DAY = 288;

export const EPOCH_START_ISO = '2026-12-07T00:00:00Z';
export const EPOCH_START_MS = Date.parse(EPOCH_START_ISO);

export const DEFAULT_WORKERS = 4;
export const BATCH_SIZE = 5000;
export const STREAM_HIGH_WATER_MARK = 256 * 1024;
export const DEFAULT_PRB_SCALE = 1;
export const VALID_AVAIL_MIN = 0;
export const VALID_AVAIL_MAX = 300;
export const IST_OFFSET_MIN = 330;

export const CELL_STATUS = Object.freeze({
  MISSING: 0,
  UP: 1,
  DOWN: 2,
});

export const GRID_CODE = Object.freeze({
  UP: 0,
  DOWN: 1,
  MISSING: 2,
  DECOMMISSIONED: 3,
  SLEEPING: 4,
  PLANNED_DOWN: 5,
});

export const DEFAULT_RULES = Object.freeze({
  WATERMARK_MIN: 125,
  GB_BYTES: 1e9,
  DEDUP_KEEP: 'highest_seq',
  DOWN_AVAIL_MAX_SEC: 0,
  FULL_AVAIL_SEC: 300,
  INCIDENT_MIN_INTERVALS: 2,
  INCIDENT_HALF_OPEN: true,
  MERGE_TOUCHING: false,
  BOUNDARY_INCLUSIVE: true,
  VENDOR_PRB_SCALE: { ALPHA: 1, BRAVO: 1, CHARLIE: 100 },
  BUSY_FRACTION: 0.5,
  SLEEP_RATIO: 0.05,
  SLEEP_MAX_RRC: 1,
  SLEEP_MAX_CALL_ATTEMPTS: 1,
  SLEEP_MIN_AVAIL_300_RATIO: 0.98,
  SLEEP_MAX_MISSING_PER_DAY: 15,
  SLEEP_MIN_BASELINE_VOL: 1000,
  SLEEP_MIN_RUN_INTERVALS: 12,
  SLEEP_MAX_DAY1_OVERLAP_FRAC: 0.25,
});

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return fallback;
}

function parseNum(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function parseCliFlags(argv = process.argv.slice(2)) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
    } else {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return flags;
}

export function getRuntimeConfig(overrides = {}, argv = process.argv.slice(2)) {
  const env = process.env;
  const cli = parseCliFlags(argv);

  const pick = (cliKey, envKey, fallback) => {
    if (overrides && overrides[envKey] !== undefined) return overrides[envKey];
    if (cli[cliKey] !== undefined) return cli[cliKey];
    if (env[envKey] !== undefined && env[envKey] !== '') return env[envKey];
    return fallback;
  };

  let vendorScale = { ...DEFAULT_RULES.VENDOR_PRB_SCALE };
  if (env.VENDOR_PRB_SCALE) {
    try {
      vendorScale = { ...vendorScale, ...JSON.parse(env.VENDOR_PRB_SCALE) };
    } catch {
      // Ignore malformed JSON env
    }
  }
  if (overrides?.VENDOR_PRB_SCALE) {
    vendorScale = { ...vendorScale, ...overrides.VENDOR_PRB_SCALE };
  }
  vendorScale.ALPHA = parseNum(pick('prb-scale-alpha', 'PRB_SCALE_ALPHA', vendorScale.ALPHA), vendorScale.ALPHA);
  vendorScale.BRAVO = parseNum(pick('prb-scale-bravo', 'PRB_SCALE_BRAVO', vendorScale.BRAVO), vendorScale.BRAVO);
  vendorScale.CHARLIE = parseNum(pick('prb-scale-charlie', 'PRB_SCALE_CHARLIE', vendorScale.CHARLIE), vendorScale.CHARLIE);

  const watermarkMin = parseNum(pick('watermark-min', 'WATERMARK_MIN', DEFAULT_RULES.WATERMARK_MIN), DEFAULT_RULES.WATERMARK_MIN);

  let incidentHalfOpen = parseBool(
    pick('incident-half-open', 'INCIDENT_HALF_OPEN', DEFAULT_RULES.INCIDENT_HALF_OPEN),
    DEFAULT_RULES.INCIDENT_HALF_OPEN,
  );
  const incidentEndMode = cli['incident-end'] ?? env.INCIDENT_END ?? overrides?.INCIDENT_END;
  if (incidentEndMode === 'last_ts' || incidentEndMode === 'closed') incidentHalfOpen = false;
  else if (incidentEndMode === 'half_open' || incidentEndMode === 'plus5m') incidentHalfOpen = true;

  const dedupKeepRaw = String(pick('dedup-keep', 'DEDUP_KEEP', DEFAULT_RULES.DEDUP_KEEP)).toLowerCase();
  const dedupKeep = ['highest_seq', 'lowest_seq', 'first', 'last'].includes(dedupKeepRaw)
    ? dedupKeepRaw
    : DEFAULT_RULES.DEDUP_KEEP;

  return {
    WATERMARK_MIN: watermarkMin,
    WATERMARK_MS: watermarkMin * 60 * 1000,
    INTERVAL_MIN,
    INTERVAL_MS,
    TOTAL_SLOTS,
    SLOTS_PER_DAY,
    EPOCH_START_ISO,
    EPOCH_START_MS,
    DEFAULT_WORKERS,
    BATCH_SIZE,
    GB_BYTES: parseNum(pick('gb-bytes', 'GB_BYTES', DEFAULT_RULES.GB_BYTES), DEFAULT_RULES.GB_BYTES),
    DEDUP_KEEP: dedupKeep,
    DOWN_AVAIL_MAX_SEC: parseNum(
      pick('down-avail-max', 'DOWN_AVAIL_MAX_SEC', DEFAULT_RULES.DOWN_AVAIL_MAX_SEC),
      DEFAULT_RULES.DOWN_AVAIL_MAX_SEC,
    ),
    FULL_AVAIL_SEC: parseNum(
      pick('full-avail-sec', 'FULL_AVAIL_SEC', DEFAULT_RULES.FULL_AVAIL_SEC),
      DEFAULT_RULES.FULL_AVAIL_SEC,
    ),
    INCIDENT_MIN_INTERVALS: parseNum(
      pick('incident-min-intervals', 'INCIDENT_MIN_INTERVALS', DEFAULT_RULES.INCIDENT_MIN_INTERVALS),
      DEFAULT_RULES.INCIDENT_MIN_INTERVALS,
    ),
    INCIDENT_HALF_OPEN: incidentHalfOpen,
    MERGE_TOUCHING: parseBool(
      pick('merge-touching', 'MERGE_TOUCHING', DEFAULT_RULES.MERGE_TOUCHING),
      DEFAULT_RULES.MERGE_TOUCHING,
    ),
    BOUNDARY_INCLUSIVE: parseBool(
      pick('boundary-inclusive', 'BOUNDARY_INCLUSIVE', DEFAULT_RULES.BOUNDARY_INCLUSIVE),
      DEFAULT_RULES.BOUNDARY_INCLUSIVE,
    ),
    IST_OFFSET_MIN,
    VENDOR_PRB_SCALE: vendorScale,
    BUSY_FRACTION: parseNum(
      pick('busy-fraction', 'BUSY_FRACTION', DEFAULT_RULES.BUSY_FRACTION),
      DEFAULT_RULES.BUSY_FRACTION,
    ),
    SLEEP_RATIO: parseNum(
      pick('sleep-ratio', 'SLEEP_RATIO', DEFAULT_RULES.SLEEP_RATIO),
      DEFAULT_RULES.SLEEP_RATIO,
    ),
    SLEEP_MAX_RRC: parseNum(
      pick('sleep-max-rrc', 'SLEEP_MAX_RRC', DEFAULT_RULES.SLEEP_MAX_RRC),
      DEFAULT_RULES.SLEEP_MAX_RRC,
    ),
    SLEEP_MAX_CALL_ATTEMPTS: parseNum(
      pick('sleep-max-call-attempts', 'SLEEP_MAX_CALL_ATTEMPTS', DEFAULT_RULES.SLEEP_MAX_CALL_ATTEMPTS),
      DEFAULT_RULES.SLEEP_MAX_CALL_ATTEMPTS,
    ),
    SLEEP_MIN_AVAIL_300_RATIO: parseNum(
      pick('sleep-min-avail-ratio', 'SLEEP_MIN_AVAIL_300_RATIO', DEFAULT_RULES.SLEEP_MIN_AVAIL_300_RATIO),
      DEFAULT_RULES.SLEEP_MIN_AVAIL_300_RATIO,
    ),
    SLEEP_MAX_MISSING_PER_DAY: parseNum(
      pick('sleep-max-missing', 'SLEEP_MAX_MISSING_PER_DAY', DEFAULT_RULES.SLEEP_MAX_MISSING_PER_DAY),
      DEFAULT_RULES.SLEEP_MAX_MISSING_PER_DAY,
    ),
    SLEEP_MIN_BASELINE_VOL: parseNum(
      pick('sleep-min-baseline', 'SLEEP_MIN_BASELINE_VOL', DEFAULT_RULES.SLEEP_MIN_BASELINE_VOL),
      DEFAULT_RULES.SLEEP_MIN_BASELINE_VOL,
    ),
    SLEEP_MIN_RUN_INTERVALS: parseNum(
      pick('sleep-min-run', 'SLEEP_MIN_RUN_INTERVALS', DEFAULT_RULES.SLEEP_MIN_RUN_INTERVALS),
      DEFAULT_RULES.SLEEP_MIN_RUN_INTERVALS,
    ),
    SLEEP_MAX_DAY1_OVERLAP_FRAC: parseNum(
      pick('sleep-max-day1-overlap', 'SLEEP_MAX_DAY1_OVERLAP_FRAC', DEFAULT_RULES.SLEEP_MAX_DAY1_OVERLAP_FRAC),
      DEFAULT_RULES.SLEEP_MAX_DAY1_OVERLAP_FRAC,
    ),
  };
}

// Legacy static exports (defaults) for modules that reference constants directly
export const WATERMARK_MIN = DEFAULT_RULES.WATERMARK_MIN;
export const WATERMARK_MS = WATERMARK_MIN * 60 * 1000;
export const VENDOR_PRB_SCALE = Object.freeze({ ...DEFAULT_RULES.VENDOR_PRB_SCALE });
export const DOWN_AVAIL_MAX_SEC = DEFAULT_RULES.DOWN_AVAIL_MAX_SEC;
export const FULL_AVAIL_SEC = DEFAULT_RULES.FULL_AVAIL_SEC;
export const INCIDENT_MIN_INTERVALS = DEFAULT_RULES.INCIDENT_MIN_INTERVALS;
export const MERGE_TOUCHING = DEFAULT_RULES.MERGE_TOUCHING;
export const BOUNDARY_INCLUSIVE = DEFAULT_RULES.BOUNDARY_INCLUSIVE;
export const BUSY_FRACTION = DEFAULT_RULES.BUSY_FRACTION;
export const SLEEP_RATIO = DEFAULT_RULES.SLEEP_RATIO;
export const SLEEP_MAX_RRC = DEFAULT_RULES.SLEEP_MAX_RRC;
export const SLEEP_MAX_CALL_ATTEMPTS = DEFAULT_RULES.SLEEP_MAX_CALL_ATTEMPTS;
export const SLEEP_MIN_AVAIL_300_RATIO = DEFAULT_RULES.SLEEP_MIN_AVAIL_300_RATIO;
export const SLEEP_MAX_MISSING_PER_DAY = DEFAULT_RULES.SLEEP_MAX_MISSING_PER_DAY;
export const SLEEP_MIN_BASELINE_VOL = DEFAULT_RULES.SLEEP_MIN_BASELINE_VOL;
export const SLEEP_MIN_RUN_INTERVALS = DEFAULT_RULES.SLEEP_MIN_RUN_INTERVALS;
export const SLEEP_MAX_DAY1_OVERLAP_FRAC = DEFAULT_RULES.SLEEP_MAX_DAY1_OVERLAP_FRAC;

export function getConfigSnapshot(overrides = {}) {
  return getRuntimeConfig(overrides);
}
