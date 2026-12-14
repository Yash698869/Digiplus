import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import { useData } from '../context/DataContext.jsx';
import HourlyChart from '../components/HourlyChart.jsx';
import HeatmapCanvas from '../components/HeatmapCanvas.jsx';
import { EPOCH_START_MS, INTERVAL_MS, TOTAL_SLOTS, formatInt, formatIso } from '../utils/time.js';

function MiniSparkline({ bytes }) {
  const data = useMemo(
    () => ({
      labels: bytes.map((_, i) => i),
      datasets: [
        {
          data: bytes.map((b) => Math.round(b / 1e6)),
          borderColor: '#5B4B9A',
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0.2,
        },
      ],
    }),
    [bytes],
  );
  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } },
    }),
    [],
  );
  return (
    <div style={{ width: 96, height: 28 }}>
      <Line data={data} options={options} />
    </div>
  );
}

export default function OverviewPage() {
  const { summary, hourly, incidents, cells, grid, suspects } = useData();

  const orderedCells = useMemo(
    () =>
      [...(cells || [])].sort(
        (a, b) =>
          String(a.cluster || '').localeCompare(String(b.cluster || '')) ||
          String(a.siteId || '').localeCompare(String(b.siteId || '')) ||
          String(a.cellId || '').localeCompare(String(b.cellId || '')),
      ),
    [cells],
  );

  const latestUnplanned = useMemo(
    () => (incidents || []).filter((i) => !i.planned).slice(-5).reverse(),
    [incidents],
  );

  const missingCount = useMemo(() => {
    if (!grid?.data) return 0;
    let cnt = 0;
    for (let i = 0; i < grid.data.length; i += 1) {
      if (grid.data[i] === 2) cnt += 1;
    }
    return cnt;
  }, [grid]);

  if (!summary) return null;

  const formattedA2 = Number(summary.A2).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const fiveAnswers = [
    {
      id: 'A1',
      label: 'Clean readings',
      rule: 'R1, highest ingest sequence kept',
      value: formatInt(summary.A1),
    },
    {
      id: 'A2',
      label: 'Total traffic',
      rule: 'R3, counter restarts handled',
      value: `${formattedA2} GB`,
    },
    {
      id: 'A3',
      label: 'Unplanned incidents',
      rule: 'R4–R6, outside maintenance windows',
      value: formatInt(summary.A3),
    },
    {
      id: 'A4',
      label: 'Mean PRB utilization',
      rule: 'R7, Charlie scaled by 100',
      value: `${Number(summary.A4).toFixed(2)}%`,
    },
    {
      id: 'A5',
      label: 'Sleeping cells',
      rule: 'Day 2 silent vs Day 1 active',
      value: formatInt(summary.A5),
    },
  ];

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Overview</h1>
        <p className="page-desc">
          Forty-eight hour network handover across 480 cells and 160 sites.
        </p>
      </div>

      <div className="status-banner">
        <span className="tabular">
          <strong>{summary.A3}</strong> unplanned outages overnight.{' '}
          <strong>{summary.A5}</strong> cells are available but silent.
        </span>
        <div className="status-banner-links">
          <Link to="/incidents">Review incidents</Link>
          <Link to="/sleeping">Inspect sleeping cells</Link>
        </div>
      </div>

      <div className="overview-top-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Hourly traffic and mean PRB</h2>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>UTC</span>
          </div>
          <HourlyChart hourly={hourly} tz="UTC" />
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Assessment answers</h2>
          </div>
          <ul className="answers-stack">
            {fiveAnswers.map((a) => (
              <li key={a.id} className="answer-item">
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {a.id} {a.label}
                  </div>
                  <div className="answer-rule">{a.rule}</div>
                </div>
                <div className="answer-val">{a.value}</div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Latest unplanned incidents</h2>
            <Link to="/incidents" style={{ fontSize: 13, fontWeight: 600 }}>
              View all
            </Link>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Start (UTC)</th>
                  <th>Duration</th>
                  <th>Position</th>
                  <th>Cells</th>
                </tr>
              </thead>
              <tbody>
                {latestUnplanned.map((inc) => {
                  const startSlot = Math.max(
                    0,
                    (Date.parse(inc.start) - EPOCH_START_MS) / INTERVAL_MS,
                  );
                  const endSlot = Math.min(
                    TOTAL_SLOTS,
                    (Date.parse(inc.end) - EPOCH_START_MS) / INTERVAL_MS,
                  );
                  const leftPct = (startSlot / TOTAL_SLOTS) * 100;
                  const widthPct = Math.max(2, ((endSlot - startSlot) / TOTAL_SLOTS) * 100);

                  return (
                    <tr key={inc.id}>
                      <td>
                        <Link to={`/incidents/${encodeURIComponent(inc.id)}`}>{inc.site}</Link>
                      </td>
                      <td>{formatIso(inc.start, 'UTC').slice(5, 16)}</td>
                      <td>{inc.durationMin} min</td>
                      <td>
                        <div className="strip-48h">
                          <div className="strip-48h-day2" />
                          <div
                            className="strip-48h-mark unplanned"
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          />
                        </div>
                      </td>
                      <td>{inc.cells.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Sleeping suspects</h2>
            <Link to="/sleeping" style={{ fontSize: 13, fontWeight: 600 }}>
              View evidence
            </Link>
          </div>
          <ul className="answers-stack">
            {(suspects || []).map((s) => (
              <li key={s.cellId} className="answer-item" style={{ alignItems: 'center' }}>
                <div>
                  <Link to={`/cells/${encodeURIComponent(s.cellId)}`} style={{ fontWeight: 600 }}>
                    {s.cellId}
                  </Link>
                  <div className="answer-rule tabular">
                    {s.silentWindow.start.slice(11, 16)}–{s.silentWindow.end.slice(11, 16)} UTC (
                    {s.silentWindow.intervals} slots)
                  </div>
                </div>
                <MiniSparkline bytes={s.hourlyActualBytes} />
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="overview-bot-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Network map preview</h2>
            <Link to="/map" style={{ fontSize: 13, fontWeight: 600 }}>
              Open full map
            </Link>
          </div>
          <Link to="/map" aria-label="Open full network map">
            <HeatmapCanvas
              orderedCells={orderedCells}
              grid={grid}
              style={{
                width: '100%',
                height: 150,
                display: 'block',
                border: '1px solid var(--rule)',
                borderRadius: '4px',
                imageRendering: 'pixelated',
              }}
            />
          </Link>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Data quality</h2>
            <Link to="/pipeline" style={{ fontSize: 13, fontWeight: 600 }}>
              Pipeline details
            </Link>
          </div>
          <div className="quality-strip">
            <div className="quality-stat">
              <div className="answer-label">Duplicates dropped</div>
              <div className="quality-stat-num">{formatInt(summary.duplicates)}</div>
            </div>
            <div className="quality-stat">
              <div className="answer-label">Counter restarts</div>
              <div className="quality-stat-num">{formatInt(summary.restarts)}</div>
            </div>
            <div className="quality-stat">
              <div className="answer-label">Missing intervals</div>
              <div className="quality-stat-num">{formatInt(missingCount)}</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
