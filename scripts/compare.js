import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeConfig } from '../server/src/pipeline/config.js';
import { runPipeline } from '../server/src/pipeline/index.js';
import { detectIncidents } from '../server/src/detect/incidents.js';
import { detectSleepingCells } from '../server/src/detect/sleeping.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ORACLE_PATH = path.join(ROOT, 'tools', 'oracle.py');

async function runOracle(argv) {
  const { stdout } = await execFileAsync('python3', [ORACLE_PATH, ...argv], {
    cwd: ROOT,
    env: process.env,
  });
  const jsonLine = stdout
    .split('\n')
    .find((line) => line.startsWith('ORACLE_JSON='));
  if (!jsonLine) {
    throw new Error(`Oracle did not emit ORACLE_JSON line.\nOutput:\n${stdout}`);
  }
  return JSON.parse(jsonLine.slice('ORACLE_JSON='.length));
}

function pad(str, width) {
  return String(str).padEnd(width);
}

function setsEqual(a, b) {
  if (a.length !== b.length) return false;
  const sb = new Set(b);
  return a.every((x) => sb.has(x));
}

async function main() {
  const argv = process.argv.slice(2);
  const cfg = getRuntimeConfig({}, argv);

  const [pipeline, oracle] = await Promise.all([
    runPipeline({ workers: cfg.DEFAULT_WORKERS, config: cfg }),
    runOracle(argv),
  ]);

  const incResult = await detectIncidents(pipeline.cells, { config: cfg });
  const sleepResult = await detectSleepingCells(pipeline.cells, incResult.incidents, {
    config: cfg,
    writeOutput: false,
  });

  const nodeA1 = pipeline.cleanReadingCount;
  const nodeA2Exact = pipeline.totalBytes / cfg.GB_BYTES;
  const nodeA2_2dp = nodeA2Exact.toFixed(2);
  const nodeA3 = incResult.a3;
  const nodeA4Exact = pipeline.prbMean;
  const nodeA4_2dp = nodeA4Exact.toFixed(2);
  const nodeRestarts = pipeline.restarts;
  const nodeA5 = sleepResult.suspects.map((s) => s.cellId).sort();
  const oracleA5 = [...oracle.a5].sort();

  const rows = [
    {
      metric: 'A1 (clean rows)',
      node: String(nodeA1),
      oracle: String(oracle.a1),
      status: nodeA1 === oracle.a1 ? 'MATCH' : 'MISMATCH',
    },
    {
      metric: 'A2 (vol / gbBytes)',
      node: `${nodeA2_2dp} (${nodeA2Exact.toFixed(6)})`,
      oracle: `${oracle.a2_2dp} (${oracle.a2_exact.toFixed(6)})`,
      status:
        nodeA2_2dp === oracle.a2_2dp && Math.abs(nodeA2Exact - oracle.a2_exact) < 1e-6
          ? 'MATCH'
          : 'MISMATCH',
    },
    {
      metric: 'A3 (unplanned inc)',
      node: `${nodeA3} (tot=${incResult.totalCount}, plan=${incResult.plannedCount})`,
      oracle: `${oracle.a3} (tot=${oracle.a3_total}, plan=${oracle.a3_planned})`,
      status:
        nodeA3 === oracle.a3 &&
        incResult.totalCount === oracle.a3_total &&
        incResult.plannedCount === oracle.a3_planned
          ? 'MATCH'
          : 'MISMATCH',
    },
    {
      metric: 'A4 (mean PRB, 2dp)',
      node: `${nodeA4_2dp} (${nodeA4Exact.toFixed(9)})`,
      oracle: `${oracle.a4_2dp} (${oracle.a4_exact.toFixed(9)})`,
      status:
        nodeA4_2dp === oracle.a4_2dp && Math.abs(nodeA4Exact - oracle.a4_exact) < 1e-9
          ? 'MATCH'
          : 'MISMATCH',
    },
    {
      metric: 'restarts',
      node: String(nodeRestarts),
      oracle: String(oracle.restarts),
      status: nodeRestarts === oracle.restarts ? 'MATCH' : 'MISMATCH',
    },
    {
      metric: 'A5 (sleeping set)',
      node: `${nodeA5.length} cells: ${nodeA5.join(',')}`,
      oracle: `${oracleA5.length} cells: ${oracleA5.join(',')}`,
      status: setsEqual(nodeA5, oracleA5) ? 'MATCH' : 'MISMATCH',
    },
  ];

  console.log('\n=== NODE PIPELINE vs PANDAS ORACLE ===');
  console.log(
    `${pad('Metric', 20)} | ${pad('Node Pipeline', 38)} | ${pad('Pandas Oracle', 38)} | Status`,
  );
  console.log(`${'-'.repeat(20)}-+-${'-'.repeat(38)}-+-${'-'.repeat(38)}-+----------`);
  for (const r of rows) {
    console.log(
      `${pad(r.metric, 20)} | ${pad(r.node, 38)} | ${pad(r.oracle, 38)} | ${r.status}`,
    );
  }

  if (rows.some((r) => r.status === 'MISMATCH')) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
