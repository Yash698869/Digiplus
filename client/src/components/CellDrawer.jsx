import { useEffect, useMemo, useState } from 'react';
import { Line } from 'react-chartjs-2';
import { fetchCellSeries } from '../api.js';
import { GRID_STATUS_META, slotToLabel } from '../utils/time.js';

const COLOR_BY_CODE = {
  0: '#DCE8E3',
  1: '#C0392B',
  2: '#9AA6AC',
  3: '#F3F5F4',
  4: '#5B4B9A',
  5: '#51606B',
};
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
        if (!cancelled) setError(err.message || 'Could not load cell detail.');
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
          label: 'Traffic (MB per 5 min)',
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
        x: {
          ticks: {
            color: '#5E6B73',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 11 },
            maxTicksLimit: 6,
          },
          grid: { display: false },
          border: { color: '#D5DADC' },
        },
        y: {
          ticks: {
            color: '#5E6B73',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 11 },
          },
          grid: { color: '#E4E8E9' },
          border: { color: '#D5DADC' },
        },
      },
    }),
    [],
  );

  if (!cellId) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer-surface"
        aria-label={`Cell detail for ${cellId}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="section-header-row" style={{ marginBottom: 0 }}>
          <div>
            <h3 className="sub-heading tabular" style={{ margin: 0 }}>
              {cellId}
            </h3>
            {series?.cell && (
              <div style={{ fontSize: '0.875rem', color: 'var(--muted)' }} className="tabular">
                Site {series.cell.siteId}, {series.cell.cluster}, {series.cell.vendor},{' '}
                {series.cell.bandMhz} MHz ({series.cell.status})
              </div>
            )}
          </div>
          <button type="button" className="btn-subtle" onClick={onClose}>
            Close
          </button>
        </div>

        {loading && <div className="skeleton-block" style={{ height: 380 }} />}
        {error && <div className="error-bar">{error}</div>}

        {!loading && series && (
          <>
            <div>
              <div style={{ fontSize: '0.875rem', color: 'var(--muted)', marginBottom: 4 }}>
                Status across 576 five-minute intervals
              </div>
              <div
                style={{
                  display: 'flex',
                  height: 16,
                  width: '100%',
                  border: '1px solid var(--rule)',
                  borderRadius: '2px',
                  overflow: 'hidden',
                }}
              >
                {series.status.map((code, s) => (
                  <div
                    key={s}
                    style={{ flex: 1, background: COLOR_BY_CODE[code] || '#9AA6AC' }}
                    title={`${slotToLabel(s, 'UTC')} · ${LABEL_BY_CODE[code] || code}`}
                  />
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.875rem', color: 'var(--ink)', marginBottom: 4 }}>
                Traffic (MB per 5 min)
              </div>
              <div className="chart-box-sm">
                <Line data={volData} options={chartOptions} />
              </div>
            </div>

            <div>
              <div style={{ fontSize: '0.875rem', color: 'var(--planned)', marginBottom: 4 }}>
                PRB utilization (%)
              </div>
              <div className="chart-box-sm">
                <Line data={prbData} options={chartOptions} />
              </div>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
