import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import { useData } from '../context/DataContext.jsx';
import { formatInt } from '../utils/time.js';

const DECOYS = [
  {
    cellId: 'MH7524-2',
    windowUtc: '04:30 to 07:30 UTC',
    day1Run: 36,
    day2Run: 36,
    reason: 'Silent at the same hours on both days (0 MB expected on Day 1), so it is quiet by pattern and not asleep.',
  },
  {
    cellId: 'MH4627-3',
    windowUtc: '04:30 to 07:30 UTC',
    day1Run: 36,
    day2Run: 36,
    reason: 'Silent at the same hours on both days (0 MB expected on Day 1), so it is quiet by pattern and not asleep.',
  },
  {
    cellId: 'MH6705-1',
    windowUtc: '05:55 to 07:30 UTC',
    day1Run: 36,
    day2Run: 19,
    reason: 'Silent at the same hours on both days (0 MB expected on Day 1), so it is quiet by pattern and not asleep.',
  },
];

const silentShadePlugin = {
  id: 'sleepingWindowShade',
  beforeDatasetsDraw(chart, _args, pluginOptions) {
    const { startHour, endHour } = pluginOptions || {};
    if (startHour === undefined || endHour === undefined) return;
    const xScale = chart.scales.x;
    const yScale = chart.scales.y;
    if (!xScale || !yScale) return;

    const left = xScale.getPixelForValue(Math.floor(startHour));
    const right = xScale.getPixelForValue(Math.min(23, Math.ceil(endHour)));
    const { ctx } = chart;
    ctx.save();
    ctx.fillStyle = 'rgba(91, 75, 154, 0.14)';
    ctx.fillRect(left, yScale.top, Math.max(8, right - left), yScale.bottom - yScale.top);
    ctx.restore();
  },
};

function SuspectRow({ suspect }) {
  const startDt = new Date(suspect.silentWindow.start);
  const endDt = new Date(suspect.silentWindow.end);
  const startHour = startDt.getUTCHours() + startDt.getUTCMinutes() / 60;
  const endHour = endDt.getUTCHours() + endDt.getUTCMinutes() / 60;

  const data = useMemo(
    () => ({
      labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`),
      datasets: [
        {
          label: 'Day 1 (MB)',
          data: suspect.hourlyExpectedBytes.map((b) => Number((b / 1e6).toFixed(1))),
          borderColor: '#5E6B73',
          borderDash: [4, 3],
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0.2,
        },
        {
          label: 'Day 2 (MB)',
          data: suspect.hourlyActualBytes.map((b) => Number((b / 1e6).toFixed(1))),
          borderColor: '#5B4B9A',
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
        },
      ],
    }),
    [suspect],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        sleepingWindowShade: { startHour, endHour },
      },
      scales: {
        x: { ticks: { color: '#5E6B73', maxTicksLimit: 6 }, grid: { display: false } },
        y: { ticks: { color: '#5E6B73', maxTicksLimit: 4 }, grid: { color: '#E4E8E9' } },
      },
    }),
    [startHour, endHour],
  );

  const availPct = (suspect.availAllDay.day2Ratio * 100).toFixed(1);
  const startStr = suspect.silentWindow.start.slice(11, 16);
  const endStr = suspect.silentWindow.end.slice(11, 16);

  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.2fr) minmax(260px, 1fr)',
          gap: 24,
          alignItems: 'center',
        }}
      >
        <div>
          <div className="panel-head" style={{ marginBottom: 6 }}>
            <div>
              <Link
                to={`/cells/${encodeURIComponent(suspect.cellId)}`}
                className="tabular"
                style={{ fontSize: 18, fontWeight: 600, color: 'var(--sleeping)' }}
              >
                {suspect.cellId}
              </Link>
              <div className="tabular" style={{ fontSize: 13, color: 'var(--muted)' }}>
                Site {suspect.site}, {suspect.cluster}, {suspect.vendor}, {suspect.bandMhz} MHz
              </div>
            </div>
            <Link to={`/cells/${encodeURIComponent(suspect.cellId)}`} style={{ fontSize: 13, fontWeight: 600 }}>
              Open cell detail
            </Link>
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
              <span style={{ color: 'var(--muted)' }}>Available all day (avail_sec = 300)</span>
              <span className="tabular" style={{ fontWeight: 600 }}>
                {suspect.availAllDay.day2Full300}/{suspect.availAllDay.day2Present} ({availPct}%)
              </span>
            </div>
            <div style={{ height: 6, background: 'var(--paper)', border: '1px solid var(--rule)', borderRadius: 2 }}>
              <div style={{ width: `${availPct}%`, height: '100%', background: '#2E7D5B' }} />
            </div>
          </div>

          <div
            className="tabular"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gap: 12,
              fontSize: 13,
              marginBottom: 10,
            }}
          >
            <div>
              <div style={{ color: 'var(--muted)' }}>Silent run</div>
              <div style={{ fontWeight: 600 }}>
                {suspect.silentWindow.intervals} slots ({suspect.silentWindow.durationMin} min)
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--muted)' }}>Window (UTC)</div>
              <div style={{ fontWeight: 600 }}>
                {startStr} to {endStr}
              </div>
            </div>
            <div>
              <div style={{ color: 'var(--muted)' }}>Day 1 vs Day 2</div>
              <div style={{ fontWeight: 600 }}>
                {formatInt(Math.round(suspect.day1WindowBytes / 1e6))} MB to{' '}
                {(suspect.day2WindowBytes / 1e6).toFixed(1)} MB
              </div>
            </div>
          </div>

          <p style={{ margin: 0, maxWidth: '66ch' }}>
            Available all day, but carried no traffic from {startStr} to {endStr} UTC, a time when
            it carried {(suspect.day1WindowBytes / 1e9).toFixed(1)} GB yesterday with active RRC and
            call attempts.
          </p>
        </div>

        <div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 4 }}>
            Day 1 (dashed) vs Day 2 (purple) in MB per hour
          </div>
          <div className="chart-box-sm">
            <Line data={data} options={options} plugins={[silentShadePlugin]} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SleepingPage() {
  const { suspects } = useData();

  const sorted = useMemo(
    () => [...(suspects || [])].sort((a, b) => b.day2SilentRun - a.day2SilentRun),
    [suspects],
  );

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Sleeping cells</h1>
        <p className="page-desc">
          Cells reporting full availability on Day 2 while carrying zero traffic during busy hours that were active on Day 1.
        </p>
      </div>

      {sorted.map((s) => (
        <SuspectRow key={s.cellId} suspect={s} />
      ))}

      <div className="overview-mid-grid">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">Rejected decoys (3)</h2>
          </div>
          <ul className="answers-stack">
            {DECOYS.map((d) => (
              <li key={d.cellId} className="answer-item" style={{ display: 'block' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                  <Link to={`/cells/${encodeURIComponent(d.cellId)}`} className="tabular" style={{ fontWeight: 600 }}>
                    {d.cellId}
                  </Link>
                  <span className="tabular" style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {d.windowUtc} (Day 1 run {d.day1Run}, Day 2 run {d.day2Run})
                  </span>
                </div>
                <div style={{ fontSize: 13, color: 'var(--muted)' }}>{d.reason}</div>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">How detection works</h2>
          </div>
          <p style={{ margin: 0, maxWidth: '64ch', lineHeight: 1.6 }}>
            1. Keep active cells outside all outages with avail_sec = 300 on at least 98% of Day-2 intervals.
            <br />
            2. Restrict to network busy hours where network median traffic exceeds 50% of peak.
            <br />
            3. Flag runs of 12+ silent intervals (&lt;5% Day-1 baseline, RRC &le; 1, attempts &le; 1) only when Day 1 was active in those same hours.
          </p>
        </section>
      </div>
    </div>
  );
}
