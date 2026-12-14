import { useEffect, useMemo, useRef, useState } from 'react';
import CellDrawer from './CellDrawer.jsx';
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

export default function NetworkMapSection({ cells, grid }) {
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

  const legendCounts = useMemo(() => {
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    if (grid?.data) {
      for (let i = 0; i < grid.data.length; i += 1) {
        const code = grid.data[i];
        if (counts[code] !== undefined) counts[code] += 1;
      }
    }
    return counts;
  }, [grid]);

  // Draw crisp 2x heatmap with textures (hatched planned, dotted missing, outlined decommissioned)
  useEffect(() => {
    const canvas = heatmapCanvasRef.current;
    if (!canvas || !grid?.data || orderedCells.length === 0) return;

    const scale = 2;
    const rows = orderedCells.length;
    const cols = grid.cols;
    const w = cols * scale;
    const h = rows * scale;
    canvas.width = w;
    canvas.height = h;

    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(w, h);
    const pixels = img.data;

    for (let displayRow = 0; displayRow < rows; displayRow += 1) {
      const srcRow = orderedCells[displayRow].index;
      const srcBase = srcRow * cols;
      const prevSrcBase = displayRow > 0 ? orderedCells[displayRow - 1].index * cols : -1;
      const nextSrcBase = displayRow < rows - 1 ? orderedCells[displayRow + 1].index * cols : -1;

      for (let col = 0; col < cols; col += 1) {
        const code = grid.data[srcBase + col];

        for (let dy = 0; dy < scale; dy += 1) {
          const py = displayRow * scale + dy;
          for (let dx = 0; dx < scale; dx += 1) {
            const px = col * scale + dx;
            const p = (py * w + px) * 4;
            let r = 220;
            let g = 232;
            let b = 227;

            if (code === 0) {
              // Healthy
              r = 220;
              g = 232;
              b = 227;
            } else if (code === 1) {
              // Unplanned down
              r = 192;
              g = 57;
              b = 43;
            } else if (code === 4) {
              // Sleeping suspect
              r = 91;
              g = 75;
              b = 154;
            } else if (code === 5) {
              // Planned down: diagonal hatching in slate #51606B
              const stripe = (px + py) % 4 < 2;
              if (stripe) {
                r = 81;
                g = 96;
                b = 107;
              } else {
                r = 255;
                g = 255;
                b = 255;
              }
            } else if (code === 2) {
              // Missing: light grey dotted texture
              const dot = px % 3 === 0 && py % 3 === 0;
              if (dot) {
                r = 141;
                g = 154;
                b = 160;
              } else {
                r = 243;
                g = 245;
                b = 244;
              }
            } else if (code === 3) {
              // Decommissioned: empty with thin outline on region edges
              const leftDecomm = col > 0 && grid.data[srcBase + col - 1] === 3;
              const rightDecomm = col < cols - 1 && grid.data[srcBase + col + 1] === 3;
              const topDecomm = prevSrcBase >= 0 && grid.data[prevSrcBase + col] === 3;
              const botDecomm = nextSrcBase >= 0 && grid.data[nextSrcBase + col] === 3;
              const isEdge =
                (dx === 0 && !leftDecomm) ||
                (dx === scale - 1 && !rightDecomm) ||
                (dy === 0 && !topDecomm) ||
                (dy === scale - 1 && !botDecomm);
              if (isEdge) {
                r = 141;
                g = 154;
                b = 160;
              } else {
                r = 243;
                g = 245;
                b = 244;
              }
            }

            pixels[p] = r;
            pixels[p + 1] = g;
            pixels[p + 2] = b;
            pixels[p + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }, [orderedCells, grid]);

  function drawCursorAt(slot) {
    const canvas = cursorCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Day 2 hairline (slot 288)
    ctx.strokeStyle = 'rgba(22, 35, 43, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(288.5, 0);
    ctx.lineTo(288.5, canvas.height);
    ctx.stroke();

    // Active vertical cursor line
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
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const stepMultiplier = prefersReduced ? 0.5 : 1;

    let lastTime = performance.now();
    let floatSlot = slotRef.current;

    function tick(now) {
      if (!playingRef.current) return;
      const dtSec = (now - lastTime) / 1000;
      lastTime = now;
      floatSlot = (floatSlot + dtSec * 8 * speedRef.current * stepMultiplier) % TOTAL_SLOTS;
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
    tip.style.left = `${Math.min(window.innerWidth - 260, e.clientX + 14)}px`;
    tip.style.top = `${Math.min(window.innerHeight - 90, e.clientY + 14)}px`;
    tip.textContent = `${cell.cellId} · ${cell.siteId} · ${cell.vendor} | ${slotToLabel(col, 'UTC')} / ${slotToLabel(col, 'IST')} | ${meta?.label || code}`;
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
    setDrawerCellId(orderedCells[row].cellId);
  }

  return (
    <section className="handover-section" aria-labelledby="heading-map">
      <div className="section-header-row">
        <h2 id="heading-map" className="section-heading">
          2. The night in one picture
        </h2>
        <span ref={timeLabelRef} className="map-time-readout">
          {slotToLabel(0, 'UTC')} ({slotToLabel(0, 'IST')})
        </span>
      </div>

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
              <canvas ref={heatmapCanvasRef} />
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
        </div>
      </div>

      <div className="map-controls">
        <button type="button" className="btn-subtle" onClick={() => setIsPlaying((p) => !p)}>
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

        <label className="control-field">
          Speed
          <select
            className="select-plain tabular"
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

      <div ref={tooltipRef} className="tooltip-plain" style={{ display: 'none' }} />
      <CellDrawer cellId={drawerCellId} onClose={() => setDrawerCellId(null)} />
    </section>
  );
}
