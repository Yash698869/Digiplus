import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { applyLateIncremental } from '../src/pipeline/late.js';
import { persistRunResults } from '../src/store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_ENV_PATH = path.resolve(__dirname, '../../.env');
if (fs.existsSync(ROOT_ENV_PATH)) {
  dotenv.config({ path: ROOT_ENV_PATH });
}
dotenv.config();

function pad(val, width) {
  return String(val).padEnd(width);
}

function printIncidentDiff(label, diff) {
  console.log(`\n${label}:`);
  console.log(`  Created (${diff.created.length}):`, diff.created.map((i) => `${i.site} [${i.start.slice(5,16)}..${i.end.slice(11,16)}, ${i.durationMin}m, ${i.planned ? 'planned ' + i.ticket : 'unplanned'}]`));
  console.log(`  Removed (${diff.removed.length}):`, diff.removed.map((i) => `${i.site} [${i.start.slice(5,16)}..${i.end.slice(11,16)}, ${i.durationMin}m, ${i.planned ? 'planned ' + i.ticket : 'unplanned'}]`));
  console.log(`  Split (${diff.split.length}):`, diff.split.map((s) => `${s.before.site} [${s.before.start.slice(5,16)}..${s.before.end.slice(11,16)}] -> ${s.after.length} parts`));
  console.log(`  Shortened (${diff.shortened.length}):`, diff.shortened.map((s) => `${s.before.site} [${s.before.durationMin}m -> ${s.after.durationMin}m]`));
  console.log(`  Extended (${diff.extended.length}):`, diff.extended.map((s) => `${s.before.site} [${s.before.durationMin}m -> ${s.after.durationMin}m; ${s.before.start.slice(5,16)}..${s.before.end.slice(11,16)} -> ${s.after.start.slice(5,16)}..${s.after.end.slice(11,16)}]`));
}

async function main() {
  const res = await applyLateIncremental({ saveSnapshot: true });
  const { audit, table, A6, A7, incidentDiffUnderRule3, incidentDiffFromBase, sleepingChanged } = res;

  console.log('\n=== LATE FILE AUDIT (data/kpi_late.csv) ===');
  console.log(`Row count                     : ${audit.rowCount}`);
  console.log(`Malformed rows                : ${audit.malformedRows}`);
  console.log(`Late ingest_seq range         : ${audit.lateSeqMin} .. ${audit.lateSeqMax} (base: ${audit.baseSeqMin} .. ${audit.baseSeqMax})`);
  console.log(`Landed on empty slot (fill)   : ${audit.fillCount}`);
  console.log(`Landed on occupied (replace)  : ${audit.replaceCandidateCount} (higher seq won=${audit.replaceWinCount}, lower/eq seq ignored=${audit.replaceIgnoredCount})`);
  console.log(`Duplicate (cell, ts) in late  : ${audit.intraLateDuplicates}`);
  console.log(`Unknown cell_ids              : ${audit.unknownCells.length}${audit.unknownCells.length ? ' ' + audit.unknownCells.join(', ') : ''}`);
  console.log(`Rows after decommissioned_at  : ${audit.rowsAfterDecommissioned}`);
  console.log(`Min lateness (overall)        : ${audit.minLatenessLabel} (latest ts=${audit.latestOverallTs}; 20 replacement rows at 23:55)`);
  console.log(`Min lateness (fill rows <23:55): ${audit.minFillLatenessLabel} (>2h=${audit.minFillLatenessMs > 7200000 ? 'YES' : 'NO'})`);
  console.log(`Max lateness vs latest ts     : ${audit.maxLatenessLabel}`);
  console.log(`Dirty cells recomputed        : ${audit.dirtyCellCount}`);

  console.log('\n=== FOUR-COLUMN COMPARISON TABLE ===');
  const rows = [
    ['A1 (clean rows)', table.base.A1, table.lateOnly.A1, table.ruleOnly.A1, table.both.A1],
    ['A2 / A6 (GB, 2dp)', table.base.A2.toFixed(2), table.lateOnly.A2.toFixed(2), table.ruleOnly.A2.toFixed(2), table.both.A2.toFixed(2)],
    ['A3 / A7 (unplanned)', table.base.A3, table.lateOnly.A3, table.ruleOnly.A3, table.both.A3],
    ['A3 total incidents', table.base.A3_total, table.lateOnly.A3_total, table.ruleOnly.A3_total, table.both.A3_total],
    ['A3 planned incidents', table.base.A3_planned, table.lateOnly.A3_planned, table.ruleOnly.A3_planned, table.both.A3_planned],
    ['A4 (mean PRB %)', table.base.A4.toFixed(2), table.lateOnly.A4.toFixed(2), table.ruleOnly.A4.toFixed(2), table.both.A4.toFixed(2)],
    ['A5 (sleeping cells)', table.base.A5, table.lateOnly.A5, table.ruleOnly.A5, table.both.A5],
    ['Restarts', table.base.restarts, table.lateOnly.restarts, table.ruleOnly.restarts, table.both.restarts],
  ];

  console.log(
    `${pad('Metric', 22)} | ${pad('Base (min=2)', 14)} | ${pad('Late only (2)', 14)} | ${pad('Rule=3 only', 14)} | ${pad('Both (A6/A7)', 14)}`,
  );
  console.log(`${'-'.repeat(22)}-+-${'-'.repeat(14)}-+-${'-'.repeat(14)}-+-${'-'.repeat(14)}-+-${'-'.repeat(14)}`);
  for (const [m, c1, c2, c3, c4] of rows) {
    console.log(`${pad(m, 22)} | ${pad(c1, 14)} | ${pad(c2, 14)} | ${pad(c3, 14)} | ${pad(c4, 14)}`);
  }
  console.log(`\nA6 (total traffic GB after both): ${A6.toFixed(2)}`);
  console.log(`A7 (unplanned incidents after both): ${A7}`);
  console.log(`Sleeping-cell set changed? ${sleepingChanged ? 'YES' : 'NO'} (${table.both.suspects.join(', ')})`);

  printIncidentDiff('Incident changes from late rows (under min_intervals=3: Rule=3 only -> Both)', incidentDiffUnderRule3);
  printIncidentDiff('Overall incident changes (Base min=2 -> Both min=3)', incidentDiffFromBase);

  if (process.env.MONGO_URI) {
    try {
      await mongoose.connect(process.env.MONGO_URI);
      await persistRunResults({
        cellsMap: res.cells,
        incResult: res.incResult,
        sleepResult: res.sleepResult,
        cleanReadingCount: res.totals.cleanReadingCount,
        totalBytes: res.totals.totalBytes,
        prbMean: res.prbMean,
        duplicatesDropped: res.totals.duplicatesDropped,
        restarts: res.totals.restarts,
        benchInfo: {
          workers: res.config.DEFAULT_WORKERS,
          rawRowsRead: res.audit.rowCount,
          elapsedMs: 0,
          rowsPerSec: 0,
        },
        finalCfg: res.config,
        changeRequest: {
          applied: true,
          appliedAt: res.appliedAt,
          lateFile: res.lateFile,
          lateRows: res.audit.rowCount,
          dirtyCells: res.audit.dirtyCellCount,
          ruleMinIntervals: res.ruleMinIntervals,
          A6: res.A6,
          A7: res.A7,
          table: res.table,
          incidentDiffUnderRule3: res.incidentDiffUnderRule3,
        },
        lateAudit: res.audit,
        recordWorkerBench: false,
      });
      console.log('\nUpdated MongoDB (runs, maintenance_windows, quality, incidents, suspects, cells, grids).');
    } catch (err) {
      console.warn(`\nSkipped MongoDB sync (${err.message}).`);
    } finally {
      await mongoose.disconnect().catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
