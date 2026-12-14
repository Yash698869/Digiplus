import { runPipeline } from '../src/pipeline/index.js';
import { detectIncidents } from '../src/detect/incidents.js';
import { detectSleepingCells } from '../src/detect/sleeping.js';

async function main() {
  const pipeline = await runPipeline({ workers: 4 });
  const incResult = await detectIncidents(pipeline.cells);
  const sleepResult = await detectSleepingCells(pipeline.cells, incResult.incidents);

  console.log('\n=== INCIDENT DETECTION (R4, R5, R6) ===');
  console.log(
    `Total site incidents: ${incResult.totalCount} | Planned: ${incResult.plannedCount} | A3 (Unplanned): ${incResult.a3}`,
  );
  console.log('\nSensitivity table:');
  console.table(incResult.sensitivity);

  console.log('Maintenance windows matching NO incident:');
  if (incResult.unmatchedMaintenance.length === 0) {
    console.log('  (none)');
  } else {
    console.table(
      incResult.unmatchedMaintenance.map((w) => ({
        ticket: w.ticket,
        site: w.site_id,
        activity: w.activity,
        start_ist: w.start_ist,
        end_ist: w.end_ist,
        start_utc: w.startUtc,
        end_utc: w.endUtc,
      })),
    );
  }

  console.log('\n=== SLEEPING CELL DETECTION (TOP 25 CANDIDATES) ===');
  console.table(sleepResult.top25);

  console.log(`\nFlagged sleeping cells (${sleepResult.suspects.length}) -> written to ${sleepResult.outputPath}:`);
  for (const s of sleepResult.suspects) {
    console.log(`  - ${s.cellId} (${s.site}, ${s.vendor}): ${s.explanation}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
