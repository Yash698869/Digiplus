import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import { fetchCellSeries } from '../api.js';
import { useData } from '../context/DataContext.jsx';
import { GRID_STATUS_META, formatInt, formatIso, slotToLabel } from '../utils/time.js';

const COLOR_BY_CODE = {
  0: '#DCE8E3',
  1: '#C0392B',
  2: '#9AA6AC',
  3: '#F3F5F4',
  4: '#5B4B9A',
  5: '#51606B',
};
const LABEL_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.label]));

export default function CellDetailPage() {
  const { id } = useParams();
  const { incidents, suspects } = useData();
  const [series, setSeries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchCellSeries(id)
      .then((data) => {
        if (!cancelled) setSeries(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || `Could not load cell ${id}.`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const cellIncidents = useMemo(
    () => (incidents || []).filter((inc) => inc.cells.includes(id)),
    [incidents, id],
  );

  const suspect = useMemo(
    () => (suspects || []).find((s) => s.cellId === id) || null,
    [suspects, id],
  );

  const labels = useMemo(() => {
    if (!series) return [];
    return Array.from({ length: series.count }, (_, s) => slotToLabel(s, 'UTC').slice(5, 16));
  }, [series]);

  const volData = useMemo(() => {
    if (!series) return null;
    return {
      labels,
      datasets: [
        {
          label: 'Volume (MB per 5 min)',
          data: series.volume.map((v) => Number((v / 1e6).toFixed(2))),
          borderColor: '#16232B',
          backgroundColor: 'rgba(22, 35, 43, 0.08)',
          borderWidth: 1.5,
          pointRadius: 0,
          fill: true,
        },
      ],
    };
  }, [series, labels]);

  const prbData = useMemo(() => {
    if (!series) return null;
    return {
      labels,
      datasets: [
        {
          label: 'PRB utilization (%)',
          data: series.prb,
          borderColor: '#51606B',
          borderWidth: 1.5,
          pointRadius: 0,
          spanGaps: false,
        },
      ],
    };
  }, [series, labels]);

  const chartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: '#5E6B73', maxTicksLimit: 8 }, grid: { display: false } },
        y: { ticks: { color: '#5E6B73' }, grid: { color: '#E4E8E9' } },
      },
    }),
    [],
  );

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="skeleton-box" style={{ height: 64 }} />
        <div className="skeleton-box" style={{ height: 240 }} />
        <div className="skeleton-box" style={{ height: 240 }} />
      </div>
    );
  }

  if (error || !series) {
    return (
      <div>
        <div className="page-header">
          <h1 className="page-title">Cell not found</h1>
          <p className="page-desc">{error || `Cell ${id} was not found in the latest run.`}</p>
        </div>
        <div className="panel">
          <Link to="/cells">Return to Cells</Link>
        </div>
      </div>
    );
  }

  const c = series.cell;

  return (
    <div>
      <div className="page-header">
        <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 4 }}>
          <Link to="/cells">Cells</Link> / <span className="tabular">{c.cellId}</span>
        </div>
        <h1 className="page-title tabular">{c.cellId}</h1>
        <p className="page-desc tabular">
          Site {c.siteId}, {c.cluster}, {c.vendor}, {c.bandMhz} MHz, status: {c.status}
          {c.decommissionedAt ? ` (decommissioned ${formatIso(c.decommissionedAt, 'UTC')})` : ''}
        </p>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="quality-strip" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
          <div className="quality-stat">
            <div className="answer-label">Clean readings</div>
            <div className="quality-stat-num">{formatInt(c.cleanReadingCount)}</div>
          </div>
          <div className="quality-stat">
            <div className="answer-label">Total traffic</div>
            <div className="quality-stat-num">{(c.totalBytes / 1e9).toFixed(2)} GB</div>
          </div>
          <div className="quality-stat">
            <div className="answer-label">Mean PRB</div>
            <div className="quality-stat-num">{c.prbMean !== null ? `${c.prbMean.toFixed(2)}%` : '—'}</div>
          </div>
          <div className="quality-stat">
            <div className="answer-label">Restarts / Duplicates</div>
            <div className="quality-stat-num">
              {c.restarts} / {c.duplicatesDropped}
            </div>
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-head">
          <h2 className="panel-title">576-interval status strip</h2>
        </div>
        <div
          style={{
            display: 'flex',
            height: 18,
            width: '100%',
            border: '1px solid var(--rule)',
            borderRadius: 2,
            overflow: 'hidden',
          }}
        >
          {series.status.map((code, s) => (
            <div
              key={s}
              style={{ flex: 1, background: COLOR_BY_CODE[code] || '#9AA6AC' }}
              title={`${slotToLabel(s, 'UTC')}: ${LABEL_BY_CODE[code] || code}`}
            />
          ))}
        </div>
      </div>

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Traffic volume (MB per 5 min)</h2>
          </div>
          <div className="chart-box">
            <Line data={volData} options={chartOptions} />
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">PRB utilization (%)</h2>
          </div>
          <div className="chart-box">
            <Line data={prbData} options={chartOptions} />
          </div>
        </section>
      </div>

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Incidents involving {c.cellId} ({cellIncidents.length})</h2>
          </div>
          {cellIncidents.length === 0 ? (
            <p style={{ margin: 0, color: 'var(--muted)' }}>No site outages involved this cell.</p>
          ) : (
            <ul className="answers-stack">
              {cellIncidents.map((inc) => (
                <li key={inc.id} className="answer-item">
                  <div>
                    <Link to={`/incidents/${encodeURIComponent(inc.id)}`} className="tabular" style={{ fontWeight: 600 }}>
                      {inc.id} ({inc.site})
                    </Link>
                    <div className="answer-rule tabular">
                      {formatIso(inc.start, 'UTC')} to {formatIso(inc.end, 'UTC')} ({inc.durationMin} min)
                    </div>
                  </div>
                  <span>{inc.planned ? `Planned (${inc.ticket})` : 'Unplanned'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Sleeping-cell status</h2>
            {suspect && <Link to="/sleeping">All suspects</Link>}
          </div>
          {suspect ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ color: 'var(--sleeping)', fontWeight: 600 }}>
                Flagged as sleeping suspect ({suspect.silentWindow.intervals} silent intervals)
              </div>
              <div className="tabular" style={{ fontSize: 13, color: 'var(--muted)' }}>
                Window: {suspect.silentWindow.start.slice(11, 16)}–{suspect.silentWindow.end.slice(11, 16)} UTC
              </div>
              <p style={{ margin: 0 }}>{suspect.explanation}</p>
            </div>
          ) : (
            <p style={{ margin: 0, color: 'var(--muted)' }}>Not flagged as a sleeping cell.</p>
          )}
        </section>
      </div>
    </div>
  );
}
