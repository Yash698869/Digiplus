import { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import { formatIso } from '../utils/time.js';

const day2AndLabelsPlugin = {
  id: 'day2AndDirectLabels',
  afterDatasetsDraw(chart, _args, pluginOptions) {
    const markerIdx = pluginOptions?.markerIdx;
    const xScale = chart.scales.x;
    const yScale = chart.scales.y;
    const y1Scale = chart.scales.y1;
    if (!xScale || !yScale) return;

    const { ctx } = chart;
    ctx.save();

    if (markerIdx !== undefined && markerIdx !== null) {
      const x = xScale.getPixelForValue(markerIdx);
      ctx.beginPath();
      ctx.strokeStyle = '#D5DADC';
      ctx.lineWidth = 1;
      ctx.moveTo(x, yScale.top);
      ctx.lineTo(x, yScale.bottom);
      ctx.stroke();

      ctx.fillStyle = '#5E6B73';
      ctx.font = '12px "Atkinson Hyperlegible Next", sans-serif';
      ctx.fillText('Day 2 begins', x + 6, yScale.top + 14);
    }

    // Direct line labels positioned cleanly away from Day 2 hairline even at 400px
    const meta0 = chart.getDatasetMeta(0);
    const meta1 = chart.getDatasetMeta(1);
    const pt0 = meta0?.data?.[6];
    const pt1 = meta1?.data?.[32];

    ctx.font = '600 12px "Atkinson Hyperlegible Next", sans-serif';
    if (pt0) {
      ctx.fillStyle = '#16232B';
      ctx.fillText('Traffic (GB)', Math.max(xScale.left + 4, pt0.x - 16), Math.max(yScale.top + 14, pt0.y - 12));
    }
    if (pt1 && y1Scale) {
      ctx.fillStyle = '#51606B';
      ctx.fillText('Mean PRB (%)', pt1.x - 18, Math.min(y1Scale.bottom - 10, pt1.y + 24));
    }

    ctx.restore();
  },
};

export default function HourlyChart({ hourly, tz }) {
  const data = useMemo(
    () => ({
      labels: hourly.map((h) => formatIso(h.ts, tz).slice(5, 16)),
      datasets: [
        {
          label: 'Traffic (GB per hour)',
          data: hourly.map((h) => Number(h.gb.toFixed(2))),
          borderColor: '#16232B',
          backgroundColor: 'rgba(22, 35, 43, 0.08)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 3,
          fill: true,
          tension: 0.2,
          yAxisID: 'y',
        },
        {
          label: 'Mean PRB (%)',
          data: hourly.map((h) => (h.meanPrb !== null ? Number(h.meanPrb.toFixed(2)) : null)),
          borderColor: '#51606B',
          borderWidth: 1.4,
          borderDash: [4, 3],
          pointRadius: 0,
          pointHoverRadius: 3,
          fill: false,
          tension: 0.2,
          yAxisID: 'y1',
        },
      ],
    }),
    [hourly, tz],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        day2AndDirectLabels: { markerIdx: 24 },
      },
      scales: {
        x: {
          ticks: {
            color: '#5E6B73',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 12 },
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 8,
          },
          grid: { display: false },
          border: { color: '#D5DADC' },
        },
        y: {
          position: 'left',
          title: {
            display: true,
            text: 'Traffic (GB per hour)',
            color: '#16232B',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 12 },
          },
          ticks: {
            color: '#5E6B73',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 12 },
          },
          grid: { color: '#E4E8E9' },
          border: { color: '#D5DADC' },
        },
        y1: {
          position: 'right',
          min: 0,
          max: 100,
          title: {
            display: true,
            text: 'Mean PRB utilization (%)',
            color: '#51606B',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 12 },
          },
          ticks: {
            color: '#5E6B73',
            font: { family: '"Atkinson Hyperlegible Next", sans-serif', size: 12 },
          },
          grid: { drawOnChartArea: false },
          border: { color: '#D5DADC' },
        },
      },
    }),
    [],
  );

  return (
    <div className="chart-box">
      <Line data={data} options={options} plugins={[day2AndLabelsPlugin]} />
    </div>
  );
}
