import { useMemo } from 'react';
import { Line } from 'react-chartjs-2';

const DECOYS = [
  {
    cellId: 'MH7524-2',
    windowUtc: '04:30 to 07:30 UTC',
    note: 'Silent at the same hours on both days (36 intervals each day), so it is quiet by pattern and not asleep.',
  },
  {
    cellId: 'MH4627-3',
    windowUtc: '04:30 to 07:30 UTC',
    note: 'Silent at the same hours on both days (36 intervals each day), so it is quiet by pattern and not asleep.',
  },
  {
    cellId: 'MH6705-1',
    windowUtc: '05:55 to 07:30 UTC',
    note: 'Silent at the same hours on both days (0 MB expected on Day 1), so it is quiet by pattern and not asleep.',
  },
];

const silentShadePlugin = {
  id: 'sleepingShade',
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

function SuspectEntry({ suspect }) {
  const startDt = new Date(suspect.silentWindow.start);
  const endDt = new Date(suspect.silentWindow.end);
  const startHour = startDt.getUTCHours() + startDt.getUTCMinutes() / 60;
  const endHour = endDt.getUTCHours() + endDt.getUTCMinutes() / 60;

  const data = useMemo(
    () => ({
      labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`),
      datasets: [
        {
          label: 'Yesterday (MB)',
          data: suspect.hourlyExpectedBytes.map((b) => Number((b / 1e6).toFixed(1))),
          borderColor: '#5E6B73',
          borderDash: [4, 3],
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0.2,
        },
        {
          label: 'Today (MB)',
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
        sleepingShade: { startHour, endHour },
      },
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
            maxTicksLimit: 4,
          },
          grid: { color: '#E4E8E9' },
          border: { color: '#D5DADC' },
        },
      },
    }),
    [startHour, endHour],
  );

  const startStr = suspect.silentWindow.start.slice(11, 16);
  const endStr = suspect.silentWindow.end.slice(11, 16);
  const yesterdayGb = (suspect.day1WindowBytes / 1e9).toFixed(1);

  return (
    <li className="suspect-entry">
      <div>
        <h3 className="suspect-title">{suspect.cellId}</h3>
        <div className="suspect-meta">
          Site {suspect.site}, {suspect.cluster}, {suspect.vendor}, {suspect.bandMhz} MHz ·{' '}
          {suspect.silentWindow.intervals} silent intervals ({suspect.silentWindow.durationMin}{' '}
          min)
        </div>
        <p className="prose">
          Available all day ({suspect.availAllDay.day2Full300}/{suspect.availAllDay.day2Present}{' '}
          intervals at 300 s), but carried no traffic from {startStr} to {endStr} UTC, a time when
          it carried about {yesterdayGb} GB yesterday.
        </p>
      </div>

      <div className="chart-box-sm">
        <Line data={data} options={options} plugins={[silentShadePlugin]} />
      </div>
    </li>
  );
}

export default function SleepingSection({ suspects }) {
  const sorted = useMemo(
    () => [...(suspects || [])].sort((a, b) => b.day2SilentRun - a.day2SilentRun),
    [suspects],
  );

  return (
    <section className="handover-section" aria-labelledby="heading-sleeping">
      <div className="section-header-row">
        <h2 id="heading-sleeping" className="section-heading">
          5. Sleeping cells
        </h2>
        <span style={{ fontSize: '0.875rem', color: 'var(--muted)' }}>
          Yesterday (dashed) against today (purple) in MB per hour, silent window shaded
        </span>
      </div>

      <ul className="suspect-list">
        {sorted.map((s) => (
          <SuspectEntry key={s.cellId} suspect={s} />
        ))}
      </ul>

      <div className="rejected-block">
        <h3 className="sub-heading">Cells we looked at and rejected</h3>
        <ul className="rejected-list">
          {DECOYS.map((d) => (
            <li key={d.cellId}>
              <strong>{d.cellId}</strong> ({d.windowUtc}): {d.note}
            </li>
          ))}
        </ul>

        <h3 className="sub-heading">How we decide</h3>
        <p className="prose" style={{ color: 'var(--muted)', fontSize: '0.9375rem' }}>
          We consider active cells outside incidents that report full availability on Day 2, and
          look for 12 or more consecutive network busy-hour intervals with near-zero volume, RRC
          connections, and call attempts. A cell is flagged only when it carried normal traffic at
          those same hours yesterday.
        </p>
      </div>
    </section>
  );
}
