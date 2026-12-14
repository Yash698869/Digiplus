import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { DEFAULT_WORKERS } from './pipeline/config.js';
import { loadMaintenanceWindows } from './detect/incidents.js';
import {
  getLatestCellSeries,
  getLatestCells,
  getLatestGrid,
  getLatestHourly,
  getLatestIncidents,
  getLatestRun,
  getLatestSuspects,
  isRunInProgress,
  runAll,
} from './store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_ENV_PATH = path.resolve(__dirname, '../../.env');
dotenv.config({ path: ROOT_ENV_PATH });
dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 8080;
const MONGO_URI = process.env.MONGO_URI;

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    mongoState: mongoose.connection.readyState,
    running: isRunInProgress(),
  });
});

app.get('/api/summary', async (_req, res, next) => {
  try {
    const run = await getLatestRun();
    if (!run) return res.status(404).json({ error: 'No pipeline run found' });
    res.json(run);
  } catch (err) {
    next(err);
  }
});

app.get('/api/hourly', async (_req, res, next) => {
  try {
    const rows = await getLatestHourly();
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/incidents', async (req, res, next) => {
  try {
    const { status = '', q = '' } = req.query;
    const rows = await getLatestIncidents({ status, q });
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/maintenance', async (_req, res, next) => {
  try {
    const windows = await loadMaintenanceWindows();
    res.json(windows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/quality', async (_req, res, next) => {
  try {
    const auditPath = path.resolve(__dirname, '../output/audit.json');
    if (!fs.existsSync(auditPath)) {
      return res.status(404).json({ error: 'Audit output not found. Run npm run audit first.' });
    }
    const raw = await fs.promises.readFile(auditPath, 'utf8');
    res.json(JSON.parse(raw));
  } catch (err) {
    next(err);
  }
});

app.get('/api/cells', async (_req, res, next) => {
  try {
    const rows = await getLatestCells();
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/grid', async (_req, res, next) => {
  try {
    const grid = await getLatestGrid();
    if (!grid) return res.status(404).json({ error: 'No grid found' });
    const buf = Buffer.isBuffer(grid.data) ? grid.data : Buffer.from(grid.data.buffer);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Grid-Rows', String(grid.rows));
    res.setHeader('X-Grid-Cols', String(grid.cols));
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

app.get('/api/suspects', async (_req, res, next) => {
  try {
    const rows = await getLatestSuspects();
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/cell/:id/series', async (req, res, next) => {
  try {
    const data = await getLatestCellSeries(req.params.id);
    if (!data) return res.status(404).json({ error: `Cell ${req.params.id} not found` });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

app.post('/api/run', async (req, res, next) => {
  if (isRunInProgress()) {
    return res.status(409).json({ error: 'Pipeline run already in progress' });
  }
  try {
    // Re-read .env on re-run so env overrides edited on disk apply immediately
    if (fs.existsSync(ROOT_ENV_PATH)) {
      dotenv.config({ path: ROOT_ENV_PATH, override: true });
    }
    const rawWorkers = Number(req.body?.workers);
    const workers =
      Number.isInteger(rawWorkers) && rawWorkers >= 1 && rawWorkers <= 16
        ? rawWorkers
        : DEFAULT_WORKERS;
    const configOverrides =
      req.body?.config && typeof req.body.config === 'object' ? req.body.config : {};
    const applyLate = req.body?.applyLate;
    const summary = await runAll({ workers, config: configOverrides, applyLate });
    res.json(summary);
  } catch (err) {
    if (err.statusCode === 409) {
      return res.status(409).json({ error: err.message });
    }
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.statusCode || 500).json({ error: err.message || 'Internal Server Error' });
});

// Serve production Vite build when present
const clientDistDir = path.resolve(__dirname, '../../client/dist');
const clientIndexHtml = path.join(clientDistDir, 'index.html');
if (fs.existsSync(clientIndexHtml)) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(clientIndexHtml);
  });
}

async function start() {
  if (!MONGO_URI) {
    console.error(
      'ERROR: MONGO_URI is not set.\n' +
        'Copy .env.example to .env and start local MongoDB with:\n' +
        '  docker compose up -d mongo\n',
    );
    process.exit(1);
  }

  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB');

  const existing = await getLatestRun();
  if (!existing) {
    console.log(`No existing run in MongoDB; running initial ingest with ${DEFAULT_WORKERS} workers...`);
    const summary = await runAll({ workers: DEFAULT_WORKERS });
    console.log(
      `Initial ingest complete: A1=${summary.A1}, A2=${summary.A2.toFixed(2)}, A3=${summary.A3}, A4=${summary.A4.toFixed(2)}, A5=${summary.A5}`,
    );
  } else {
    console.log(`Loaded existing run from ${existing.createdAt} (A1=${existing.A1})`);
  }

  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
