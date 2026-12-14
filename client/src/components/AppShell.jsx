import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import gsap from 'gsap';
import { ScrollToPlugin } from 'gsap/ScrollToPlugin';
import {
  Activity,
  AlertTriangle,
  Database,
  Grid,
  LayoutDashboard,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Server,
} from 'lucide-react';
import { useData } from '../context/DataContext.jsx';
import { formatIso } from '../utils/time.js';

gsap.registerPlugin(ScrollToPlugin);

const ROUTE_TITLES = [
  { prefix: '/incidents/', label: 'Incidents / Detail' },
  { prefix: '/incidents', label: 'Incidents' },
  { prefix: '/map', label: 'Network map' },
  { prefix: '/sleeping', label: 'Sleeping cells' },
  { prefix: '/cells/', label: 'Cells / Detail' },
  { prefix: '/cells', label: 'Cells' },
  { prefix: '/pipeline', label: 'Pipeline and data quality' },
  { prefix: '/', label: 'Overview' },
];

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  const location = useLocation();
  const navigate = useNavigate();
  const {
    workers,
    setWorkers,
    loading,
    error,
    running,
    runNotice,
    summary,
    incidents,
    cells,
    rerun,
    retry,
  } = useData();

  const breadcrumb = useMemo(() => {
    const match = ROUTE_TITLES.find((r) =>
      r.prefix === '/' ? location.pathname === '/' : location.pathname.startsWith(r.prefix),
    );
    return match ? match.label : 'Not found';
  }, [location.pathname]);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      window.scrollTo(0, 0);
    } else {
      gsap.to(window, { scrollTo: 0, duration: 0.25, ease: 'power2.out' });
    }
  }, [location.pathname]);

  const searchResults = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return [];
    const results = [];

    for (const c of cells || []) {
      if (
        c.cellId.toLowerCase().includes(q) ||
        (c.siteId && c.siteId.toLowerCase().includes(q))
      ) {
        results.push({
          key: `cell-${c.cellId}`,
          label: c.cellId,
          sub: `Cell, ${c.siteId}, ${c.vendor}`,
          to: `/cells/${encodeURIComponent(c.cellId)}`,
        });
        if (results.length >= 8) break;
      }
    }

    for (const inc of incidents || []) {
      if (
        inc.id.toLowerCase().includes(q) ||
        inc.site.toLowerCase().includes(q) ||
        (inc.ticket && inc.ticket.toLowerCase().includes(q))
      ) {
        results.push({
          key: `inc-${inc.id}`,
          label: `${inc.id} (${inc.site})`,
          sub: inc.ticket ? `Planned ${inc.ticket}` : 'Unplanned incident',
          to: `/incidents/${encodeURIComponent(inc.id)}`,
        });
        if (results.length >= 12) break;
      }
    }

    return results;
  }, [searchText, cells, incidents]);

  const navItems = [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    {
      to: '/incidents',
      label: 'Incidents',
      icon: AlertTriangle,
      badge: summary ? summary.A3 : null,
      badgeClass: 'nav-badge-fault',
    },
    { to: '/map', label: 'Network map', icon: Grid },
    {
      to: '/sleeping',
      label: 'Sleeping cells',
      icon: Moon,
      badge: summary ? summary.A5 : null,
      badgeClass: 'nav-badge-sleeping',
    },
    { to: '/cells', label: 'Cells', icon: Server },
    { to: '/pipeline', label: 'Pipeline', icon: Database },
  ];

  const lastRunText = summary?.createdAt ? formatIso(summary.createdAt, 'UTC') : '—';

  return (
    <MotionConfig reducedMotion="user">
      <div className="app-layout">
        <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Primary navigation">
          <div className="sidebar-brand">
            <NavLink to="/" className="brand-link">
              <Radio size={18} color="#3FA796" aria-hidden="true" />
              <span className="brand-text">Cellwatch</span>
            </NavLink>
            <button
              type="button"
              className="sidebar-toggle"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setCollapsed((c) => !c)}
            >
              {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </div>

          <nav>
            <ul className="nav-list">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) => `nav-item-link ${isActive ? 'active' : ''}`}
                      title={item.label}
                    >
                      <Icon size={17} aria-hidden="true" />
                      <span className="nav-label">{item.label}</span>
                      {item.badge !== null && item.badge !== undefined && (
                        <span className={`nav-badge ${item.badgeClass || ''}`}>{item.badge}</span>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        <div className="main-column">
          <header className="topbar">
            <div className="topbar-crumb">{breadcrumb}</div>

            <div className="global-search-wrap">
              <input
                type="search"
                className="search-input tabular"
                aria-label="Global search by cell id, site id, or ticket"
                placeholder="Search cell, site, or ticket"
                value={searchText}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 160)}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setSearchOpen(true);
                }}
              />
              {searchOpen && searchResults.length > 0 && (
                <div className="search-dropdown" role="listbox">
                  {searchResults.map((res) => (
                    <button
                      key={res.key}
                      type="button"
                      className="search-result-btn"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setSearchOpen(false);
                        setSearchText('');
                        navigate(res.to);
                      }}
                    >
                      <span className="tabular" style={{ fontWeight: 600 }}>
                        {res.label}
                      </span>
                      <span style={{ color: 'var(--muted)' }}>{res.sub}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="topbar-right">
              <span className="tabular">2026-12-07 00:00 to 2026-12-09 00:00 UTC</span>
              <span className="tabular">Last run: {lastRunText}</span>
              <div className="run-controls">
                <select
                  aria-label="Worker count"
                  className="ctrl-select tabular"
                  value={workers}
                  onChange={(e) => setWorkers(Number(e.target.value))}
                  disabled={running}
                >
                  <option value={1}>1 worker</option>
                  <option value={2}>2 workers</option>
                  <option value={4}>4 workers</option>
                </select>
                <button
                  type="button"
                  className="ctrl-btn ctrl-btn-primary"
                  onClick={() => rerun(workers)}
                  disabled={running}
                >
                  {running ? 'Running' : 'Re-run'}
                </button>
              </div>
            </div>
          </header>

          <main className="content-wrap">
            {runNotice && <div className="banner-notice">{runNotice}</div>}

            {error && (
              <div className="banner-error" role="alert">
                <span>{error}</span>
                <button type="button" className="ctrl-btn" onClick={retry}>
                  Reload
                </button>
              </div>
            )}

            {loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="skeleton-box" style={{ height: 56 }} />
                <div className="skeleton-box" style={{ height: 280 }} />
                <div className="skeleton-box" style={{ height: 220 }} />
              </div>
            ) : (
              <AnimatePresence mode="wait">
                <motion.div
                  key={location.pathname}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                >
                  <Outlet />
                </motion.div>
              </AnimatePresence>
            )}
          </main>
        </div>
      </div>
    </MotionConfig>
  );
}
