import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext.jsx';
import HeatmapCanvas from '../components/HeatmapCanvas.jsx';
import { GRID_STATUS_META, TOTAL_SLOTS, formatInt, slotToLabel } from '../utils/time.js';

const META_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m]));

const SWATCH_CLASS = {
  0: 'swatch swatch-healthy',
  1: 'swatch swatch-fault',
  5: 'swatch swatch-planned',
  2: 'swatch swatch-missing',
  3: 'swatch swatch-decomm',
  4: 'swatch swatch-sleeping',
};

const HOUR_TICKS = [
  { slot: 0, label: '00:00', isStart: true },
  { slot: 72, label: '06:00' },
  { slot: 144, label: '12:00' },
  { slot: 216, label: '18:00' },
  { slot: 288, label: 'Day 2 begins', isDay2: true },
  { slot: 360, label: '06:00' },
  { slot: 432, label: '12:00' },
  { slot: 504, label: '18:00' },
];

export default function NetworkMapPage() {
  const { cells, grid } = useData();
  const navigate = useNavigate();

  const [clusterFilter, setClusterFilter] = useState('all');
  const [vendorFilter, setVendorFilter] = useState('all');
  const [onlyProblems, setOnlyProblems] = useState(false);

  const [selectedSlot, setSelectedSlot] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);

  const cursorCanvasRef = useRef(null);
  const sliderRef = useRef(null);
  const timeLabelRef = useRef(null);
  const tooltipRef = useRef(null);

  const slotRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(4);
  const rafRef = useRef(null);

  const clusters = useMemo(
    () => [...new Set((cells || []).map((c) => c.cluster).filter(Boolean))].sort(),
    [cells],
  );
  const vendors = useMemo(
    () => [...new Set((cells || []).map((c) => c.vendor).filter(Boolean))].sort(),
    [cells],
  );

  // Determine which cells had at least one problem slot (down=1, sleeping=4, planned_down=5)
  const problemCellIndices = useMemo(() => {
    const set = new Set();
    if (!grid?.data) return set;
    for (const c of cells || []) {
      const base = c.index * grid.cols;
      for (let s = 0; s < grid.cols; s += 1) {
        const code = grid.data[base + s];
        if (code === 1 || code === 4 || code === 5) {
          set.add(c.index);
          break;
        }
      }
    }
    return set;
  }, [cells, grid]);

  const { orderedCells, clusterBands } = useMemo(() => {
    const filtered = (cells || []).filter((c) => {
      if (clusterFilter !== 'all' && c.cluster !== clusterFilter) return false;
      if (vendorFilter !== 'all' && c.vendor !== vendorFilter) return false;
      if (onlyProblems && !problemCellIndices.has(c.index)) return false;
      return true;
    });

    const sorted = [...filtered].sort(
      (a, b) =>
        String(a.cluster || '').localeCompare(String(b.cluster || '')) ||
        String(a.siteId || '').localeCompare(String(b.siteId || '')) ||
        String(a.cellId || '').localeCompare(String(b.cellId || '')),
    );

    const bands = [];
    let cur = null;
    sorted.forEach((cell, displayRow) => {
      if (cell.cluster !== cur) {
        cur = cell.cluster;
        bands.push({ cluster: cur, startRow: displayRow });
      }
    });
    return { orderedCells: sorted, clusterBands: bands };
  }, [cells, clusterFilter, vendorFilter, onlyProblems, problemCellIndices]);

  const legendCounts = useMemo(() => {
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    if (!grid?.data) return counts;
    for (const c of orderedCells) {
      const base = c.index * grid.cols;
      for (let s = 0; s < grid.cols; s += 1) {
        const code = grid.data[base + s];
        if (counts[code] !== undefined) counts[code] += 1;
      }
    }
    return counts;
  }, [orderedCells, grid]);

  function drawCursorAt(slot) {
    const canvas = cursorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(22, 35, 43, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(288.5, 0);
    ctx.lineTo(288.5, canvas.height);
    ctx.stroke();

    ctx.strokeStyle = '#16232B';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(slot + 0.5, 0);
    ctx.lineTo(slot + 0.5, canvas.height);
    ctx.stroke();
  }

  function updateDomForSlot(slot) {
    slotRef.current = slot;
    if (sliderRef.current) sliderRef.current.value = String(slot);
    if (timeLabelRef.current) {
      timeLabelRef.current.textContent = `${slotToLabel(slot, 'UTC')} (${slotToLabel(slot, 'IST')})`;
    }
    drawCursorAt(slot);
  }

  useEffect(() => {
    updateDomForSlot(slotRef.current);
  }, [orderedCells.length]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    playingRef.current = isPlaying;
    if (!isPlaying) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      setSelectedSlot(Math.floor(slotRef.current));
      return;
    }

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stepMul = reduced ? 0.5 : 1;

    let lastTime = performance.now();
    let floatSlot = slotRef.current;

    function tick(now) {
      if (!playingRef.current) return;
      const dtSec = (now - lastTime) / 1000;
      lastTime = now;
      floatSlot = (floatSlot + dtSec * 8 * speedRef.current * stepMul) % TOTAL_SLOTS;
      const intSlot = Math.floor(floatSlot);
      if (intSlot !== slotRef.current) {
        updateDomForSlot(intSlot);
      }
      rafRef.current = requestAnimationFrame(tick);
    }

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  function handleSliderInput(e) {
    const slot = Number(e.target.value);
    if (isPlaying) setIsPlaying(false);
    updateDomForSlot(slot);
    setSelectedSlot(slot);
  }

  function handleCanvasMove(e) {
    const canvas = cursorCanvasRef.current;
    const tip = tooltipRef.current;
    if (!canvas || !tip || !grid?.data || orderedCells.length === 0) return;

    const rect = canvas.getBoundingClientRect();
    const col = Math.max(
      0,
      Math.min(TOTAL_SLOTS - 1, Math.floor(((e.clientX - rect.left) / rect.width) * TOTAL_SLOTS)),
    );
    const row = Math.max(
      0,
      Math.min(
        orderedCells.length - 1,
        Math.floor(((e.clientY - rect.top) / rect.height) * orderedCells.length),
      ),
    );

    const cell = orderedCells[row];
    const code = grid.data[cell.index * grid.cols + col];
    const meta = META_BY_CODE[code];

    tip.style.display = 'block';
    tip.style.left = `${Math.min(window.innerWidth - 280, e.clientX + 14)}px`;
    tip.style.top = `${Math.min(window.innerHeight - 60, e.clientY + 14)}px`;
    tip.textContent = `${cell.cellId} (${cell.siteId}, ${cell.vendor}) — ${slotToLabel(col, 'UTC')} / ${slotToLabel(col, 'IST')} — ${meta?.label || code}`;
  }

  function handleCanvasLeave() {
    if (tooltipRef.current) tooltipRef.current.style.display = 'none';
  }

  function handleCanvasClick(e) {
    const canvas = cursorCanvasRef.current;
    if (!canvas || orderedCells.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const row = Math.max(
      0,
      Math.min(
        orderedCells.length - 1,
        Math.floor(((e.clientY - rect.top) / rect.height) * orderedCells.length),
      ),
    );
    navigate(`/cells/${encodeURIComponent(orderedCells[row].cellId)}`);
  }

  const snapshotBySite = useMemo(() => {
    if (!grid?.data || orderedCells.length === 0) return [];
    const bySite = new Map();
    for (const c of orderedCells) {
      const code = grid.data[c.index * grid.cols + selectedSlot];
      let arr = bySite.get(c.siteId);
      if (!arr) {
        arr = [];
        bySite.set(c.siteId, arr);
      }
      arr.push({ cellId: c.cellId, code });
    }
    return [...bySite.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [orderedCells, grid, selectedSlot]);

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Network map</h1>
        <p className="page-desc">
          Status of {orderedCells.length} cells across 576 five-minute intervals, grouped by cluster and site. Click any cell to inspect it.
        </p>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          <select
            aria-label="Filter by cluster"
            className="ctrl-select tabular"
            value={clusterFilter}
            onChange={(e) => setClusterFilter(e.target.value)}
          >
            <option value="all">All clusters</option>
            {clusters.map((cl) => (
              <option key={cl} value={cl}>
                {cl}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by vendor"
            className="ctrl-select"
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
          >
            <option value="all">All vendors</option>
            {vendors.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={onlyProblems}
              onChange={(e) => setOnlyProblems(e.target.checked)}
            />
            Show only cells with faults or sleep windows
          </label>

          <span
            ref={timeLabelRef}
            className="tabular"
            style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--muted)' }}
          >
            {slotToLabel(0, 'UTC')} ({slotToLabel(0, 'IST')})
          </span>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="map-scroll-wrap">
          <div className="map-inner">
            <div className="map-top-row">
              <div className="cluster-axis-spacer" aria-hidden="true" />
              <div className="time-axis">
                {HOUR_TICKS.map((t) => (
                  <span
                    key={t.slot}
                    className={`time-tick ${t.isStart ? 'time-tick-start' : ''} ${
                      t.isDay2 ? 'time-tick-day2' : ''
                    }`}
                    style={t.isStart ? undefined : { left: `${(t.slot / TOTAL_SLOTS) * 100}%` }}
                  >
                    {t.label}
                  </span>
                ))}
              </div>
            </div>

            <div className="map-body-row">
              <div className="cluster-margin">
                {clusterBands.map((b) => (
                  <div
                    key={b.cluster}
                    className="cluster-label"
                    style={{ top: `${(b.startRow / Math.max(1, orderedCells.length)) * 100}%` }}
                  >
                    {b.cluster}
                  </div>
                ))}
              </div>

              <div className="canvas-stage">
                <HeatmapCanvas orderedCells={orderedCells} grid={grid} />
                <canvas
                  ref={cursorCanvasRef}
                  width={TOTAL_SLOTS}
                  height={Math.max(1, orderedCells.length)}
                  onMouseMove={handleCanvasMove}
                  onMouseLeave={handleCanvasLeave}
                  onClick={handleCanvasClick}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="map-controls">
          <button type="button" className="ctrl-btn" onClick={() => setIsPlaying((p) => !p)}>
            {isPlaying ? 'Pause' : 'Play'}
          </button>

          <input
            ref={sliderRef}
            type="range"
            className="map-slider"
            aria-label="Interval slider"
            min={0}
            max={TOTAL_SLOTS - 1}
            defaultValue={0}
            onInput={handleSliderInput}
          />

          <select
            aria-label="Playback speed"
            className="ctrl-select tabular"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            <option value={1}>1x</option>
            <option value={4}>4x</option>
            <option value={12}>12x</option>
            <option value={30}>30x</option>
          </select>
        </div>

        <div className="legend-inline">
          {GRID_STATUS_META.map((m) => (
            <span key={m.code} className="legend-entry">
              <span className={SWATCH_CLASS[m.code]} aria-hidden="true" />
              <span>
                {m.label} ({formatInt(legendCounts[m.code])})
              </span>
            </span>
          ))}
        </div>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">
            Interval snapshot at {slotToLabel(selectedSlot, 'UTC')} ({snapshotBySite.length} sites)
          </h2>
        </div>
        <div className="snapshot-grid">
          {snapshotBySite.map(([siteId, siteCells]) => (
            <div key={siteId} className="snapshot-site">
              <div className="snapshot-site-hdr tabular">{siteId}</div>
              <div className="snapshot-cells">
                {siteCells.map((sc) => (
                  <Link
                    key={sc.cellId}
                    to={`/cells/${encodeURIComponent(sc.cellId)}`}
                    className="cell-tag-link"
                    title={`${sc.cellId}: ${META_BY_CODE[sc.code]?.label}`}
                  >
                    <span className={SWATCH_CLASS[sc.code]} aria-hidden="true" />
                    <span>{sc.cellId}</span>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div ref={tooltipRef} className="tooltip-plain" style={{ display: 'none' }} />
    </div>
  );
}
