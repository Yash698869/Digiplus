import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeAnswers } from '../server/scripts/answers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BASELINE_PATH = path.resolve(__dirname, '../answers.baseline.json');

function valuesEqual(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}

async function main() {
  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(`Missing baseline file: ${BASELINE_PATH}`);
    process.exit(1);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const current = await computeAnswers({}, process.argv.slice(2));

  const keys = [...new Set([...Object.keys(baseline), ...Object.keys(current)])];
  const diffs = [];

  for (const k of keys) {
    if (!valuesEqual(baseline[k], current[k])) {
      diffs.push({ field: k, before: baseline[k], after: current[k] });
    }
  }

  if (diffs.length === 0) {
    console.log('No differences from answers.baseline.json.');
    return;
  }

  console.log('\n=== DIFF VS answers.baseline.json ===');
  for (const d of diffs) {
    console.log(`${d.field}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
