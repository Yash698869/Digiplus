import { useEffect, useMemo, useRef, useState } from 'react';
import CellDrawer from './CellDrawer.jsx';
import { GRID_STATUS_META, TOTAL_SLOTS, slotToLabel } from '../utils/time.js';

const META_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m]));

export default function NetworkMapTab({ cells, grid }) {
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [drawerCellId, setDrawerCellId] = useState(null);

  const heatmapCanvasRef = useRef(null);
  const cursorCanvasRef = useRef(null);
  const sliderRef = useRef(null);
  const timeLabelRef = useRef(null);
  const tooltipRef = useRef(null);

  const slotRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(4);
  const rafRef = useRef(null);

  // Order rows by cluster, then siteId, then cellId
  const { orderedCells, clusterBands } = useMemo(() => {
    const sorted = [...(cells || [])].sort(
      (a, b) =>
        String(a.cluster || '').localeCompare(String(b.cluster || '')) ||
        String(a.siteId || '').localeCompare(String(b.siteId || '')) ||
        String(a.cellId || '').localeCompare(String(b.cellId || '')),
    );
    const bands = [];
    let currentCluster = null;
    sorted.forEach((cell, displayRow) => {
      if (cell.cluster !== currentCluster) {
        currentCluster = cell.cluster;
        bands.push({ cluster: currentCluster, startRow: displayRow });
      }
    });
    return { orderedCells: sorted, clusterBands: bands };
  }, [cells]);

  // Precompute legend counts from raw grid Uint8Array
  const legendCounts = useMemo(() => {
    const counts = new Array(GRID_STATUS_META.length).fill(0);
    if (grid?.data) {
      for (let i = 0; i < grid.data.length; i += 1) {
        const code = grid.data[i];
        if (code < counts.length) counts[code] += 1;
      }
    }
    return counts;
  }, [grid]);

  // Draw static heatmap once when orderedCells & grid change
  useEffect(() => {
    const canvas = heatmapCanvasRef.current;
    if (!canvas || !grid?.data || orderedCells.length === 0) return;

    const ctx = canvas.getContext('2d');
    const rows = orderedCells.length;
    const cols = grid.cols;
    const img = ctx.createImageData(cols, rows);
    const pixels = img.data;

    for (let displayRow = 0; displayRow < rows; displayRow += 1) {
      const srcRow = orderedCells[displayRow].index;
      const srcBase = srcRow * cols;
      const dstBase = displayRow * cols * 4;
      for (let col = 0; col < cols; col += 1) {
        const code = grid.data[srcBase + col];
        const rgb = META_BY_CODE[code]?.rgb || [71, 85, 105];
        const p = dstBase + col * 4;
        pixels[p] = rgb[0];
        pixels[p + 1] = rgb[1];
        pixels[p + 2] = rgb[2];
        pixels[p + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
  }, [orderedCells, grid]);

  function drawCursorAt(slot) {
    const canvas = cursorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Day 2 boundary (slot 288)
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(288.5, 0);
    ctx.lineTo(288.5, canvas.height);
    ctx.stroke();

    // Active cursor
    ctx.strokeStyle = '#ffffff';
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
      timeLabelRef.current.textContent = `${slotToLabel(slot, 'UTC')} (${slotToLabel(slot, 'IST')}) · slot ${slot}`;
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

    let lastTime = performance.now();
    let floatSlot = slotRef.current;

    function tick(now) {
      if (!playingRef.current) return;
      const dtSec = (now - lastTime) / 1000;
      lastTime = now;
      floatSlot = (floatSlot + dtSec * 8 * speedRef.current) % TOTAL_SLOTS;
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
    const col = Math.max(0, Math.min(TOTAL_SLOTS - 1, Math.floor(((e.clientX - rect.left) / rect.width) * TOTAL_SLOTS)));
    const row = Math.max(0, Math.min(orderedCells.length - 1, Math.floor(((e.clientY - rect.top) / rect.height) * orderedCells.length)));

    const cell = orderedCells[row];
    const code = grid.data[cell.index * grid.cols + col];
    const meta = META_BY_CODE[code];

    tip.style.display = 'block';
    tip.style.left = `${e.clientX + 14}px`;
    tip.style.top = `${e.clientY + 14}px`;
    tip.innerHTML =
      `<div><strong>${cell.cellId}</strong> (${cell.siteId} · ${cell.vendor})</div>` +
      `<div>${slotToLabel(col, 'UTC')}</div>` +
      `<div>${slotToLabel(col, 'IST')}</div>` +
      `<div style="color:${meta?.color || '#fff'}">Status: ${meta?.label || code}</div>`;
  }

  function handleCanvasLeave() {
    if (tooltipRef.current) tooltipRef.current.style.display = 'none';
  }

  function handleCanvasClick(e) {
    const canvas = cursorCanvasRef.current;
    if (!canvas || orderedCells.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const row = Math.max(0, Math.min(orderedCells.length - 1, Math.floor(((e.clientY - rect.top) / rect.height) * orderedCells.length)));
    setDrawerCellId(orderedCells[row].cellId);
  }

  // Snapshot grouped by site at selectedSlot
  const siteSnapshot = useMemo(() => {
    if (!grid?.data || orderedCells.length === 0) return [];
    const bySite = new Map();
    for (const cell of orderedCells) {
      const code = grid.data[cell.index * grid.cols + selectedSlot];
      let arr = bySite.get(cell.siteId);
      if (!arr) {
        arr = [];
        bySite.set(cell.siteId, arr);
      }
      arr.push({ cellId: cell.cellId, code });
    }
    return [...bySite.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [orderedCells, grid, selectedSlot]);

  return (
    <section className="panel">
      <div className="panel-header">
        <h2 className="panel-title">Network Map (480 Cells × 576 Intervals)</h2>
        <div
          ref={timeLabelRef}
          style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', color: 'var(--text-muted)' }}
        >
          {slotToLabel(0, 'UTC')} ({slotToLabel(0, 'IST')}) · slot 0
        </div>
      </div>

      <div className="map-layout">
        <div>
          <div className="canvas-frame">
            <div className="cluster-labels-col">
              {clusterBands.map((b) => (
                <div
                  key={b.cluster}
                  className="cluster-tag"
                  style={{ top: `${(b.startRow / Math.max(1, orderedCells.length)) * 100}%` }}
                >
                  {b.cluster}
                </div>
              ))}
            </div>

            <div className="canvas-stack">
              <canvas ref={heatmapCanvasRef} width={TOTAL_SLOTS} height={orderedCells.length || 480} />
              <canvas
                ref={cursorCanvasRef}
                width={TOTAL_SLOTS}
                height={orderedCells.length || 480}
                onMouseMove={handleCanvasMove}
                onMouseLeave={handleCanvasLeave}
                onClick={handleCanvasClick}
              />
            </div>
          </div>

          <div className="slider-bar">
            <button type="button" className="btn btn-sm" onClick={() => setIsPlaying((p) => !p)}>
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <input
              ref={sliderRef}
              type="range"
              min={0}
              max={TOTAL_SLOTS - 1}
              defaultValue={0}
              onInput={handleSliderInput}
            />
            <label className="control-label">
              Speed
              <select
                className="select-input"
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
              >
                <option value={1}>1x</option>
                <option value={4}>4x</option>
                <option value={12}>12x</option>
                <option value={30}>30x</option>
              </select>
            </label>
          </div>

          <div className="legend-row">
            {GRID_STATUS_META.map((m) => (
              <div key={m.code} className="legend-item">
                <span className="swatch" style={{ background: m.color }} />
                <span>
                  {m.label}: <strong>{legendCounts[m.code].toLocaleString()}</strong>
                </span>
              </div>
            ))}
          </div>
        </div>

        <aside className="snapshot-box">
          <div style={{ fontSize: '0.82rem', fontWeight: 600, marginBottom: 8 }}>
            Interval Snapshot · slot {selectedSlot} ({siteSnapshot.length} sites)
          </div>
          {siteSnapshot.map(([siteId, siteCells]) => (
            <div key={siteId} className="site-group">
              <div className="site-group-hdr">{siteId}</div>
              <div className="site-cells-row">
                {siteCells.map((sc) => {
                  const meta = META_BY_CODE[sc.code];
                  return (
                    <button
                      key={sc.cellId}
                      type="button"
                      className="cell-chip"
                      style={{
                        background: `${meta?.color || '#475569'}28`,
                        borderColor: `${meta?.color || '#475569'}88`,
                        color: '#e6edf7',
                      }}
                      onClick={() => setDrawerCellId(sc.cellId)}
                      title={`${sc.cellId}: ${meta?.label}`}
                    >
                      {sc.cellId}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>
      </div>

      <div ref={tooltipRef} className="tooltip-float" style={{ display: 'none' }} />
      <CellDrawer cellId={drawerCellId} onClose={() => setDrawerCellId(null)} />
    </section>
  );
}
