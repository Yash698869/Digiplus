import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { DEFAULT_WORKERS, KPI_CSV } from './pipeline/config.js';
import {
  getLatestCellSeries,
  getLatestCells,
  getLatestGrid,
  getLatestHourly,
  getLatestIncidents,
  getLatestMaintenance,
  getLatestQuality,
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

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    mongoState: mongoose.connection.readyState,
    running: isRunInProgress(),
  });
});

app.get(
  '/api/summary',
  asyncHandler(async (_req, res) => {
    const run = await getLatestRun();
    if (!run) {
      return res.status(404).json({ error: 'No pipeline run found in MongoDB.' });
    }
    res.json(run);
  }),
);

app.get(
  '/api/hourly',
  asyncHandler(async (_req, res) => {
    const rows = await getLatestHourly();
    res.json(rows);
  }),
);

app.get(
  '/api/incidents',
  asyncHandler(async (req, res) => {
    const { status = '', q = '' } = req.query;
    const rows = await getLatestIncidents({ status, q });
    res.json(rows);
  }),
);

app.get(
  '/api/maintenance',
  asyncHandler(async (_req, res) => {
    const windows = await getLatestMaintenance();
    if (!windows) {
      return res.status(404).json({ error: 'No maintenance windows found in MongoDB.' });
    }
    res.json(windows);
  }),
);

app.get(
  '/api/quality',
  asyncHandler(async (_req, res) => {
    const quality = await getLatestQuality();
    if (!quality) {
      return res.status(404).json({ error: 'No audit/quality results found in MongoDB.' });
    }
    res.json(quality);
  }),
);

app.get(
  '/api/cells',
  asyncHandler(async (_req, res) => {
    const rows = await getLatestCells();
    res.json(rows);
  }),
);

app.get(
  '/api/grid',
  asyncHandler(async (_req, res) => {
    const grid = await getLatestGrid();
    if (!grid) {
      return res.status(404).json({ error: 'No grid found in MongoDB.' });
    }
    const buf = Buffer.isBuffer(grid.data) ? grid.data : Buffer.from(grid.data.buffer);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Grid-Rows', String(grid.rows));
    res.setHeader('X-Grid-Cols', String(grid.cols));
    res.send(buf);
  }),
);

app.get(
  '/api/suspects',
  asyncHandler(async (_req, res) => {
    const rows = await getLatestSuspects();
    res.json(rows);
  }),
);

app.get(
  '/api/cell/:id/series',
  asyncHandler(async (req, res) => {
    const data = await getLatestCellSeries(req.params.id);
    if (!data) {
      return res.status(404).json({ error: `Cell ${req.params.id} not found in MongoDB.` });
    }
    res.json(data);
  }),
);

app.post(
  '/api/run',
  asyncHandler(async (req, res) => {
    if (isRunInProgress()) {
      return res.status(409).json({ error: 'Pipeline run already in progress' });
    }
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
  }),
);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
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

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.statusCode || 500).json({ error: err.message || 'Internal Server Error' });
});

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
    if (!fs.existsSync(KPI_CSV)) {
      console.warn(
        'No existing run in MongoDB and data/kpi_5min.csv is not present on disk; skipping automatic ingest.',
      );
    } else {
      console.log(
        `No existing run in MongoDB; running initial ingest with ${DEFAULT_WORKERS} workers...`,
      );
      const summary = await runAll({ workers: DEFAULT_WORKERS });
      console.log(
        `Initial ingest complete: A1=${summary.A1}, A2=${summary.A2.toFixed(2)}, A3=${summary.A3}, A4=${summary.A4.toFixed(2)}, A5=${summary.A5}`,
      );
    }
  } else {
    console.log(`Loaded existing run from ${existing.createdAt} (A1=${existing.A1})`);
  }

  const server = app.listen(PORT, () => {
    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
    console.log(`Server listening on port ${actualPort} (http://localhost:${actualPort})`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
