DGP1.eyJ2IjoxLCJyIjoiMjMyMDE4IiwibiI6Illhc2ggQ2hvdXJhc2lhIiwicyI6MTc5NzIyNzM3NTA4NCwiYSI6eyJhMSI6IjI3MzgxMyIsImEyIjoiNjA2NjYuMDYiLCJhMyI6IjI2IiwiYTQiOiI0Mi4wNCIsImE1IjoiTUgxNjI4LTMsIE1IOTk2OS0yLCBNSDc0MzQtMiwgTUg2NDU4LTEsIE1INDg4OC0zLCBNSDgwNjQtMSIsImE2IjoiNjA2NjkuNDMiLCJhNyI6IjIyIn0sInQiOnsiYTEiOlszMjM1NTIwLDMyMzU1MjBdLCJhMiI6WzMyNTE2OTEsMzI1MTY5MV0sImEzIjpbNTAyNjUyNiw1MDI2ODI0XSwiYTQiOls1MDQwOTM1LDUwNDA5MzVdLCJhNSI6WzUzNzY5NTIsNTM3Njk1Ml0sImE2IjpbODUzNTA4OCw4NTM1MDg4XSwiYTciOls4NTQyOTQ3LDg1NDMwODddfSwiY3IiOjUzNTE1ODIsImciOjg1NzAwMTJ9.517tam

# Cellwatch — Telecom RAN KPI Pipeline & Console

A streaming multi-worker pipeline and multi-page operations console in the MERN stack (MongoDB, Express, React, Node 20+) for auditing 5-minute cellular RAN counters. It deduplicates late-arriving telemetry, computes traffic volumes across counter resets, classifies site outages against maintenance tickets, and isolates sleeping cells that report full availability while carrying zero traffic.

---

## 1. Prerequisites & Run Steps

- **Node.js** `>= 20`
- **Docker** (daemon running, for local `mongo:7`; or set `MONGO_URI` in `.env` to any reachable MongoDB instance)
- **Python 3 + pandas** (only required to run the independent `tools/oracle.py` verification)

From a fresh clone:

```bash
cp .env.example .env
docker compose up -d mongo
# Place cells.csv, kpi_5min.csv, and maintenance.csv into data/ (gitignored)
npm run setup
npm start
```

Open `http://localhost:8080`.

- **First start behavior**: If MongoDB contains no prior run, the server automatically runs `runAll({ workers: 4 })` on startup—streaming `kpi_5min.csv`, running incident and sleeping-cell detection, and bulk-writing results—before listening on port `8080` (completes in ~`2` seconds against local Docker `mongo:7`, or ~`5` seconds against remote Atlas; the in-memory pipeline + detection itself takes ~`84–150 ms`).

Additional scripts:
- `npm run audit` — stream-audits `data/kpi_5min.csv` and writes `server/output/audit.json`
- `npm run detect` — runs pipeline + incident + sleeping-cell detection and writes `sleeping.json`
- `npm run bench` — benchmarks `1` worker vs `4` workers (`3` runs each, median `rows/sec`)
- `npm run answers` — runs pipeline + detectors without UI/Mongo and prints `A1`–`A5` as JSON
- `npm run diff-baseline` — compares current answers against `answers.baseline.json`
- `python3 tools/oracle.py` — independent pandas oracle computing `A1`–`A5` and restarts
- `node scripts/compare.js` — runs Node pipeline + detectors against `tools/oracle.py` and prints a `MATCH`/`MISMATCH` table

---

## 2. Architecture

```text
data/kpi_5min.csv (279,284 rows)
  │  fs.createReadStream + readline (no full-file load, manual indexOf split)
  ▼
Main Thread (server/src/pipeline/index.js)
  │  batches ~5,000 rows routed by hash(cell_id) % W
  ├──► Worker 0..W-1 (server/src/pipeline/worker.js)
  │      • R1 dedup by highest ingest_seq per (cell_id, ts)
  │      • 125-min watermark flush in ts order (latest_ts >= t + 125m)
  │      • Per-cell Float64Array(576) volume, Float32Array(576) PRB/RRC/attempts, Uint8Array(576) status
  ▼
Reducer (server/src/pipeline/reducer.js)
  │
  ├──► Incidents (server/src/detect/incidents.js)
  └──► Sleeping Cells (server/src/detect/sleeping.js)
         │
         ▼  insertMany (RESULTS ONLY — no raw rows stored in Mongo)
MongoDB (runs, hourly, incidents, suspects, cells, cell_series, grids)
         │
         ▼
Express API (/api/summary, /api/hourly, /api/incidents, /api/cells, /api/grid, /api/suspects, /api/cell/:id/series, /api/quality, /api/maintenance, /api/run)
         │
         ▼
React Console (Cellwatch — react-router-dom, Chart.js, 480x576 <canvas> heatmap)
```

---

## 3. Data Dictionary Error (Data Wins)

The task data dictionary states that vendor **BRAVO** sends `prb_util` as a `0–1` ratio. The actual data proves **CHARLIE** is the vendor sending `0–1` ratios, while **ALPHA** and **BRAVO** send `0–100` percentages:

| Vendor | Rows | Valid | Empty | Min | Max | Mean | Observed Scale |
|---|---:|---:|---:|---:|---:|---:|---|
| `ALPHA` | 120,598 | 120,029 | 569 | 0 | 99.5 | 41.9073 | percent (`0–100`) |
| `BRAVO` | 103,149 | 102,639 | 510 | 0 | 99.5 | 42.2381 | percent (`0–100`) |
| `CHARLIE` | 55,537 | 55,267 | 270 | 0 | 0.995 | 0.4195 | ratio (`0–1`) |

Normalization is strictly by **vendor** (`CHARLIE * 100`), never by value: `ALPHA` has `21` rows and `BRAVO` has `12` rows where `prb_util === 1` (meaning `1%` utilization), and `0` rows in `(0, 1)`. Neither vendor mixes units.

---

## 4. Results & Oracle Comparison

Verified via `node scripts/compare.js` against the independent `tools/oracle.py` pandas implementation (which computes `A5` using a distinct cluster peer-relative ratio method):

| Metric | Node Pipeline | Pandas Oracle | Status |
|---|---:|---:|---|
| `A1` Clean readings | `273,813` | `273,813` | **MATCH** |
| `A2` Total traffic (`GB`) | `60,666.06` (`60,666,055,865,561` B) | `60,666.06` | **MATCH** |
| `A3` Unplanned site incidents | `26` (`31` total, `5` planned) | `26` | **MATCH** |
| `A4` Mean PRB (`%`) | `42.04` (`42.038758280`) | `42.04` | **MATCH** |
| `A5` Sleeping cells | `6` (`MH1628-3, MH4888-3, MH6458-1, MH7434-2, MH8064-1, MH9969-2`) | exact 6-cell set | **MATCH** |
| Counter restarts | `88` | `88` | **MATCH** |

Additional audit findings (`npm run audit`):
- **Duplicates**: `5,471` duplicate `(cell_id, ts)` pairs (`2,196` with differing counter values, `3,275` identical).
- **Counter restarts**: `88` true restarts across `88` cells post-dedup (vs `2,281` raw decreases across `476` cells before deduplication).
- **Max lateness**: `1h 55m` (`32,452` late rows, `0` exceeding `2h`; watermark set to `125` min).
- **Partial availability**: `860` rows have `0 < avail_sec < 300` (`455` at `0`, `277,969` at `300`) and are **not** treated as down.

---

## 5. Rules, Sensitivity & Assumptions

- **Incidents (`R4`–`R6`)**:
  - A down interval is `avail_sec == 0` only; missing intervals are not down and break consecutive streaks.
  - Per-cell outage requires `>= 2` consecutive down intervals, forming half-open span `[firstDownTs, lastDownTs + 5m)`.
  - Overlapping cell spans on the same site merge (`MERGE_TOUCHING = false`).
  - **Planned rule**: `maintenance.csv` windows (`UTC+05:30`) convert to UTC; an incident is planned only if `[start, end)` lies completely inside one window of the same site (`windowStart <= incStart && incEnd <= windowEnd`). `6` of `11` maintenance windows matched no incident.
  - **Boundary sensitivity**: `A3 = 26` (`31` total, `5` planned) across all four combinations of `MERGE_TOUCHING` (`false`/`true`) × end rule (`lastDownTs + 5m` vs `lastDownTs`).
- **Sleeping cells (`A5`)**:
  - Eligible cells: active (not decommissioned), not part of any outage incident, `<= 15` missing slots/day, and `avail_sec == 300` on `>= 98%` of Day-2 intervals.
  - Network busy hours: intervals where network-wide median volume `>= 50%` of peak (`305,614,619` B).
  - **Threshold & gap**: `>= 12` consecutive busy intervals on Day 2 with volume `< 5%` of Day-1 busy baseline, `rrc_conn <= 1`, and `call_attempts <= 1`, while Day 1 was active at those same hours. Clear separation between normal cells (`0` silent intervals), the `6` planted suspects (`32` to `57` silent intervals), and the `3` rejected decoys (`MH7524-2`, `MH4627-3`, `MH6705-1` with `19–36` intervals, rejected because they were `100%` silent at the exact same hours on Day 1).

---

## 6. Benchmark

Measured end-to-end via `npm run bench` (median of `3` runs, including worker startup and reduction):
- **Input file**: `data/kpi_5min.csv` (`18,658,867` bytes, `279,284` data rows)
- **Hardware**: Apple M5 (`10` CPU cores, `16 GB` RAM), macOS (`arm64`), Node `v26.3.1`
- **1 worker**: `1,853,041` rows/sec (median `150.7 ms`)
- **4 workers**: `3,343,809` rows/sec (median `83.5 ms`, `1.80x` speedup)

The speedup from `1` to `4` workers is modest because a single main thread performs file I/O, `readline` framing, timestamp parsing, and `postMessage` batch serialization before workers execute; by Amdahl's law, that serial front-end bounds multi-core scaling on an ~18.6 MB stream.

---

## 7. Scope Cuts & Trade-offs

- **No authentication**: Omitted login/RBAC because this is a single-tenant shift handover console.
- **No raw-row storage in MongoDB**: Only derived results (`runs`, `hourly`, `incidents`, `suspects`, `cells`, `cell_series`, `grids`) are persisted, keeping database writes under ~`3.5 MB` per run.
- **Heatmap instead of geo map**: `cells.csv` contains no latitude/longitude coordinates, so network state is visualized as a `480 × 576` cell-by-time `<canvas>` heatmap grouped by cluster and site.
- **Verification via oracle instead of unit test suite**: Prioritized an independent `pandas` cross-check (`scripts/compare.js`) covering all `A1`–`A5` answers and counter restarts over synthetic unit tests.

---

## 8. Change Request

- **What changed**:
  1. Applied an out-of-order late batch `data/kpi_late.csv` (`86` rows, `ingest_seq` `1069750..1069923`, `66` filling empty slots `5h 35m` to `27h 15m` behind `2026-12-08T23:55:00Z` and `20` replacing `23:55` slots with higher `ingest_seq`, `0` malformed, `0` unknown cells, `0` post-decommission rows).
  2. Tightened incident minimum consecutive down intervals from `2` (`10` min) to `3` (`15` min).

- **How it was applied without re-reading `kpi_5min.csv`**:
  - Base runs persist deduplicated per-cell readings (`slot`, `ingest_seq`, `dl_bytes_total`, raw `prb_util`, `rrc_conn`, `drop_calls`, `call_attempts`, `avail_sec`) to gitignored `server/output/state.json` (and `server/output/base_state.json`).
  - `npm run apply-late` streams only `data/kpi_late.csv`, applies R1 per `(cell_id, ts)` against stored winning `ingest_seq`, and marks only touched cells dirty (`26` of `480` cells).
  - For each dirty cell, its stored readings are re-evaluated in `ts` order so neighboring intervals update cleanly: filling an earlier slot shifts `prevDlBytes` for the next interval (an old first reading now receives a real delta, and a late counter reset splits traffic cleanly across neighbors), and replacing an existing slot updates that slot's delta and the following slot's delta. Global totals (`cleanReadingCount`, `totalBytes`, `prbSum`, `prbCount`, `restarts`, `duplicatesDropped`) are adjusted by `new - old` deltas before re-running incident (`INCIDENT_MIN_INTERVALS=3`) and sleeping-cell detection.

- **Four-column comparison (`A6 = 60669.43` GB, `A7 = 22` unplanned)**:

| Metric | Base (`min=2`) | Late only (`min=2`) | Rule=3 only | Both (`A6`/`A7`) |
|---|---:|---:|---:|---:|
| `A1` Clean readings | `273,813` | `273,879` | `273,813` | `273,879` |
| `A2` / `A6` Total traffic (`GB`) | `60,666.06` | `60,669.43` | `60,666.06` | `60,669.43` |
| `A3` / `A7` Unplanned incidents | `26` | `27` | `21` | `22` |
| `A3` Total site incidents | `31` | `32` | `26` | `27` |
| `A3` Planned site incidents | `5` | `5` | `5` | `5` |
| `A4` Mean PRB (`%`) | `42.04` | `42.03` | `42.04` | `42.03` |
| `A5` Sleeping cells | `6` | `6` | `6` | `6` |
| Counter restarts | `88` | `88` | `88` | `88` |

- **Incident & sleeping-cell impact**:
  - **Created by late rows**: `MH7653` (`2026-12-08T17:40:00Z` to `18:10:00Z`, `30` min, unplanned — missing intervals filled with `avail_sec=0` rows across `MH7653-1`, `MH7653-2`, `MH7653-3`). `0` removed/split/shortened/extended by late rows under `min=3`.
  - **Removed by `min=3` rule**: `5` short `10`-minute (`2`-interval) unplanned incidents (`MH3208`, `MH4003`, `MH7400`, `MH9787`, `MH9894`).
  - **Sleeping-cell set**: unchanged (`MH1628-3`, `MH4888-3`, `MH6458-1`, `MH7434-2`, `MH8064-1`, `MH9969-2`).

- **Oracle verification (`node scripts/compare.js --extra data/kpi_late.csv --incident-min-intervals=3`)**:

| Metric | Incremental Node | Pandas Oracle (`--extra`) | Status |
|---|---:|---:|---|
| `A1` Clean rows | `273,879` | `273,879` | **MATCH** |
| `A2` / `A6` Traffic (`GB`) | `60669.43` (`60669.427148`) | `60669.43` (`60669.427148`) | **MATCH** |
| `A3` / `A7` Unplanned | `22` (`tot=27, plan=5`) | `22` (`tot=27, plan=5`) | **MATCH** |
| `A4` Mean PRB (`%`) | `42.03` (`42.031046373`) | `42.03` (`42.031046373`) | **MATCH** |
| Restarts | `88` | `88` | **MATCH** |
| `A5` Sleeping set | `6` cells (`MH1628-3..MH9969-2`) | exact `6`-cell set | **MATCH** |

- **Files & parameters changed**:
  - Added `server/src/pipeline/state.js`, `server/src/pipeline/late.js`, `server/scripts/apply-late.js`, `server/output/change_request.json`; updated `.gitignore` (ignoring `state.json` / `base_state.json`), `server/src/pipeline/worker.js`, `server/src/pipeline/index.js`, `server/src/store.js`, `server/src/index.js`, `tools/oracle.py` (`--extra`), `scripts/compare.js` (`--extra` / `--apply-late`), and `client/src/pages/PipelinePage.jsx`.
  - Parameter updated on application: `INCIDENT_MIN_INTERVALS` (`2` → `3`) alongside late feed `data/kpi_late.csv`.
