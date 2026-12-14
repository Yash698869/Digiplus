import { Fragment, useMemo, useState } from 'react';
import { EPOCH_START_MS, GRID_STATUS_META, INTERVAL_MS, TOTAL_SLOTS, formatIso } from '../utils/time.js';

const COLOR_BY_CODE = {
  0: '#DCE8E3',
  1: '#C0392B',
  2: '#9AA6AC',
  3: '#F3F5F4',
  4: '#5B4B9A',
  5: '#51606B',
};
const LABEL_BY_CODE = Object.fromEntries(GRID_STATUS_META.map((m) => [m.code, m.label]));

export default function IncidentsSection({ incidents, cells, grid }) {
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

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'durationMin') cmp = a.durationMin - b.durationMin;
      else if (sortKey === 'cells') cmp = a.cells.length - b.cells.length;
      else if (sortKey === 'planned') cmp = Number(a.planned) - Number(b.planned);
      else cmp = String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [incidents, statusFilter, query, sortKey, sortDir]);

  function toggleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  function render48hStrip(inc) {
    const startSlot = Math.max(0, (Date.parse(inc.start) - EPOCH_START_MS) / INTERVAL_MS);
    const endSlot = Math.min(TOTAL_SLOTS, (Date.parse(inc.end) - EPOCH_START_MS) / INTERVAL_MS);
    const leftPct = (startSlot / TOTAL_SLOTS) * 100;
    const widthPct = Math.max(1.5, ((endSlot - startSlot) / TOTAL_SLOTS) * 100);
    return (
      <div className="strip-48h" title={`${formatIso(inc.start, tz)} to ${formatIso(inc.end, tz)}`}>
        <div className="strip-48h-day2" />
        <div
          className={`strip-48h-mark ${inc.planned ? 'planned' : 'unplanned'}`}
          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
        />
      </div>
    );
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
            background: COLOR_BY_CODE[code] || '#9AA6AC',
            border: '1px solid #D5DADC',
            opacity: s >= incStartSlot && s < incEndSlot ? 1 : 0.45,
          }}
          title={`${cellId} · ${tsLabel} · ${LABEL_BY_CODE[code] || code}`}
        />,
      );
    }
    return <div className="timeline-strip">{blocks}</div>;
  }

  const sortMark = (key) => (sortKey === key ? (sortDir === 'asc' ? ' (asc)' : ' (desc)') : '');

  return (
    <section className="handover-section" aria-labelledby="heading-incidents">
      <div className="section-header-row">
        <h2 id="heading-incidents" className="section-heading">
          4. Incidents ({filtered.length})
        </h2>

        <div className="toolbar-row">
          <div className="seg-text" role="group" aria-label="Filter incidents">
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
            className="input-plain"
            aria-label="Search incidents by site, cell, or ticket"
            placeholder="Search site, cell, ticket"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <div className="seg-text" role="group" aria-label="Incident timezone">
            <button type="button" className={tz === 'UTC' ? 'active' : ''} onClick={() => setTz('UTC')}>
              UTC
            </button>
            <button type="button" className={tz === 'IST' ? 'active' : ''} onClick={() => setTz('IST')}>
              IST
            </button>
          </div>
        </div>
      </div>

      <div className="table-surface">
        <table className="log-table">
          <thead>
            <tr>
              <th className="sortable" onClick={() => toggleSort('site')}>
                Site{sortMark('site')}
              </th>
              <th className="sortable" onClick={() => toggleSort('start')}>
                When ({tz}){sortMark('start')}
              </th>
              <th className="sortable" onClick={() => toggleSort('durationMin')}>
                How long{sortMark('durationMin')}
              </th>
              <th>48-hour position</th>
              <th className="sortable" onClick={() => toggleSort('cells')}>
                Cells{sortMark('cells')}
              </th>
              <th className="sortable" onClick={() => toggleSort('planned')}>
                Outcome{sortMark('planned')}
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((inc) => {
              const isOpen = expandedId === inc.id;
              return (
                <Fragment key={inc.id}>
                  <tr
                    className="log-row"
                    tabIndex={0}
                    onClick={() => setExpandedId(isOpen ? null : inc.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedId(isOpen ? null : inc.id);
                      }
                    }}
                  >
                    <td data-label="Site">{inc.site}</td>
                    <td data-label="When">{formatIso(inc.start, tz)}</td>
                    <td data-label="How long">{inc.durationMin} min</td>
                    <td data-label="Position">{render48hStrip(inc)}</td>
                    <td data-label="Cells">{inc.cells.length}</td>
                    <td data-label="Outcome">
                      {inc.planned ? (
                        <span className="outcome-cell outcome-planned">
                          <span className="swatch swatch-planned" aria-hidden="true" />
                          <span>
                            Planned, {inc.ticket} ({inc.activity})
                          </span>
                        </span>
                      ) : (
                        <span className="outcome-cell outcome-unplanned">
                          <span className="swatch swatch-fault" aria-hidden="true" />
                          <span>Unplanned</span>
                        </span>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={6} className="expanded-detail">
                        <div style={{ fontSize: '0.875rem', color: 'var(--muted)' }}>
                          {inc.id}: {formatIso(inc.start, tz)} to {formatIso(inc.end, tz)}. Affected
                          cells and down intervals (±2 intervals context):
                        </div>
                        <ul className="cell-down-list">
                          {inc.cells.map((cid) => (
                            <li key={cid} className="cell-down-item">
                              <span style={{ minWidth: 88, fontWeight: 600 }}>{cid}</span>
                              {renderCellTimeline(inc, cid)}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} style={{ color: 'var(--muted)', padding: '20px 12px' }}>
                  No incidents match this filter. Clear the search box or switch to All.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
