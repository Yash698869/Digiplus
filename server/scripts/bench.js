import { runPipeline } from '../src/pipeline/index.js';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

async function benchWorkers(workerCount, runs = 3) {
  const rowsPerSecRuns = [];
  const elapsedRuns = [];
  let lastSummary = null;

  for (let i = 1; i <= runs; i += 1) {
    const res = await runPipeline({ workers: workerCount });
    rowsPerSecRuns.push(res.rowsPerSec);
    elapsedRuns.push(res.elapsedMs);
    lastSummary = res;

    console.log(
      `[workers=${workerCount} run ${i}/${runs}] ` +
        `${Math.round(res.rowsPerSec).toLocaleString()} rows/s | ` +
        `${res.elapsedMs.toFixed(1)} ms | ` +
        `clean=${res.cleanReadingCount}, dups=${res.duplicatesDropped}, restarts=${res.restarts}, ` +
        `totalBytes=${res.totalBytes}, prbMean=${res.prbMean?.toFixed(4)}`,
    );
  }

  const medRowsPerSec = median(rowsPerSecRuns);
  const medElapsed = median(elapsedRuns);
  return { workerCount, medRowsPerSec, medElapsed, summary: lastSummary };
}

async function main() {
  console.log('Benchmarking streaming multi-worker pipeline (3 runs each, end-to-end)...\n');

  const w1 = await benchWorkers(1, 3);
  console.log('');
  const w4 = await benchWorkers(4, 3);

  console.log('\n=== MEDIAN RESULTS ===');
  console.log(`1 worker : ${Math.round(w1.medRowsPerSec).toLocaleString()} rows/sec (median elapsed ${w1.medElapsed.toFixed(1)} ms)`);
  console.log(`4 workers: ${Math.round(w4.medRowsPerSec).toLocaleString()} rows/sec (median elapsed ${w4.medElapsed.toFixed(1)} ms)`);
  console.log(`Speedup  : ${(w4.medRowsPerSec / w1.medRowsPerSec).toFixed(2)}x`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
