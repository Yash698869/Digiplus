import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import { fetchCellSeries } from '../api.js';
import { useData } from '../context/DataContext.jsx';
import { EPOCH_START_MS, GRID_STATUS_META, INTERVAL_MS, TOTAL_SLOTS, formatIso, slotToLabel } from '../utils/time.js';

const COLOR_BY_CODE = {
  0: '#DCE8E3',
  1: '#C0392B',
  2: '#9AA6AC',
  3: '#F3F5F4',
  4: '#5B4B9A',
  5: '#51606B',
};
const LABEL_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.label]));

const LINE_COLORS = ['#16232B', '#C0392B', '#1D6E62'];

export default function IncidentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { incidents, cells, grid, maintenance } = useData();
  const [tz, setTz] = useState('UTC');
  const [seriesMap, setSeriesMap] = useState({});

  const idx = useMemo(() => (incidents || []).findIndex((i) => i.id === id), [incidents, id]);
  const incident = idx >= 0 ? incidents[idx] : null;
  const prevIncident = idx > 0 ? incidents[idx - 1] : null;
  const nextIncident = idx >= 0 && idx < incidents.length - 1 ? incidents[idx + 1] : null;

  const cellIndexById = useMemo(() => {
    const m = new Map();
    for (const c of cells || []) m.set(c.cellId, c);
    return m;
  }, [cells]);

  const otherSiteCells = useMemo(() => {
    if (!incident) return [];
    const affected = new Set(incident.cells);
    return (cells || []).filter((c) => c.siteId === incident.site && !affected.has(c.cellId));
  }, [incident, cells]);

  const maintenanceInfo = useMemo(() => {
    if (!incident) return null;
    const siteWins = (maintenance || []).filter((w) => w.site_id === incident.site);
    const incStart = Date.parse(incident.start);
    const incEnd = Date.parse(incident.end);

    if (incident.planned) {
      const match = siteWins.find((w) => w.ticket === incident.ticket) || null;
      return { planned: true, window: match };
    }

    for (const w of siteWins) {
      if (w.startMs <= incStart && incStart < w.endMs && incEnd > w.endMs) {
        return {
          planned: false,
          reason: `Starts inside window ${w.ticket} (${w.activity}) but runs past its end.`,
          window: w,
        };
      }
      if (incStart < w.startMs && incEnd > w.startMs) {
        return {
          planned: false,
          reason: `Starts before approved window ${w.ticket} (${w.activity}) begins.`,
          window: w,
        };
      }
    }
    return {
      planned: false,
      reason: 'No approved window covers this site at this time.',
      window: null,
    };
  }, [incident, maintenance]);

  useEffect(() => {
    if (!incident) return;
    let cancelled = false;
    Promise.all(
      incident.cells.map((cid) =>
        fetchCellSeries(cid).then((data) => [cid, data]),
      ),
    )
      .then((pairs) => {
        if (!cancelled) setSeriesMap(Object.fromEntries(pairs));
      })
      .catch(() => {
        if (!cancelled) setSeriesMap({});
      });
    return () => {
      cancelled = true;
    };
  }, [incident]);

  const trafficChart = useMemo(() => {
    if (!incident) return null;
    const startSlot = Math.floor((Date.parse(incident.start) - EPOCH_START_MS) / INTERVAL_MS);
    const endSlot = Math.ceil((Date.parse(incident.end) - EPOCH_START_MS) / INTERVAL_MS);
    const winStart = Math.max(0, startSlot - 24);
    const winEnd = Math.min(TOTAL_SLOTS, endSlot + 24);

    const labels = [];
    for (let s = winStart; s < winEnd; s += 1) {
      labels.push(slotToLabel(s, tz).slice(5, 16));
    }

    const datasets = incident.cells
      .map((cid, i) => {
        const ser = seriesMap[cid];
        if (!ser) return null;
        return {
          label: `${cid} (MB)`,
          data: ser.volume.slice(winStart, winEnd).map((v) => Number((v / 1e6).toFixed(2))),
          borderColor: LINE_COLORS[i % LINE_COLORS.length],
          borderWidth: 1.8,
          pointRadius: 0,
          tension: 0.15,
        };
      })
      .filter(Boolean);

    return { labels, datasets };
  }, [incident, seriesMap, tz]);

  if (!incident) {
    return (
      <div>
        <div className="page-header">
          <h1 className="page-title">Incident not found</h1>
          <p className="page-desc">No incident with ID {id} exists in the latest run.</p>
        </div>
        <div className="panel">
          <Link to="/incidents">Return to Incidents</Link>
        </div>
      </div>
    );
  }

  const incStartSlot = Math.floor((Date.parse(incident.start) - EPOCH_START_MS) / INTERVAL_MS);
  const incEndSlot = Math.ceil((Date.parse(incident.end) - EPOCH_START_MS) / INTERVAL_MS);
  const padStart = Math.max(0, incStartSlot - 3);
  const padEnd = Math.min(TOTAL_SLOTS, incEndSlot + 3);

  return (
    <div>
      <div className="page-header">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 4 }}>
              <Link to="/incidents">Incidents</Link> / <span className="tabular">{incident.id}</span>
            </div>
            <h1 className="page-title tabular" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span>Site {incident.site}</span>
              {incident.planned ? (
                <span className="outcome-mark" style={{ fontSize: 14, fontWeight: 400, color: 'var(--planned)' }}>
                  <span className="swatch swatch-planned" aria-hidden="true" />
                  Planned
                </span>
              ) : (
                <span className="outcome-mark" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fault)' }}>
                  <span className="swatch swatch-fault" aria-hidden="true" />
                  Unplanned
                </span>
              )}
            </h1>
            <p className="page-desc tabular">
              {formatIso(incident.start, tz)} to {formatIso(incident.end, tz)} ({incident.durationMin} min)
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <div className="seg-ctrl" role="group" aria-label="Timezone toggle">
              <button type="button" className={tz === 'UTC' ? 'active' : ''} onClick={() => setTz('UTC')}>
                UTC
              </button>
              <button type="button" className={tz === 'IST' ? 'active' : ''} onClick={() => setTz('IST')}>
                IST
              </button>
            </div>
            <button
              type="button"
              className="ctrl-btn"
              disabled={!prevIncident}
              onClick={() => navigate(`/incidents/${encodeURIComponent(prevIncident.id)}`)}
            >
              Previous incident
            </button>
            <button
              type="button"
              className="ctrl-btn"
              disabled={!nextIncident}
              onClick={() => navigate(`/incidents/${encodeURIComponent(nextIncident.id)}`)}
            >
              Next incident
            </button>
          </div>
        </div>
      </div>

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Affected cells down timeline ({incident.cells.length})</h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {incident.cells.map((cid) => {
              const cell = cellIndexById.get(cid);
              const blocks = [];
              if (grid?.data && cell) {
                const base = cell.index * grid.cols;
                for (let s = padStart; s < padEnd; s += 1) {
                  const code = grid.data[base + s];
                  blocks.push(
                    <span
                      key={s}
                      style={{
                        width: 12,
                        height: 14,
                        borderRadius: 2,
                        background: COLOR_BY_CODE[code] || '#9AA6AC',
                        border: '1px solid var(--rule)',
                        opacity: s >= incStartSlot && s < incEndSlot ? 1 : 0.45,
                      }}
                      title={`${cid} ${slotToLabel(s, tz)}: ${LABEL_BY_CODE[code] || code}`}
                    />,
                  );
                }
              }
              return (
                <div key={cid} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                  <Link to={`/cells/${encodeURIComponent(cid)}`} className="tabular" style={{ minWidth: 92, fontWeight: 600 }}>
                    {cid}
                  </Link>
                  <div style={{ display: 'inline-flex', gap: 2 }}>{blocks}</div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Maintenance and classification</h2>
          </div>
          {maintenanceInfo?.planned && maintenanceInfo.window ? (
            <div className="tabular" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div>
                <strong>{maintenanceInfo.window.ticket}</strong> — {maintenanceInfo.window.activity}
              </div>
              <div style={{ color: 'var(--muted)' }}>
                UTC window: {formatIso(maintenanceInfo.window.startUtc, 'UTC')} to{' '}
                {formatIso(maintenanceInfo.window.endUtc, 'UTC')}
              </div>
              <div style={{ color: 'var(--muted)' }}>
                IST window: {maintenanceInfo.window.start_ist} to {maintenanceInfo.window.end_ist} IST
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div>{maintenanceInfo?.reason}</div>
              {maintenanceInfo?.window && (
                <div className="tabular" style={{ color: 'var(--muted)', fontSize: 13 }}>
                  Nearest site window: {maintenanceInfo.window.ticket} ({maintenanceInfo.window.start_ist} to{' '}
                  {maintenanceInfo.window.end_ist} IST)
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Traffic of affected cells (±2 hours)</h2>
          </div>
          {trafficChart && trafficChart.datasets.length > 0 ? (
            <div className="chart-box">
              <Line
                data={trafficChart}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  animation: false,
                  plugins: { legend: { labels: { color: '#16232B', boxWidth: 12 } } },
                  scales: {
                    x: { ticks: { color: '#5E6B73', maxTicksLimit: 8 }, grid: { display: false } },
                    y: { ticks: { color: '#5E6B73' }, grid: { color: '#E4E8E9' } },
                  },
                }}
              />
            </div>
          ) : (
            <div className="skeleton-box" style={{ height: 220 }} />
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Other cells on site {incident.site}</h2>
          </div>
          {otherSiteCells.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--muted)' }}>All cells on this site were affected.</p>
          ) : (
            <ul className="answers-stack">
              {otherSiteCells.map((c) => (
                <li key={c.cellId} className="answer-item">
                  <div>
                    <Link to={`/cells/${encodeURIComponent(c.cellId)}`} className="tabular" style={{ fontWeight: 600 }}>
                      {c.cellId}
                    </Link>
                    <div className="answer-rule tabular">
                      {c.vendor}, {c.bandMhz} MHz, {c.status}
                    </div>
                  </div>
                  <div className="tabular" style={{ fontSize: 13, color: 'var(--muted)' }}>
                    {(c.totalBytes / 1e9).toFixed(2)} GB
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
