import { useState } from 'react';
import HourlyChart from './HourlyChart.jsx';

export default function TrafficSection({ hourly }) {
  const [tz, setTz] = useState('UTC');

  return (
    <section className="handover-section" aria-labelledby="heading-traffic">
      <div className="section-header-row">
        <h2 id="heading-traffic" className="section-heading">
          3. Traffic by hour
        </h2>
        <div className="seg-text" role="group" aria-label="Traffic chart timezone">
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
  );
}
