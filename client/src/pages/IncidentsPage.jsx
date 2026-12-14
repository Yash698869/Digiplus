import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext.jsx';
import { EPOCH_START_MS, INTERVAL_MS, TOTAL_SLOTS, formatIso } from '../utils/time.js';

export default function IncidentsPage() {
  const { incidents, cells } = useData();
  const navigate = useNavigate();

  const [statusFilter, setStatusFilter] = useState('all');
  const [clusterFilter, setClusterFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [tz, setTz] = useState('UTC');
  const [sortKey, setSortKey] = useState('start');
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const siteClusterMap = useMemo(() => {
    const m = new Map();
    for (const c of cells || []) {
      if (c.siteId && c.cluster) m.set(c.siteId, c.cluster);
    }
    return m;
  }, [cells]);

  const clusters = useMemo(() => {
    return [...new Set([...siteClusterMap.values()])].sort();
  }, [siteClusterMap]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (incidents || []).filter((inc) => {
      if (statusFilter === 'planned' && !inc.planned) return false;
      if (statusFilter === 'unplanned' && inc.planned) return false;
      if (clusterFilter !== 'all' && siteClusterMap.get(inc.site) !== clusterFilter) return false;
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
      else if (sortKey === 'ticket') cmp = String(a.ticket || '').localeCompare(String(b.ticket || ''));
      else cmp = String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [incidents, statusFilter, clusterFilter, query, sortKey, sortDir, siteClusterMap]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  function toggleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  const sortMark = (key) => (sortKey === key ? (sortDir === 'asc' ? ' (asc)' : ' (desc)') : '');

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Incidents</h1>
        <p className="page-desc">
          Site outages of two or more consecutive down intervals, matched against approved maintenance windows.
        </p>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
          <div className="seg-ctrl" role="group" aria-label="Outcome filter">
            {[
              ['all', 'All'],
              ['unplanned', 'Unplanned'],
              ['planned', 'Planned'],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={statusFilter === val ? 'active' : ''}
                onClick={() => {
                  setStatusFilter(val);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by cluster"
            className="ctrl-select tabular"
            value={clusterFilter}
            onChange={(e) => {
              setClusterFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All clusters</option>
            {clusters.map((cl) => (
              <option key={cl} value={cl}>
                {cl}
              </option>
            ))}
          </select>

          <input
            type="search"
            className="ctrl-input"
            aria-label="Search incidents by site, cell, or ticket"
            placeholder="Search site, cell, or ticket"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />

          <div className="seg-ctrl" role="group" aria-label="Timezone toggle" style={{ marginLeft: 'auto' }}>
            <button type="button" className={tz === 'UTC' ? 'active' : ''} onClick={() => setTz('UTC')}>
              UTC
            </button>
            <button type="button" className={tz === 'IST' ? 'active' : ''} onClick={() => setTz('IST')}>
              IST
            </button>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Incident log ({filtered.length})</h2>
          <div className="pagination-row">
            <button
              type="button"
              className="ctrl-btn"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </button>
            <span className="tabular" style={{ fontSize: 13, color: 'var(--muted)' }}>
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              className="ctrl-btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </button>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table responsive-stack-table">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('site')}>
                  Site{sortMark('site')}
                </th>
                <th className="sortable" onClick={() => toggleSort('start')}>
                  Start ({tz}){sortMark('start')}
                </th>
                <th className="sortable" onClick={() => toggleSort('durationMin')}>
                  Duration{sortMark('durationMin')}
                </th>
                <th>48-hour position</th>
                <th className="sortable" onClick={() => toggleSort('cells')}>
                  Cells{sortMark('cells')}
                </th>
                <th className="sortable" onClick={() => toggleSort('planned')}>
                  Outcome{sortMark('planned')}
                </th>
                <th className="sortable" onClick={() => toggleSort('ticket')}>
                  Ticket{sortMark('ticket')}
                </th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((inc) => {
                const startSlot = Math.max(0, (Date.parse(inc.start) - EPOCH_START_MS) / INTERVAL_MS);
                const endSlot = Math.min(TOTAL_SLOTS, (Date.parse(inc.end) - EPOCH_START_MS) / INTERVAL_MS);
                const leftPct = (startSlot / TOTAL_SLOTS) * 100;
                const widthPct = Math.max(1.5, ((endSlot - startSlot) / TOTAL_SLOTS) * 100);

                return (
                  <tr
                    key={inc.id}
                    className="clickable"
                    tabIndex={0}
                    onClick={() => navigate(`/incidents/${encodeURIComponent(inc.id)}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        navigate(`/incidents/${encodeURIComponent(inc.id)}`);
                      }
                    }}
                  >
                    <td data-label="Site" style={{ fontWeight: 600 }}>
                      {inc.site}
                    </td>
                    <td data-label="Start">{formatIso(inc.start, tz)}</td>
                    <td data-label="Duration">{inc.durationMin} min</td>
                    <td data-label="Position">
                      <div className="strip-48h">
                        <div className="strip-48h-day2" />
                        <div
                          className={`strip-48h-mark ${inc.planned ? 'planned' : 'unplanned'}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        />
                      </div>
                    </td>
                    <td data-label="Cells">{inc.cells.length}</td>
                    <td data-label="Outcome">
                      {inc.planned ? (
                        <span className="outcome-mark" style={{ color: 'var(--planned)' }}>
                          <span className="swatch swatch-planned" aria-hidden="true" />
                          Planned
                        </span>
                      ) : (
                        <span className="outcome-mark" style={{ color: 'var(--fault)', fontWeight: 600 }}>
                          <span className="swatch swatch-fault" aria-hidden="true" />
                          Unplanned
                        </span>
                      )}
                    </td>
                    <td data-label="Ticket">{inc.ticket ? `${inc.ticket} (${inc.activity})` : '—'}</td>
                  </tr>
                );
              })}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ color: 'var(--muted)', padding: 20 }}>
                    No incidents match this filter. Clear the search or switch to All.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
