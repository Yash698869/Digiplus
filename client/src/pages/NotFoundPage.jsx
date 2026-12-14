import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Page not found</h1>
        <p className="page-desc">
          That route does not exist in Cellwatch. Return to the overview to inspect the current run.
        </p>
      </div>
      <div className="panel">
        <Link to="/" style={{ fontWeight: 600 }}>
          Go to Overview
        </Link>
      </div>
    </div>
  );
}
