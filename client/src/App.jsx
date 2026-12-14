import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { DataProvider } from './context/DataContext.jsx';
import AppShell from './components/AppShell.jsx';
import OverviewPage from './pages/OverviewPage.jsx';
import IncidentsPage from './pages/IncidentsPage.jsx';
import IncidentDetailPage from './pages/IncidentDetailPage.jsx';
import NetworkMapPage from './pages/NetworkMapPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

function PlaceholderPage({ title, description }) {
  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">{title}</h1>
        <p className="page-desc">{description}</p>
      </div>
      <div className="panel">Page loading in next step.</div>
    </div>
  );
}

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <OverviewPage /> },
      {
        path: 'incidents',
        element: <IncidentsPage />,
      },
      {
        path: 'incidents/:id',
        element: <IncidentDetailPage />,
      },
      {
        path: 'map',
        element: <NetworkMapPage />,
      },
      {
        path: 'sleeping',
        element: <PlaceholderPage title="Sleeping cells" description="Silent cell evidence." />,
      },
      {
        path: 'cells',
        element: <PlaceholderPage title="Cells" description="All 480 cells." />,
      },
      {
        path: 'cells/:id',
        element: <PlaceholderPage title="Cell detail" description="Cell series and status." />,
      },
      {
        path: 'pipeline',
        element: <PlaceholderPage title="Pipeline and data quality" description="Audit and rules." />,
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export default function App() {
  return (
    <DataProvider>
      <RouterProvider router={router} />
    </DataProvider>
  );
}
