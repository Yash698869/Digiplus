import { useEffect, useMemo, useState } from 'react';
import { Line } from 'react-chartjs-2';
import { fetchCellSeries } from '../api.js';
import { GRID_STATUS_META, slotToLabel } from '../utils/time.js';

const COLOR_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.color]));
const LABEL_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.label]));

export default function CellDrawer({ cellId, onClose }) {
  const [series, setSeries] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!cellId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    fetchCellSeries(cellId)
      .then((data) => {
        if (!cancelled) setSeries(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Failed to load cell series');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cellId]);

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
          label: 'Traffic (MB / 5m)',
          data: series.volume.map((v) => Number((v / 1e6).toFixed(2))),
          borderColor: '#38bdf8',
          backgroundColor: 'rgba(56, 189, 248, 0.15)',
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
          label: 'PRB Util (%)',
          data: series.prb,
          borderColor: '#a855f7',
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
      plugins: { legend: { labels: { color: '#e6edf7', boxWidth: 12 } } },
      scales: {
        x: { ticks: { color: '#93a4bf', maxTicksLimit: 8 }, grid: { color: 'rgba(38, 50, 74, 0.4)' } },
        y: { ticks: { color: '#93a4bf' }, grid: { color: 'rgba(38, 50, 74, 0.4)' } },
      },
    }),
    [],
  );

  if (!cellId) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 className="panel-title" style={{ fontFamily: 'var(--font-mono)' }}>
              {cellId}
            </h2>
            {series?.cell && (
              <div className="kpi-sub">
                Site {series.cell.siteId} · {series.cell.cluster} · {series.cell.vendor} ·{' '}
                {series.cell.bandMhz} MHz · {series.cell.status}
              </div>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        {loading && <div className="skeleton" style={{ height: 420 }} />}
        {error && <div className="banner-error">{error}</div>}

        {!loading && series && (
          <>
            <div>
              <div className="kpi-label" style={{ marginBottom: 6 }}>
                576-Interval Status Strip
              </div>
              <div
                style={{
                  display: 'flex',
                  height: 16,
                  width: '100%',
                  borderRadius: 4,
                  overflow: 'hidden',
                  border: '1px solid var(--border)',
                }}
              >
                {series.status.map((code, s) => (
                  <div
                    key={s}
                    style={{
                      flex: 1,
                      background: COLOR_BY_CODE[code] || '#475569',
                    }}
                    title={`${slotToLabel(s, 'UTC')} · ${LABEL_BY_CODE[code] || code}`}
                  />
                ))}
              </div>
            </div>

            <div className="chart-box-sm">
              <Line data={volData} options={chartOptions} />
            </div>

            <div className="chart-box-sm">
              <Line data={prbData} options={chartOptions} />
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
