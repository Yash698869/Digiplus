import fs from 'node:fs';
import readline from 'node:readline';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import {
  CELLS_CSV,
  DEFAULT_WORKERS,
  KPI_CSV,
  STREAM_HIGH_WATER_MARK,
  getRuntimeConfig,
} from './config.js';
import { reduceWorkerResults } from './reducer.js';

const WORKER_URL = new URL('./worker.js', import.meta.url);

function hashCellId(cellId) {
  let h = 5381;
  for (let i = 0; i < cellId.length; i += 1) {
    h = (h * 33 + cellId.charCodeAt(i)) % 4294967291;
  }
  return h;
}

async function loadCellsMeta(cellsPath) {
  const cellsMeta = new Map();
  const cellVendors = [];

  const rl = readline.createInterface({
    input: fs.createReadStream(cellsPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let isFirst = true;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    if (isFirst) {
      isFirst = false;
      if (line.startsWith('cell_id,')) continue;
    }

    const parts = line.split(',');
    const [cell_id, site_id, cluster, vendor, band_mhz, status, decommissioned_at = ''] = parts;
    cellsMeta.set(cell_id, {
      cell_id,
      site_id,
      cluster,
      vendor,
      band_mhz: Number(band_mhz),
      status,
      decommissioned_at: decommissioned_at || null,
    });
    cellVendors.push([cell_id, vendor]);
  }

  return { cellsMeta, cellVendors };
}

export async function runPipeline({
  workers: workerCount = DEFAULT_WORKERS,
  kpiPath = KPI_CSV,
  cellsPath = CELLS_CSV,
  config: configOverrides = null,
  includeReadings = false,
} = {}) {
  const cfg = configOverrides && configOverrides.WATERMARK_MS !== undefined
    ? configOverrides
    : getRuntimeConfig(configOverrides || {});
  const startMs = performance.now();
  const { cellsMeta, cellVendors } = await loadCellsMeta(cellsPath);

  const workerPool = [];
  const workerPromises = [];

  for (let i = 0; i < workerCount; i += 1) {
    const w = new Worker(WORKER_URL, {
      workerData: { cellVendors, rules: cfg, includeReadings },
    });
    workerPool.push(w);
    workerPromises.push(
      new Promise((resolve, reject) => {
        w.once('message', (msg) => {
          if (msg && msg.type === 'done') resolve(msg);
          else reject(new Error(`Unexpected worker message: ${JSON.stringify(msg)}`));
        });
        w.once('error', reject);
        w.once('exit', (code) => {
          if (code !== 0) reject(new Error(`Worker ${i} exited with code ${code}`));
        });
      }),
    );
  }

  const batches = Array.from({ length: workerCount }, () => []);
  const cellWorkerCache = new Map();
  const tsCache = new Map();

  let rawRowsRead = 0;
  let latestTsSeenMs = -Infinity;
  let minSeq = Infinity;
  let maxSeq = -Infinity;

  const rl = readline.createInterface({
    input: fs.createReadStream(kpiPath, {
      encoding: 'utf8',
      highWaterMark: STREAM_HIGH_WATER_MARK,
    }),
    crlfDelay: Infinity,
  });

  let checkedHeader = false;
  for await (const rawLine of rl) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line) continue;
    if (!checkedHeader) {
      checkedHeader = true;
      if (line.startsWith('ingest_seq,')) continue;
    }

    const c1 = line.indexOf(',');
    if (c1 === -1) continue;
    const c2 = line.indexOf(',', c1 + 1);
    if (c2 === -1) continue;
    const c3 = line.indexOf(',', c2 + 1);
    if (c3 === -1) continue;

    rawRowsRead += 1;

    if (includeReadings) {
      const seq = Number(line.slice(0, c1));
      if (Number.isFinite(seq)) {
        if (seq < minSeq) minSeq = seq;
        if (seq > maxSeq) maxSeq = seq;
      }
    }

    const tsStr = line.slice(c1 + 1, c2);
    let tsMs = tsCache.get(tsStr);
    if (tsMs === undefined) {
      tsMs = Date.parse(tsStr);
      if (Number.isFinite(tsMs)) tsCache.set(tsStr, tsMs);
    }
    if (tsMs > latestTsSeenMs) {
      latestTsSeenMs = tsMs;
    }

    const cellId = line.slice(c2 + 1, c3);
    let workerIdx = cellWorkerCache.get(cellId);
    if (workerIdx === undefined) {
      workerIdx = hashCellId(cellId) % workerCount;
      cellWorkerCache.set(cellId, workerIdx);
    }

    const batch = batches[workerIdx];
    batch.push(line);
    if (batch.length >= cfg.BATCH_SIZE) {
      workerPool[workerIdx].postMessage({
        type: 'batch',
        lines: batch,
        latestTsSeenMs,
      });
      batches[workerIdx] = [];
    }
  }

  // Flush remaining partial batches and signal end-of-stream
  for (let i = 0; i < workerCount; i += 1) {
    if (batches[i].length > 0) {
      workerPool[i].postMessage({
        type: 'batch',
        lines: batches[i],
        latestTsSeenMs,
      });
      batches[i] = [];
    }
    workerPool[i].postMessage({ type: 'end' });
  }

  const workerPayloads = await Promise.all(workerPromises);
  await Promise.all(workerPool.map((w) => w.terminate()));

  const merged = reduceWorkerResults(workerPayloads, cellsMeta);
  const elapsedMs = performance.now() - startMs;
  const rowsPerSec = elapsedMs > 0 ? (rawRowsRead / elapsedMs) * 1000 : 0;

  return {
    workers: workerCount,
    rawRowsRead,
    minSeq: Number.isFinite(minSeq) ? minSeq : null,
    maxSeq: Number.isFinite(maxSeq) ? maxSeq : null,
    latestTsSeenMs: Number.isFinite(latestTsSeenMs) ? latestTsSeenMs : null,
    ...merged,
    config: cfg,
    elapsedMs,
    rowsPerSec,
  };
}
