import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipeline } from '../server/src/pipeline/index.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const ORACLE_PATH = path.join(ROOT, 'tools', 'oracle.py');

async function runOracle() {
  const { stdout } = await execFileAsync('python3', [ORACLE_PATH], { cwd: ROOT });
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

async function main() {
  const [pipeline, oracle] = await Promise.all([
    runPipeline({ workers: 4 }),
    runOracle(),
  ]);

  const nodeA1 = pipeline.cleanReadingCount;
  const nodeA2Exact = pipeline.totalBytes / 1e9;
  const nodeA2_2dp = nodeA2Exact.toFixed(2);
  const nodeA4Exact = pipeline.prbMean;
  const nodeA4_2dp = nodeA4Exact.toFixed(2);
  const nodeRestarts = pipeline.restarts;

  const rows = [
    {
      metric: 'A1 (clean rows)',
      node: String(nodeA1),
      oracle: String(oracle.a1),
      status: nodeA1 === oracle.a1 ? 'MATCH' : 'MISMATCH',
    },
    {
      metric: 'A2 (vol/1e9, 2dp)',
      node: `${nodeA2_2dp} (${nodeA2Exact.toFixed(6)})`,
      oracle: `${oracle.a2_2dp} (${oracle.a2_exact.toFixed(6)})`,
      status:
        nodeA2_2dp === oracle.a2_2dp && Math.abs(nodeA2Exact - oracle.a2_exact) < 1e-6
          ? 'MATCH'
          : 'MISMATCH',
    },
    {
      metric: 'A3 (placeholder)',
      node: 'N/A',
      oracle: 'N/A',
      status: 'PLACEHOLDER',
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
  ];

  console.log('\n=== NODE PIPELINE vs PANDAS ORACLE ===');
  console.log(
    `${pad('Metric', 20)} | ${pad('Node Pipeline', 26)} | ${pad('Pandas Oracle', 26)} | Status`,
  );
  console.log(`${'-'.repeat(20)}-+-${'-'.repeat(26)}-+-${'-'.repeat(26)}-+------------`);
  for (const r of rows) {
    console.log(
      `${pad(r.metric, 20)} | ${pad(r.node, 26)} | ${pad(r.oracle, 26)} | ${r.status}`,
    );
  }

  const hasMismatch = rows.some((r) => r.status === 'MISMATCH');
  if (hasMismatch) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
