import { Fragment, useMemo, useState } from 'react';
import HourlyChart from './HourlyChart.jsx';
import { EPOCH_START_MS, GRID_STATUS_META, INTERVAL_MS, TOTAL_SLOTS, formatIso } from '../utils/time.js';

const COLOR_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.color]));
const LABEL_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.label]));

export default function IncidentsTab({ hourly, incidents, cells, grid }) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [tz, setTz] = useState('UTC');
  const [sortKey, setSortKey] = useState('start');
  const [sortDir, setSortDir] = useState('asc');
  const [expandedId, setExpandedId] = useState(null);

  const cellIndexById = useMemo(() => {
    const m = new Map();
    for (const c of cells || []) m.set(c.cellId, c.index);
    return m;
  }, [cells]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (incidents || []).filter((inc) => {
      if (statusFilter === 'planned' && !inc.planned) return false;
      if (statusFilter === 'unplanned' && inc.planned) return false;
      if (!q) return true;
      return (
        inc.id.toLowerCase().includes(q) ||
        inc.site.toLowerCase().includes(q) ||
        (inc.ticket && inc.ticket.toLowerCase().includes(q)) ||
        (inc.activity && inc.activity.toLowerCase().includes(q)) ||
        inc.cells.some((c) => c.toLowerCase().includes(q))
      );
    });

    const sorted = [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'durationMin') cmp = a.durationMin - b.durationMin;
      else if (sortKey === 'cells') cmp = a.cells.length - b.cells.length;
      else if (sortKey === 'planned') cmp = Number(a.planned) - Number(b.planned);
      else cmp = String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [incidents, statusFilter, query, sortKey, sortDir]);

  function toggleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  function renderCellTimeline(inc, cellId) {
    if (!grid?.data) return null;
    const rowIdx = cellIndexById.get(cellId);
    if (rowIdx === undefined) return null;

    const incStartSlot = Math.floor((Date.parse(inc.start) - EPOCH_START_MS) / INTERVAL_MS);
    const incEndSlot = Math.ceil((Date.parse(inc.end) - EPOCH_START_MS) / INTERVAL_MS);
    const padStart = Math.max(0, incStartSlot - 2);
    const padEnd = Math.min(TOTAL_SLOTS, incEndSlot + 2);
    const base = rowIdx * grid.cols;

    const blocks = [];
    for (let s = padStart; s < padEnd; s += 1) {
      const code = grid.data[base + s];
      const tsLabel = formatIso(new Date(EPOCH_START_MS + s * INTERVAL_MS).toISOString(), tz);
      blocks.push(
        <span
          key={s}
          className="timeline-block"
          style={{
            background: COLOR_BY_CODE[code] || '#475569',
            opacity: s >= incStartSlot && s < incEndSlot ? 1 : 0.45,
          }}
          title={`${cellId} · ${tsLabel} · ${LABEL_BY_CODE[code] || code}`}
        />,
      );
    }
    return <div className="timeline-strip">{blocks}</div>;
  }

  const sortArrow = (key) => (sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Hourly Network Traffic &amp; Mean PRB</h2>
          <div className="segmented">
            <button type="button" className={tz === 'UTC' ? 'active' : ''} onClick={() => setTz('UTC')}>
              UTC
            </button>
            <button type="button" className={tz === 'IST' ? 'active' : ''} onClick={() => setTz('IST')}>
              IST
            </button>
          </div>
        </div>
        <HourlyChart hourly={hourly} tz={tz} />
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">Site Incidents ({filtered.length})</h2>
          <div className="toolbar">
            <div className="segmented">
              {[
                ['all', 'All'],
                ['unplanned', 'Unplanned'],
                ['planned', 'Planned'],
              ].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={statusFilter === val ? 'active' : ''}
                  onClick={() => setStatusFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>

            <input
              type="search"
              className="text-input"
              placeholder="Search site, cell, ticket..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('id')}>
                  ID{sortArrow('id')}
                </th>
                <th className="sortable" onClick={() => toggleSort('site')}>
                  Site{sortArrow('site')}
                </th>
                <th className="sortable" onClick={() => toggleSort('cells')}>
                  Cells{sortArrow('cells')}
                </th>
                <th className="sortable" onClick={() => toggleSort('start')}>
                  Start ({tz}){sortArrow('start')}
                </th>
                <th className="sortable" onClick={() => toggleSort('end')}>
                  End ({tz}){sortArrow('end')}
                </th>
                <th className="sortable" onClick={() => toggleSort('durationMin')}>
                  Duration{sortArrow('durationMin')}
                </th>
                <th className="sortable" onClick={() => toggleSort('planned')}>
                  Status{sortArrow('planned')}
                </th>
                <th>Ticket / Activity</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((inc) => {
                const isOpen = expandedId === inc.id;
                return (
                  <Fragment key={inc.id}>
                    <tr
                      className="clickable"
                      onClick={() => setExpandedId(isOpen ? null : inc.id)}
                    >
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{inc.id}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{inc.site}</td>
                      <td>{inc.cells.length}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{formatIso(inc.start, tz)}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{formatIso(inc.end, tz)}</td>
                      <td>{inc.durationMin} min</td>
                      <td>
                        <span className={`pill ${inc.planned ? 'pill-amber' : 'pill-red'}`}>
                          {inc.planned ? 'Planned' : 'Unplanned'}
                        </span>
                      </td>
                      <td>{inc.ticket ? `${inc.ticket} · ${inc.activity}` : '—'}</td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={8} className="expanded-row-cell">
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: 6 }}>
                            Affected cells &amp; 5-minute down timeline (±2 slots context):
                          </div>
                          {inc.cells.map((cid) => (
                            <div key={cid} className="timeline-row">
                              <span className="timeline-cell-label">{cid}</span>
                              {renderCellTimeline(inc, cid)}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>
                    No matching incidents.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
