import { pathToFileURL } from 'node:url';
import { getRuntimeConfig } from '../src/pipeline/config.js';
import { runPipeline } from '../src/pipeline/index.js';
import { detectIncidents } from '../src/detect/incidents.js';
import { detectSleepingCells } from '../src/detect/sleeping.js';

export async function computeAnswers(overrides = {}, argv = process.argv.slice(2)) {
  const cfg = getRuntimeConfig(overrides, argv);
  const pipeline = await runPipeline({ workers: cfg.DEFAULT_WORKERS, config: cfg });
  const incResult = await detectIncidents(pipeline.cells, { config: cfg });
  const sleepResult = await detectSleepingCells(pipeline.cells, incResult.incidents, {
    config: cfg,
    writeOutput: false,
  });

  const a2Exact = pipeline.totalBytes / cfg.GB_BYTES;
  const a4Exact = pipeline.prbMean;
  const suspects = sleepResult.suspects.map((s) => s.cellId).sort();

  return {
    A1: pipeline.cleanReadingCount,
    A2: Number(a2Exact.toFixed(2)),
    A2_exact: a2Exact,
    totalBytes: pipeline.totalBytes,
    A3: incResult.a3,
    A3_total: incResult.totalCount,
    A3_planned: incResult.plannedCount,
    A4: Number(a4Exact.toFixed(2)),
    A4_exact: a4Exact,
    A5: suspects.length,
    restarts: pipeline.restarts,
    duplicates: pipeline.duplicatesDropped,
    suspects,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  computeAnswers()
    .then((ans) => {
      console.log(JSON.stringify(ans, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
