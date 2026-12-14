import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../../data');

const CELLS_PATH = path.join(DATA_DIR, 'cells.csv');
const KPI_PATH = path.join(DATA_DIR, 'kpi_5min.csv');
const INTERVAL_MS = 5 * 60 * 1000;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

const EXPECTED_KPI_HEADER = [
  'ingest_seq',
  'ts',
  'cell_id',
  'dl_bytes_total',
  'prb_util',
  'rrc_conn',
  'drop_calls',
  'call_attempts',
  'avail_sec',
];

const NUMERIC_COLS = [
  { name: 'ingest_seq', idx: 0 },
  { name: 'dl_bytes_total', idx: 3 },
  { name: 'prb_util', idx: 4 },
  { name: 'rrc_conn', idx: 5 },
  { name: 'drop_calls', idx: 6 },
  { name: 'call_attempts', idx: 7 },
  { name: 'avail_sec', idx: 8 },
];

function parseStrictNumber(raw) {
  if (raw === undefined || raw === '') return { empty: true, valid: false, value: NaN };
  const n = Number(raw);
  if (!Number.isFinite(n)) return { empty: false, valid: false, value: NaN };
  return { empty: false, valid: true, value: n };
}

function formatDurationMs(ms) {
  const sign = ms < 0 ? '-' : '';
  const abs = Math.abs(ms);
  const totalSec = Math.floor(abs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${sign}${h}h ${m}m ${s}s (${(ms / 3600000).toFixed(3)}h)`;
}

async function loadCells(filePath) {
  const cells = new Map();
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let lineNo = 0;
  for await (const rawLine of rl) {
    lineNo += 1;
    const line = rawLine.trim();
    if (!line) continue;
    if (lineNo === 1 && line.startsWith('cell_id,')) continue;

    const parts = line.split(',');
    const [cell_id, site_id, cluster, vendor, band_mhz, status, decommissioned_at = ''] = parts;
    const decommMs = decommissioned_at ? Date.parse(decommissioned_at) : null;

    cells.set(cell_id, {
      cell_id,
      site_id,
      cluster,
      vendor,
      band_mhz: Number(band_mhz),
      status,
      decommissioned_at,
      decommMs: Number.isFinite(decommMs) ? decommMs : null,
    });
  }
  return cells;
}

function getOrCreateVendorStats(map, vendor) {
  if (!map.has(vendor)) {
    map.set(vendor, {
      vendor,
      totalRows: 0,
      emptyCount: 0,
      invalidCount: 0,
      validCount: 0,
      negativeCount: 0,
      min: Infinity,
      max: -Infinity,
      sum: 0,
      zeroCount: 0,
      ratioStrictly01Count: 0, // (0, 1)
      eqOneCount: 0,           // === 1
      gt1To100Count: 0,        // (1, 100]
      gt100Count: 0,           // > 100
      cellsWithLt1Only: 0,
      cellsWithGt1: 0,
      cellsMixing: 0,
    });
  }
  return map.get(vendor);
}

async function main() {
  if (!fs.existsSync(CELLS_PATH) || !fs.existsSync(KPI_PATH)) {
    console.error(`Missing CSV files in ${DATA_DIR}`);
    process.exit(1);
  }

  const cells = await loadCells(CELLS_PATH);
  console.log(`Loaded ${cells.size} cells from ${CELLS_PATH}`);

  const rl = readline.createInterface({
    input: fs.createReadStream(KPI_PATH, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let lineNo = 0;
  let totalDataLines = 0;
  let malformedLines = 0;
  const malformedSamples = [];

  // 1. ingest_seq & duplicates
  let prevSeq = null;
  let minSeq = Infinity;
  let maxSeq = -Infinity;
  let seqNonIncreasingCount = 0;
  const seqViolations = [];

  // 2. Max lateness
  let maxTsSeenMs = -Infinity;
  let maxTsSeenIso = '';
  let maxLatenessMs = 0;
  let maxLatenessSample = null;
  let lateRowCount = 0;
  let lateGt2hCount = 0;
  let lateGt1hCount = 0;
  let lateGt6hCount = 0;
  let lateGt12hCount = 0;
  let lateGt24hCount = 0;

  // 3. prb_util per vendor
  const vendorStats = new Map();
  const cellPrbBuckets = new Map(); // cell_id -> { le1: number, gt1: number }

  // 4. avail_sec
  let availEmpty = 0;
  let availInvalid = 0;
  let availValid = 0;
  let availMin = Infinity;
  let availMax = -Infinity;
  let availBelow0 = 0;
  let availAbove300 = 0;
  let availEq0 = 0;
  let availEq300 = 0;
  let availBetween0And300 = 0;
  const availOutOfRangeSamples = [];
  const availOutOfRangeValueCounts = new Map();

  // 5. Nulls & negatives per column
  const nullCounts = Object.fromEntries(EXPECTED_KPI_HEADER.map((c) => [c, 0]));
  const invalidNumCounts = Object.fromEntries(NUMERIC_COLS.map((c) => [c.name, 0]));
  const negativeCounts = Object.fromEntries(NUMERIC_COLS.map((c) => [c.name, 0]));
  const negativeSamples = Object.fromEntries(NUMERIC_COLS.map((c) => [c.name, []]));

  // Per-cell compact observations for ts-ordered counter checks, duplicates, and missing intervals
  // Map<cell_id, Array<[tsMs, seq, dlBytes, rrcConn, dropCalls, callAttempts, lineNo]>>
  const perCellObs = new Map();

  // 6. Unknown cells & post-decommission rows
  const unknownCells = new Map(); // cell_id -> count
  const afterDecomm = new Map();  // cell_id -> { decommissioned_at, status, countGt, countEq, minTs, maxTs }
  let totalAfterDecommGt = 0;
  let totalAtDecommEq = 0;

  let globalMinTsMs = Infinity;
  let globalMaxTsMs = -Infinity;
  let non5MinAlignedCount = 0;

  for await (const rawLine of rl) {
    lineNo += 1;
    const line = rawLine.trim();
    if (!line) continue;

    if (lineNo === 1 && line.startsWith('ingest_seq,')) {
      const hdr = line.split(',');
      if (hdr.join(',') !== EXPECTED_KPI_HEADER.join(',')) {
        console.warn(`Unexpected header: ${line}`);
      }
      continue;
    }

    totalDataLines += 1;
    const cols = line.split(',');
    if (cols.length !== EXPECTED_KPI_HEADER.length) {
      malformedLines += 1;
      if (malformedSamples.length < 10) {
        malformedSamples.push({ lineNo, colCount: cols.length, line });
      }
      continue;
    }

    const [
      rawSeq,
      rawTs,
      cellId,
      rawDlBytes,
      rawPrbUtil,
      rawRrcConn,
      rawDropCalls,
      rawCallAttempts,
      rawAvailSec,
    ] = cols;

    // Check nulls for string cols
    if (!rawTs) nullCounts.ts += 1;
    if (!cellId) nullCounts.cell_id += 1;

    const tsMs = rawTs ? Date.parse(rawTs) : NaN;
    if (!Number.isFinite(tsMs)) {
      malformedLines += 1;
      if (malformedSamples.length < 10) {
        malformedSamples.push({ lineNo, reason: 'invalid_ts', line });
      }
      continue;
    }

    if (tsMs < globalMinTsMs) globalMinTsMs = tsMs;
    if (tsMs > globalMaxTsMs) globalMaxTsMs = tsMs;
    if (tsMs % INTERVAL_MS !== 0) non5MinAlignedCount += 1;

    // Parse all numeric cols
    const seqRes = parseStrictNumber(rawSeq);
    const dlRes = parseStrictNumber(rawDlBytes);
    const prbRes = parseStrictNumber(rawPrbUtil);
    const rrcRes = parseStrictNumber(rawRrcConn);
    const dropRes = parseStrictNumber(rawDropCalls);
    const attRes = parseStrictNumber(rawCallAttempts);
    const availRes = parseStrictNumber(rawAvailSec);

    const parsedCols = [
      ['ingest_seq', seqRes],
      ['dl_bytes_total', dlRes],
      ['prb_util', prbRes],
      ['rrc_conn', rrcRes],
      ['drop_calls', dropRes],
      ['call_attempts', attRes],
      ['avail_sec', availRes],
    ];

    let rowHasMalformedNumber = false;
    for (const [name, res] of parsedCols) {
      if (res.empty) {
        nullCounts[name] += 1;
      } else if (!res.valid) {
        invalidNumCounts[name] += 1;
        rowHasMalformedNumber = true;
      } else if (res.value < 0) {
        negativeCounts[name] += 1;
        if (negativeSamples[name].length < 5) {
          negativeSamples[name].push({ lineNo, cellId, ts: rawTs, value: res.value });
        }
      }
    }
    if (rowHasMalformedNumber) {
      malformedLines += 1;
      if (malformedSamples.length < 10) {
        malformedSamples.push({ lineNo, reason: 'invalid_number', line });
      }
    }

    // 1. ingest_seq strictly increasing
    if (seqRes.valid) {
      const seq = seqRes.value;
      if (seq < minSeq) minSeq = seq;
      if (seq > maxSeq) maxSeq = seq;
      if (prevSeq !== null && seq <= prevSeq) {
        seqNonIncreasingCount += 1;
        if (seqViolations.length < 10) {
          seqViolations.push({ lineNo, prevSeq, seq, cellId, ts: rawTs });
        }
      }
      prevSeq = seq;
    }

    // 2. Max lateness relative to latest ts seen so far
    if (tsMs > maxTsSeenMs) {
      maxTsSeenMs = tsMs;
      maxTsSeenIso = rawTs;
    }
    const latenessMs = maxTsSeenMs - tsMs;
    if (latenessMs > 0) {
      lateRowCount += 1;
      if (latenessMs > 3600000) lateGt1hCount += 1;
      if (latenessMs > TWO_HOURS_MS) lateGt2hCount += 1;
      if (latenessMs > 6 * 3600000) lateGt6hCount += 1;
      if (latenessMs > 12 * 3600000) lateGt12hCount += 1;
      if (latenessMs > 24 * 3600000) lateGt24hCount += 1;
      if (latenessMs > maxLatenessMs) {
        maxLatenessMs = latenessMs;
        maxLatenessSample = {
          lineNo,
          ingest_seq: rawSeq,
          cell_id: cellId,
          row_ts: rawTs,
          latest_ts_seen: maxTsSeenIso,
          latenessMs,
        };
      }
    }

    // Cell lookup
    const cellMeta = cells.get(cellId);
    if (!cellMeta) {
      unknownCells.set(cellId, (unknownCells.get(cellId) || 0) + 1);
    } else if (cellMeta.decommMs !== null) {
      if (tsMs > cellMeta.decommMs) {
        totalAfterDecommGt += 1;
        let rec = afterDecomm.get(cellId);
        if (!rec) {
          rec = {
            cell_id: cellId,
            status: cellMeta.status,
            decommissioned_at: cellMeta.decommissioned_at,
            countGt: 0,
            countEq: 0,
            minTsMs: Infinity,
            maxTsMs: -Infinity,
          };
          afterDecomm.set(cellId, rec);
        }
        rec.countGt += 1;
        if (tsMs < rec.minTsMs) rec.minTsMs = tsMs;
        if (tsMs > rec.maxTsMs) rec.maxTsMs = tsMs;
      } else if (tsMs === cellMeta.decommMs) {
        totalAtDecommEq += 1;
        let rec = afterDecomm.get(cellId);
        if (!rec) {
          rec = {
            cell_id: cellId,
            status: cellMeta.status,
            decommissioned_at: cellMeta.decommissioned_at,
            countGt: 0,
            countEq: 0,
            minTsMs: Infinity,
            maxTsMs: -Infinity,
          };
          afterDecomm.set(cellId, rec);
        }
        rec.countEq += 1;
      }
    }

    // 3. prb_util per vendor
    const vendor = cellMeta ? cellMeta.vendor : 'UNKNOWN';
    const vs = getOrCreateVendorStats(vendorStats, vendor);
    vs.totalRows += 1;
    if (prbRes.empty) {
      vs.emptyCount += 1;
    } else if (!prbRes.valid) {
      vs.invalidCount += 1;
    } else {
      const v = prbRes.value;
      vs.validCount += 1;
      if (v < 0) vs.negativeCount += 1;
      if (v < vs.min) vs.min = v;
      if (v > vs.max) vs.max = v;
      vs.sum += v;

      if (v === 0) vs.zeroCount += 1;
      else if (v > 0 && v < 1) vs.ratioStrictly01Count += 1;
      else if (v === 1) vs.eqOneCount += 1;
      else if (v > 1 && v <= 100) vs.gt1To100Count += 1;
      else if (v > 100) vs.gt100Count += 1;

      let cb = cellPrbBuckets.get(cellId);
      if (!cb) {
        cb = { vendor, lt1: 0, gt1: 0 };
        cellPrbBuckets.set(cellId, cb);
      }
      if (v > 0 && v < 1) cb.lt1 += 1;
      else if (v > 1) cb.gt1 += 1;
    }

    // 4. avail_sec
    if (availRes.empty) {
      availEmpty += 1;
    } else if (!availRes.valid) {
      availInvalid += 1;
    } else {
      const a = availRes.value;
      availValid += 1;
      if (a < availMin) availMin = a;
      if (a > availMax) availMax = a;
      if (a < 0) availBelow0 += 1;
      if (a > 300) availAbove300 += 1;
      if (a === 0) availEq0 += 1;
      else if (a === 300) availEq300 += 1;
      else if (a > 0 && a < 300) availBetween0And300 += 1;
      if (a < 0 || a > 300) {
        availOutOfRangeValueCounts.set(a, (availOutOfRangeValueCounts.get(a) || 0) + 1);
        if (availOutOfRangeSamples.length < 10) {
          availOutOfRangeSamples.push({ lineNo, ingest_seq: rawSeq, cell_id: cellId, ts: rawTs, avail_sec: a });
        }
      }
    }

    // Store compact observation for per-cell ts-ordered analysis
    if (cellId) {
      let arr = perCellObs.get(cellId);
      if (!arr) {
        arr = [];
        perCellObs.set(cellId, arr);
      }
      arr.push([
        tsMs,
        seqRes.valid ? seqRes.value : NaN,
        dlRes.valid ? dlRes.value : NaN,
        rrcRes.valid ? rrcRes.value : NaN,
        dropRes.valid ? dropRes.value : NaN,
        attRes.valid ? attRes.value : NaN,
        lineNo,
      ]);
    }
  }

  // Finalize vendor cell mixing summary
  for (const cb of cellPrbBuckets.values()) {
    const vs = vendorStats.get(cb.vendor);
    if (!vs) continue;
    if (cb.lt1 > 0 && cb.gt1 > 0) vs.cellsMixing += 1;
    else if (cb.lt1 > 0) vs.cellsWithLt1Only += 1;
    else if (cb.gt1 > 0) vs.cellsWithGt1 += 1;
  }

  // Analyze per-cell observations in ts order (#1 duplicates, #5 counter decreases, #6 missing intervals)
  let dupKeyCount = 0;
  let dupExtraRowCount = 0;
  const dupSamples = [];
  let dupIdenticalValues = 0;
  let dupDifferentValues = 0;

  const counterMetrics = [
    { name: 'dl_bytes_total', colIdx: 2, decreases: 0, cellsWithDecrease: 0, samples: [] },
    { name: 'rrc_conn', colIdx: 3, decreases: 0, cellsWithDecrease: 0, samples: [] },
    { name: 'drop_calls', colIdx: 4, decreases: 0, cellsWithDecrease: 0, samples: [] },
    { name: 'call_attempts', colIdx: 5, decreases: 0, cellsWithDecrease: 0, samples: [] },
  ];

  const globalSpanIntervals = Math.floor((globalMaxTsMs - globalMinTsMs) / INTERVAL_MS) + 1;
  let cleanReadingCount = 0;
  let postDedupDlRestarts = 0;
  let postDedupDlRestartCells = 0;
  const postDedupRestartSamples = [];
  let totalMissingInOwnSpan = 0;
  let totalMissingInGlobalSpan = 0;
  let cellsWithMissingOwnSpan = 0;
  let cellsWithMissingGlobalSpan = 0;
  const missingByCell = [];

  for (const [cellId, obs] of perCellObs.entries()) {
    obs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[6] - b[6]);

    // Duplicates & unique timestamps
    const uniqueTs = new Set();
    let prevTs = null;
    let runCount = 0;
    let firstInRun = null;

    for (let i = 0; i < obs.length; i += 1) {
      const row = obs[i];
      const tsMs = row[0];
      uniqueTs.add(tsMs);
      if (tsMs === prevTs) {
        runCount += 1;
        dupExtraRowCount += 1;
        if (runCount === 2) dupKeyCount += 1;

        const sameCounters =
          row[2] === firstInRun[2] &&
          row[3] === firstInRun[3] &&
          row[4] === firstInRun[4] &&
          row[5] === firstInRun[5];
        if (sameCounters) dupIdenticalValues += 1;
        else dupDifferentValues += 1;

        if (dupSamples.length < 10) {
          dupSamples.push({
            cell_id: cellId,
            ts: new Date(tsMs).toISOString(),
            firstSeq: firstInRun[1],
            dupSeq: row[1],
            sameCounters,
          });
        }
      } else {
        prevTs = tsMs;
        runCount = 1;
        firstInRun = row;
      }
    }

    // Counter decreases in ts order (raw)
    for (const metric of counterMetrics) {
      let prevVal = null;
      let prevRow = null;
      let cellDec = 0;
      for (let i = 0; i < obs.length; i += 1) {
        const row = obs[i];
        const val = row[metric.colIdx];
        if (!Number.isFinite(val)) continue;
        if (prevVal !== null && val < prevVal) {
          metric.decreases += 1;
          cellDec += 1;
          if (metric.samples.length < 10) {
            metric.samples.push({
              cell_id: cellId,
              prevTs: new Date(prevRow[0]).toISOString(),
              currTs: new Date(row[0]).toISOString(),
              prevSeq: prevRow[1],
              currSeq: row[1],
              prevVal,
              currVal: val,
              delta: val - prevVal,
            });
          }
        }
        prevVal = val;
        prevRow = row;
      }
      if (cellDec > 0) metric.cellsWithDecrease += 1;
    }

    // Post-dedup dl_bytes_total restarts (keep highest ingest_seq per (cell_id, ts))
    // obs is sorted by tsMs asc, ingest_seq asc, lineNo asc -> last item for each tsMs wins
    let dedupPrevDl = null;
    let dedupPrevRow = null;
    let cellPostDedupRestarts = 0;
    for (let i = 0; i < obs.length; i += 1) {
      const isLastInTsGroup = i === obs.length - 1 || obs[i + 1][0] !== obs[i][0];
      if (!isLastInTsGroup) continue;
      cleanReadingCount += 1;
      const row = obs[i];
      const dl = row[2];
      if (!Number.isFinite(dl)) continue;
      if (dedupPrevDl !== null && dl < dedupPrevDl) {
        postDedupDlRestarts += 1;
        cellPostDedupRestarts += 1;
        if (postDedupRestartSamples.length < 10) {
          postDedupRestartSamples.push({
            cell_id: cellId,
            prevTs: new Date(dedupPrevRow[0]).toISOString(),
            currTs: new Date(row[0]).toISOString(),
            prevSeq: dedupPrevRow[1],
            currSeq: row[1],
            prevVal: dedupPrevDl,
            currVal: dl,
            delta: dl - dedupPrevDl,
          });
        }
      }
      dedupPrevDl = dl;
      dedupPrevRow = row;
    }
    if (cellPostDedupRestarts > 0) postDedupDlRestartCells += 1;

    // Missing intervals
    const cellMinTs = obs[0][0];
    const cellMaxTs = obs[obs.length - 1][0];
    const ownExpected = Math.floor((cellMaxTs - cellMinTs) / INTERVAL_MS) + 1;
    const missingOwn = ownExpected - uniqueTs.size;

    const cellMeta = cells.get(cellId);
    // Expected in global span (or up to decommissioned_at if decommissioned within global span)
    const effectiveEndMs =
      cellMeta && cellMeta.decommMs !== null && cellMeta.decommMs < globalMaxTsMs
        ? cellMeta.decommMs
        : globalMaxTsMs;
    const expectedUntilEnd =
      effectiveEndMs >= globalMinTsMs
        ? Math.floor((effectiveEndMs - globalMinTsMs) / INTERVAL_MS) + 1
        : 0;
    const missingGlobal = globalSpanIntervals - uniqueTs.size;
    const missingUntilDecommOrGlobal = expectedUntilEnd - [...uniqueTs].filter((t) => t <= effectiveEndMs).length;

    if (missingOwn > 0) {
      cellsWithMissingOwnSpan += 1;
      totalMissingInOwnSpan += missingOwn;
    }
    if (missingGlobal > 0) {
      cellsWithMissingGlobalSpan += 1;
      totalMissingInGlobalSpan += missingGlobal;
    }
    missingByCell.push({
      cell_id: cellId,
      vendor: cellMeta ? cellMeta.vendor : 'UNKNOWN',
      status: cellMeta ? cellMeta.status : 'UNKNOWN',
      uniqueTsCount: uniqueTs.size,
      ownExpected,
      missingOwn,
      missingGlobal,
      missingUntilDecommOrGlobal,
      firstTs: new Date(cellMinTs).toISOString(),
      lastTs: new Date(cellMaxTs).toISOString(),
    });
  }

  // Cells in cells.csv with 0 KPI rows
  const cellsWithZeroRows = [];
  for (const [cellId, meta] of cells.entries()) {
    if (!perCellObs.has(cellId)) {
      cellsWithZeroRows.push(meta);
    }
  }

  // Print report
  console.log('\n==================== KPI 5-MIN AUDIT REPORT ====================');
  console.log(`Total data rows: ${totalDataLines}`);
  console.log(`Global ts range: ${new Date(globalMinTsMs).toISOString()} .. ${new Date(globalMaxTsMs).toISOString()} (${globalSpanIntervals} x 5-min slots)`);
  console.log(`Non-5min-aligned timestamps: ${non5MinAlignedCount}`);
  console.log(`Distinct cells in KPI data: ${perCellObs.size} (cells.csv has ${cells.size}; cells with 0 rows: ${cellsWithZeroRows.length})`);

  console.log('\n--- 1. ingest_seq & Duplicate (cell_id, ts) Pairs ---');
  console.log(`ingest_seq range: ${minSeq} .. ${maxSeq}`);
  console.log(`Is ingest_seq strictly increasing? ${seqNonIncreasingCount === 0 ? 'YES' : 'NO'} (violations: ${seqNonIncreasingCount})`);
  if (seqViolations.length > 0) console.log('Sample violations:', seqViolations);
  console.log(`Duplicate (cell_id, ts) distinct pairs: ${dupKeyCount}`);
  console.log(`Duplicate extra rows: ${dupExtraRowCount} (identical counters: ${dupIdenticalValues}, differing counters: ${dupDifferentValues})`);
  if (dupSamples.length > 0) console.log('Sample duplicates:', dupSamples.slice(0, 5));

  console.log('\n--- 2. Max Lateness (latest ts seen so far - row ts) ---');
  console.log(`Rows behind latest ts seen so far (lateness > 0): ${lateRowCount}`);
  console.log(`  > 1h: ${lateGt1hCount}, > 2h: ${lateGt2hCount}, > 6h: ${lateGt6hCount}, > 12h: ${lateGt12hCount}, > 24h: ${lateGt24hCount}`);
  console.log(`Max lateness: ${formatDurationMs(maxLatenessMs)}`);
  console.log(`Is max lateness <= 2h? ${maxLatenessMs <= TWO_HOURS_MS ? 'YES' : 'NO'}`);
  if (maxLatenessSample) console.log('Max lateness row:', maxLatenessSample);

  console.log('\n--- 3. prb_util Per Vendor (joined with cells.csv) ---');
  for (const vs of [...vendorStats.values()].sort((a, b) => a.vendor.localeCompare(b.vendor))) {
    const mean = vs.validCount > 0 ? vs.sum / vs.validCount : NaN;
    console.log(
      `Vendor ${vs.vendor}: rows=${vs.totalRows}, valid=${vs.validCount}, empty=${vs.emptyCount}, invalid=${vs.invalidCount}, neg=${vs.negativeCount}, ` +
        `min=${vs.min}, max=${vs.max}, mean=${Number.isFinite(mean) ? mean.toFixed(4) : 'N/A'}`,
    );
    console.log(
      `  distribution: ==0: ${vs.zeroCount}, (0,1): ${vs.ratioStrictly01Count}, ==1: ${vs.eqOneCount}, (1,100]: ${vs.gt1To100Count}, >100: ${vs.gt100Count} | ` +
        `cells(<1 only): ${vs.cellsWithLt1Only}, cells(>1 only): ${vs.cellsWithGt1}, cells(mixing): ${vs.cellsMixing}`,
    );
  }

  console.log('\n--- 4. avail_sec Range & Values Outside 0-300 ---');
  console.log(`avail_sec valid=${availValid}, empty=${availEmpty}, invalid=${availInvalid}`);
  console.log(`avail_sec min=${availMin}, max=${availMax}`);
  console.log(`avail_sec distribution: ==0: ${availEq0}, ==300: ${availEq300}, strictly between (0,300): ${availBetween0And300}`);
  console.log(`Values < 0: ${availBelow0}, Values > 300: ${availAbove300}`);
  if (availOutOfRangeValueCounts.size > 0) {
    console.log('Distinct out-of-range values:', Object.fromEntries(availOutOfRangeValueCounts));
    console.log('Sample out-of-range rows:', availOutOfRangeSamples.slice(0, 5));
  }

  console.log('\n--- 5. Counter Decreases (ts order), Nulls, Negatives, Malformed Lines ---');
  console.log(`Malformed lines: ${malformedLines}`);
  if (malformedSamples.length > 0) console.log('Sample malformed lines:', malformedSamples);
  console.log('Null/empty counts per column:', nullCounts);
  console.log('Invalid non-empty number counts:', invalidNumCounts);
  console.log('Negative value counts:', negativeCounts);
  for (const [col, samples] of Object.entries(negativeSamples)) {
    if (samples.length > 0) console.log(`  Negative samples (${col}):`, samples);
  }
  for (const m of counterMetrics) {
    console.log(
      `Counter decreases for ${m.name}: ${m.decreases} decreases across ${m.cellsWithDecrease} cells`,
    );
    if (m.samples.length > 0) console.log(`  Samples (${m.name}):`, m.samples.slice(0, 5));
  }
  console.log(
    `Post-dedup dl_bytes_total restarts (highest ingest_seq per (cell_id, ts); clean rows=${cleanReadingCount}): ` +
      `${postDedupDlRestarts} restarts across ${postDedupDlRestartCells} cells (vs ${counterMetrics[0].decreases} raw decreases)`,
  );
  if (postDedupRestartSamples.length > 0) {
    console.log('  Samples (post-dedup dl_bytes_total restarts):', postDedupRestartSamples.slice(0, 5));
  }

  console.log('\n--- 6. Missing Intervals, Unknown cell_ids, Rows After decommissioned_at ---');
  console.log(
    `Missing intervals within each cell's [firstTs, lastTs] span: ${totalMissingInOwnSpan} across ${cellsWithMissingOwnSpan} cells`,
  );
  console.log(
    `Missing intervals vs global span (${globalSpanIntervals} slots): ${totalMissingInGlobalSpan} across ${cellsWithMissingGlobalSpan} cells`,
  );
  missingByCell.sort((a, b) => b.missingOwn - a.missingOwn || b.missingGlobal - a.missingGlobal);
  console.log('Top 10 cells by missing intervals (own span):', missingByCell.slice(0, 10));
  if (cellsWithZeroRows.length > 0) {
    console.log('Cells in cells.csv with 0 KPI rows:', cellsWithZeroRows);
  }
  console.log(
    `Unknown cell_ids (not in cells.csv): ${unknownCells.size} distinct, rows=${[...unknownCells.values()].reduce((a, b) => a + b, 0)}`,
  );
  if (unknownCells.size > 0) console.log('Unknown cell_ids:', Object.fromEntries(unknownCells));

  console.log(`Rows strictly after decommissioned_at (ts > decommissioned_at): ${totalAfterDecommGt} (at exact decommissioned_at: ${totalAtDecommEq})`);
  for (const rec of afterDecomm.values()) {
    console.log(
      `  ${rec.cell_id} (status=${rec.status}, decommissioned_at=${rec.decommissioned_at}): ` +
        `rows_after=${rec.countGt}, rows_at_exact=${rec.countEq}, range=${new Date(rec.minTsMs).toISOString()} .. ${new Date(rec.maxTsMs).toISOString()}`,
    );
  }

  const outDir = path.resolve(__dirname, '../output');
  fs.mkdirSync(outDir, { recursive: true });
  const auditJson = {
    generatedAt: new Date().toISOString(),
    totalRows: totalDataLines,
    cleanRows: cleanReadingCount,
    duplicates: dupKeyCount,
    identicalDuplicates: dupIdenticalValues,
    differingDuplicates: dupDifferentValues,
    rawDecreases: counterMetrics[0].decreases,
    postDedupRestarts: postDedupDlRestarts,
    postDedupRestartCells: postDedupDlRestartCells,
    maxLatenessMs,
    maxLatenessLabel: `${Math.floor(maxLatenessMs / 3600000)}h ${Math.floor((maxLatenessMs % 3600000) / 60000)}m`,
    lateRowCount,
    lateGt2hCount,
    availEq0,
    availEq300,
    availPartial: availBetween0And300,
    missingIntervalsOwn: totalMissingInOwnSpan,
    missingIntervalsGlobal: totalMissingInGlobalSpan,
    emptyPrbCount: nullCounts.prb_util,
    malformedLines,
    unknownCellCount: unknownCells.size,
    rowsAfterDecommissioned: totalAfterDecommGt,
    vendorPrb: [...vendorStats.values()]
      .sort((a, b) => a.vendor.localeCompare(b.vendor))
      .map((vs) => ({
        vendor: vs.vendor,
        rows: vs.totalRows,
        valid: vs.validCount,
        empty: vs.emptyCount,
        min: vs.min,
        max: vs.max,
        mean: vs.validCount > 0 ? Number((vs.sum / vs.validCount).toFixed(4)) : null,
        unit: vs.max <= 1 ? 'ratio (0-1)' : 'percent (0-100)',
      })),
  };
  const auditJsonPath = path.join(outDir, 'audit.json');
  fs.writeFileSync(auditJsonPath, JSON.stringify(auditJson, null, 2));
  console.log(`\nWrote audit summary to ${auditJsonPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
