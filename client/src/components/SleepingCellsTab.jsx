import { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import { formatInt } from '../utils/time.js';

const DECOYS = [
  {
    cellId: 'MH7524-2',
    windowUtc: '04:30–07:30 UTC',
    day1Run: 36,
    day2Run: 36,
    reason: 'Zero traffic for 36 consecutive busy intervals at 04:30–07:30 UTC on BOTH Day 1 and Day 2.',
  },
  {
    cellId: 'MH4627-3',
    windowUtc: '04:30–07:30 UTC',
    day1Run: 36,
    day2Run: 36,
    reason: 'Zero traffic for 36 consecutive busy intervals at 04:30–07:30 UTC on BOTH Day 1 and Day 2.',
  },
  {
    cellId: 'MH6705-1',
    windowUtc: '05:55–07:30 UTC',
    day1Run: 36,
    day2Run: 19,
    reason: 'Silent during the exact same morning busy hours on Day 1 (19/19 overlap, 0 MB expected).',
  },
];

const silentShadePlugin = {
  id: 'silentWindowShade',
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
    ctx.fillStyle = 'rgba(168, 85, 247, 0.18)';
    ctx.fillRect(left, yScale.top, Math.max(8, right - left), yScale.bottom - yScale.top);
    ctx.restore();
  },
};

function SuspectCard({ suspect }) {
  const startDt = new Date(suspect.silentWindow.start);
  const endDt = new Date(suspect.silentWindow.end);
  const startHour = startDt.getUTCHours() + startDt.getUTCMinutes() / 60;
  const endHour = endDt.getUTCHours() + endDt.getUTCMinutes() / 60;

  const data = useMemo(
    () => ({
      labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`),
      datasets: [
        {
          label: 'Day 1 Expected (MB)',
          data: suspect.hourlyExpectedBytes.map((b) => Number((b / 1e6).toFixed(1))),
          borderColor: '#38bdf8',
          borderDash: [4, 3],
          borderWidth: 1.8,
          pointRadius: 1.5,
          tension: 0.25,
        },
        {
          label: 'Day 2 Actual (MB)',
          data: suspect.hourlyActualBytes.map((b) => Number((b / 1e6).toFixed(1))),
          borderColor: '#a855f7',
          backgroundColor: 'rgba(168, 85, 247, 0.14)',
          borderWidth: 2,
          pointRadius: 2,
          tension: 0.25,
        },
      ],
    }),
    [suspect],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#e6edf7', boxWidth: 12 } },
        silentWindowShade: { startHour, endHour },
      },
      scales: {
        x: { ticks: { color: '#93a4bf', maxTicksLimit: 8 }, grid: { color: 'rgba(38, 50, 74, 0.4)' } },
        y: { ticks: { color: '#93a4bf' }, grid: { color: 'rgba(38, 50, 74, 0.4)' } },
      },
    }),
    [startHour, endHour],
  );

  const availPct = (suspect.availAllDay.day2Ratio * 100).toFixed(1);

  return (
    <article className="suspect-card">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '1rem' }}>{suspect.cellId}</strong>
          <div className="kpi-sub">
            Site {suspect.site} · {suspect.cluster} · {suspect.vendor} · {suspect.bandMhz} MHz
          </div>
        </div>
        <span className="pill pill-purple">
          {suspect.silentWindow.intervals} slots ({suspect.silentWindow.durationMin} min)
        </span>
      </div>

      <div>
        <div className="kpi-sub" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span>Available all day (Day 2 avail_sec=300)</span>
          <strong style={{ color: 'var(--green)' }}>
            {suspect.availAllDay.day2Full300}/{suspect.availAllDay.day2Present} ({availPct}%)
          </strong>
        </div>
        <div className="avail-bar-track">
          <div className="avail-bar-fill" style={{ width: `${availPct}%` }} />
        </div>
      </div>

      <div className="chart-box-sm">
        <Line data={data} options={options} plugins={[silentShadePlugin]} />
      </div>

      <div className="evidence-grid">
        <div className="evidence-item">
          <div className="kpi-sub">Silent Window (UTC)</div>
          <div style={{ fontFamily: 'var(--font-mono)' }}>
            {suspect.silentWindow.start.slice(11, 16)}–{suspect.silentWindow.end.slice(11, 16)}
          </div>
        </div>
        <div className="evidence-item">
          <div className="kpi-sub">Day 1 vs Day 2 Window Vol</div>
          <div style={{ fontFamily: 'var(--font-mono)' }}>
            {formatInt(Math.round(suspect.day1WindowBytes / 1e6))} MB →{' '}
            {(suspect.day2WindowBytes / 1e6).toFixed(2)} MB
          </div>
        </div>
        <div className="evidence-item">
          <div className="kpi-sub">Day 1 Silent Overlap</div>
          <div style={{ fontFamily: 'var(--font-mono)' }}>
            {suspect.day1OverlapSilent}/{suspect.day1OverlapTotal} slots
          </div>
        </div>
        <div className="evidence-item">
          <div className="kpi-sub">RRC &amp; Call Attempts</div>
          <div style={{ fontFamily: 'var(--font-mono)' }}>Day 2 max = 0 (near zero)</div>
        </div>
      </div>

      <p style={{ margin: 0, fontSize: '0.81rem', color: 'var(--text-muted)' }}>
        {suspect.explanation}
      </p>
    </article>
  );
}

export default function SleepingCellsTab({ suspects }) {
  const sorted = useMemo(
    () => [...(suspects || [])].sort((a, b) => b.day2SilentRun - a.day2SilentRun),
    [suspects],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Flagged Sleeping Cells ({sorted.length})</h2>
        </div>
        <div className="suspect-grid">
          {sorted.map((s) => (
            <SuspectCard key={s.cellId} suspect={s} />
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Rejected Decoys (3)</h2>
        </div>
        <div className="decoy-grid">
          {DECOYS.map((d) => (
            <div key={d.cellId} className="evidence-item">
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                <strong style={{ fontFamily: 'var(--font-mono)' }}>{d.cellId}</strong>
                <span className="pill">{d.windowUtc}</span>
              </div>
              <div className="kpi-sub" style={{ marginBottom: 4 }}>
                Day-1 run: {d.day1Run} · Day-2 run: {d.day2Run}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{d.reason}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2 className="panel-title" style={{ marginBottom: 6 }}>
          How We Detect Sleeping Cells
        </h2>
        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
          Eligible cells must be active (not decommissioned), absent from all down-cell incidents, have minimal
          missing data, and report <code>avail_sec = 300</code> on at least 98% of Day-2 intervals. Network busy
          hours are computed from the network-wide median 5-minute volume (&ge; 50% of peak). A cell is flagged only
          if it has a sustained Day-2 busy-hour silent run (&ge; 12 consecutive intervals with &lt; 5% of its Day-1
          busy baseline, <code>rrc_conn &le; 1</code>, and <code>call_attempts &le; 1</code>) while NOT being silent
          at those same hours on Day 1.
        </p>
      </section>
    </div>
  );
}
