import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeConfig, parseCliFlags } from '../server/src/pipeline/config.js';
import { runPipeline } from '../server/src/pipeline/index.js';
import { applyLateIncremental } from '../server/src/pipeline/late.js';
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
  const flags = parseCliFlags(argv);
  const extraPath = flags.extra || (flags['apply-late'] ? 'data/kpi_late.csv' : null);

  let cfg = getRuntimeConfig({}, argv);
  let oracleArgv = argv;

  let nodeA1;
  let nodeTotalBytes;
  let nodeA3;
  let nodeIncTotal;
  let nodeIncPlanned;
  let nodeA4Exact;
  let nodeRestarts;
  let nodeA5;

  if (extraPath) {
    if (!flags['incident-min-intervals']) {
      cfg = { ...cfg, INCIDENT_MIN_INTERVALS: 3 };
      oracleArgv = [...argv, '--incident-min-intervals=3'];
    }
    const resolvedExtra = path.isAbsolute(extraPath) ? extraPath : path.join(ROOT, extraPath);
    if (!flags.extra) oracleArgv = [...oracleArgv, '--extra', extraPath];

    const [incApplied, oracle] = await Promise.all([
      applyLateIncremental({
        latePath: resolvedExtra,
        saveSnapshot: false,
        configOverrides: cfg,
      }),
      runOracle(oracleArgv),
    ]);

    nodeA1 = incApplied.table.both.A1;
    nodeTotalBytes = incApplied.table.both.totalBytes;
    nodeA3 = incApplied.table.both.A3;
    nodeIncTotal = incApplied.table.both.A3_total;
    nodeIncPlanned = incApplied.table.both.A3_planned;
    nodeA4Exact = incApplied.table.both.A4_exact;
    nodeRestarts = incApplied.table.both.restarts;
    nodeA5 = incApplied.table.both.suspects;
    return printComparison(cfg, oracle, {
      nodeA1,
      nodeTotalBytes,
      nodeA3,
      nodeIncTotal,
      nodeIncPlanned,
      nodeA4Exact,
      nodeRestarts,
      nodeA5,
    });
  }

  const [pipeline, oracle] = await Promise.all([
    runPipeline({ workers: cfg.DEFAULT_WORKERS, config: cfg }),
    runOracle(oracleArgv),
  ]);

  const incResult = await detectIncidents(pipeline.cells, { config: cfg });
  const sleepResult = await detectSleepingCells(pipeline.cells, incResult.incidents, {
    config: cfg,
    writeOutput: false,
  });

  return printComparison(cfg, oracle, {
    nodeA1: pipeline.cleanReadingCount,
    nodeTotalBytes: pipeline.totalBytes,
    nodeA3: incResult.a3,
    nodeIncTotal: incResult.totalCount,
    nodeIncPlanned: incResult.plannedCount,
    nodeA4Exact: pipeline.prbMean,
    nodeRestarts: pipeline.restarts,
    nodeA5: sleepResult.suspects.map((s) => s.cellId).sort(),
  });
}

function printComparison(
  cfg,
  oracle,
  { nodeA1, nodeTotalBytes, nodeA3, nodeIncTotal, nodeIncPlanned, nodeA4Exact, nodeRestarts, nodeA5 },
) {
  const nodeA2Exact = nodeTotalBytes / cfg.GB_BYTES;
  const nodeA2_2dp = nodeA2Exact.toFixed(2);
  const nodeA4_2dp = nodeA4Exact.toFixed(2);
  const oracleA5 = [...oracle.a5].sort();

  const rows = [
    {
      metric: 'A1 (clean rows)',
      node: String(nodeA1),
      oracle: String(oracle.a1),
      status: nodeA1 === oracle.a1 ? 'MATCH' : 'MISMATCH',
    },
    {
      metric: 'A2 / A6 (GB)',
      node: `${nodeA2_2dp} (${nodeA2Exact.toFixed(6)})`,
      oracle: `${oracle.a2_2dp} (${oracle.a2_exact.toFixed(6)})`,
      status:
        nodeA2_2dp === oracle.a2_2dp && Math.abs(nodeA2Exact - oracle.a2_exact) < 1e-6
          ? 'MATCH'
          : 'MISMATCH',
    },
    {
      metric: 'A3 / A7 (unplanned)',
      node: `${nodeA3} (tot=${nodeIncTotal}, plan=${nodeIncPlanned})`,
      oracle: `${oracle.a3} (tot=${oracle.a3_total}, plan=${oracle.a3_planned})`,
      status:
        nodeA3 === oracle.a3 &&
        nodeIncTotal === oracle.a3_total &&
        nodeIncPlanned === oracle.a3_planned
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
