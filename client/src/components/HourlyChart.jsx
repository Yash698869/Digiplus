import { useMemo } from 'react';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { Chart } from 'react-chartjs-2';
import { formatIso } from '../utils/time.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
);

const day2MarkerPlugin = {
  id: 'day2Marker',
  afterDatasetsDraw(chart, _args, pluginOptions) {
    const markerIdx = pluginOptions?.markerIdx;
    if (markerIdx === undefined || markerIdx === null) return;
    const xScale = chart.scales.x;
    const yScale = chart.scales.y;
    if (!xScale || !yScale) return;

    const x = xScale.getPixelForValue(markerIdx);
    const { ctx } = chart;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.5;
    ctx.moveTo(x, yScale.top);
    ctx.lineTo(x, yScale.bottom);
    ctx.stroke();

    ctx.fillStyle = '#fde68a';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText('Day 2 (slot 288)', x + 5, yScale.top + 12);
    ctx.restore();
  },
};

export default function HourlyChart({ hourly, tz }) {
  const data = useMemo(
    () => ({
      labels: hourly.map((h) => formatIso(h.ts, tz).slice(5, 16)),
      datasets: [
        {
          type: 'bar',
          label: 'Volume (GB)',
          data: hourly.map((h) => Number(h.gb.toFixed(2))),
          backgroundColor: 'rgba(56, 189, 248, 0.55)',
          borderColor: '#38bdf8',
          borderWidth: 1,
          yAxisID: 'y',
          order: 2,
        },
        {
          type: 'line',
          label: 'Mean PRB (%)',
          data: hourly.map((h) => (h.meanPrb !== null ? Number(h.meanPrb.toFixed(2)) : null)),
          borderColor: '#a855f7',
          backgroundColor: '#a855f7',
          borderWidth: 2,
          pointRadius: 2,
          tension: 0.25,
          yAxisID: 'y1',
          order: 1,
        },
      ],
    }),
    [hourly, tz],
  );

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          labels: { color: '#e6edf7', boxWidth: 12 },
        },
        day2Marker: { markerIdx: 24 },
      },
      scales: {
        x: {
          ticks: { color: '#93a4bf', maxRotation: 45, autoSkip: true, maxTicksLimit: 12 },
          grid: { color: 'rgba(38, 50, 74, 0.45)' },
        },
        y: {
          position: 'left',
          title: { display: true, text: 'GB / hour', color: '#93a4bf' },
          ticks: { color: '#93a4bf' },
          grid: { color: 'rgba(38, 50, 74, 0.45)' },
        },
        y1: {
          position: 'right',
          min: 0,
          max: 100,
          title: { display: true, text: 'Mean PRB (%)', color: '#93a4bf' },
          ticks: { color: '#93a4bf' },
          grid: { drawOnChartArea: false },
        },
      },
    }),
    [],
  );

  return (
    <div className="chart-box">
      <Chart type="bar" data={data} options={options} plugins={[day2MarkerPlugin]} />
    </div>
  );
}
