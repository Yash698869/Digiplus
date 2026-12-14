import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext.jsx';

export default function CellsPage() {
  const { cells, incidents, suspects } = useData();
  const navigate = useNavigate();

  const [clusterFilter, setClusterFilter] = useState('all');
  const [vendorFilter, setVendorFilter] = useState('all');
  const [flagFilter, setFlagFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState('cellId');
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(1);
  const pageSize = 40;

  const incidentCountByCell = useMemo(() => {
    const m = new Map();
    for (const inc of incidents || []) {
      for (const cid of inc.cells) {
        m.set(cid, (m.get(cid) || 0) + 1);
      }
    }
    return m;
  }, [incidents]);

  const suspectSet = useMemo(
    () => new Set((suspects || []).map((s) => s.cellId)),
    [suspects],
  );

  const clusters = useMemo(
    () => [...new Set((cells || []).map((c) => c.cluster).filter(Boolean))].sort(),
    [cells],
  );
  const vendors = useMemo(
    () => [...new Set((cells || []).map((c) => c.vendor).filter(Boolean))].sort(),
    [cells],
  );

  const enriched = useMemo(() => {
    return (cells || []).map((c) => ({
      ...c,
      totalGb: c.totalBytes / 1e9,
      incidentCount: incidentCountByCell.get(c.cellId) || 0,
      isSuspect: suspectSet.has(c.cellId),
      isDecomm: c.status !== 'active' || Boolean(c.decommissionedAt),
    }));
  }, [cells, incidentCountByCell, suspectSet]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enriched.filter((c) => {
      if (clusterFilter !== 'all' && c.cluster !== clusterFilter) return false;
      if (vendorFilter !== 'all' && c.vendor !== vendorFilter) return false;
      if (flagFilter === 'suspect' && !c.isSuspect) return false;
      if (flagFilter === 'decommissioned' && !c.isDecomm) return false;
      if (flagFilter === 'incidents' && c.incidentCount === 0) return false;
      if (!q) return true;
      return (
        c.cellId.toLowerCase().includes(q) ||
        (c.siteId && c.siteId.toLowerCase().includes(q)) ||
        (c.cluster && c.cluster.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (
        sortKey === 'bandMhz' ||
        sortKey === 'totalGb' ||
        sortKey === 'prbMean' ||
        sortKey === 'incidentCount'
      ) {
        cmp = (a[sortKey] ?? -1) - (b[sortKey] ?? -1);
      } else {
        cmp = String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''));
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [enriched, clusterFilter, vendorFilter, flagFilter, query, sortKey, sortDir]);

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
        <h1 className="page-title">Cells</h1>
        <p className="page-desc">
          All 480 cells across 8 clusters and 3 vendors. Select any row for 576-interval series and history.
        </p>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="filter-bar">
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

          <select
            aria-label="Filter by vendor"
            className="ctrl-select"
            value={vendorFilter}
            onChange={(e) => {
              setVendorFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All vendors</option>
            {vendors.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by flag"
            className="ctrl-select"
            value={flagFilter}
            onChange={(e) => {
              setFlagFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All cells</option>
            <option value="suspect">Sleeping suspects</option>
            <option value="incidents">Has incidents</option>
            <option value="decommissioned">Decommissioned</option>
          </select>

          <input
            type="search"
            className="ctrl-input"
            aria-label="Search cells by cell id or site id"
            placeholder="Search cell or site"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2 className="panel-title">Cell inventory ({filtered.length})</h2>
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
                <th className="sortable" onClick={() => toggleSort('cellId')}>
                  Cell ID{sortMark('cellId')}
                </th>
                <th className="sortable" onClick={() => toggleSort('siteId')}>
                  Site{sortMark('siteId')}
                </th>
                <th className="sortable" onClick={() => toggleSort('cluster')}>
                  Cluster{sortMark('cluster')}
                </th>
                <th className="sortable" onClick={() => toggleSort('vendor')}>
                  Vendor{sortMark('vendor')}
                </th>
                <th className="sortable" onClick={() => toggleSort('bandMhz')}>
                  Band{sortMark('bandMhz')}
                </th>
                <th className="sortable" onClick={() => toggleSort('status')}>
                  Status{sortMark('status')}
                </th>
                <th className="sortable" onClick={() => toggleSort('totalGb')}>
                  Total GB{sortMark('totalGb')}
                </th>
                <th className="sortable" onClick={() => toggleSort('prbMean')}>
                  Mean PRB{sortMark('prbMean')}
                </th>
                <th className="sortable" onClick={() => toggleSort('incidentCount')}>
                  Incidents{sortMark('incidentCount')}
                </th>
                <th>Flag</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((c) => (
                <tr
                  key={c.cellId}
                  className="clickable"
                  tabIndex={0}
                  onClick={() => navigate(`/cells/${encodeURIComponent(c.cellId)}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/cells/${encodeURIComponent(c.cellId)}`);
                    }
                  }}
                >
                  <td data-label="Cell ID" style={{ fontWeight: 600 }}>
                    {c.cellId}
                  </td>
                  <td data-label="Site">{c.siteId}</td>
                  <td data-label="Cluster">{c.cluster}</td>
                  <td data-label="Vendor">{c.vendor}</td>
                  <td data-label="Band">{c.bandMhz} MHz</td>
                  <td data-label="Status">{c.status}</td>
                  <td data-label="Total GB">{c.totalGb.toFixed(2)} GB</td>
                  <td data-label="Mean PRB">
                    {c.prbMean !== null ? `${c.prbMean.toFixed(2)}%` : '—'}
                  </td>
                  <td data-label="Incidents">{c.incidentCount}</td>
                  <td data-label="Flag">
                    {c.isSuspect ? (
                      <span className="outcome-mark" style={{ color: 'var(--sleeping)', fontWeight: 600 }}>
                        <span className="swatch swatch-sleeping" aria-hidden="true" />
                        Sleeping suspect
                      </span>
                    ) : c.isDecomm ? (
                      <span className="outcome-mark" style={{ color: 'var(--muted)' }}>
                        <span className="swatch swatch-decomm" aria-hidden="true" />
                        Decommissioned
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={10} style={{ color: 'var(--muted)', padding: 20 }}>
                    No cells match this filter.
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
